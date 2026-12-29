package com.shanwari.rider.data;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import androidx.lifecycle.LiveData;

import com.google.android.gms.tasks.Tasks;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.QuerySnapshot;
import com.google.firebase.firestore.SetOptions;
import com.shanwari.rider.RiderApp;
import com.shanwari.rider.auth.RiderAuthManager;
import com.shanwari.rider.data.local.DeliveryAssignmentEntity;
import com.shanwari.rider.data.local.PendingOperationEntity;
import com.shanwari.rider.data.local.RiderDatabase;
import com.shanwari.rider.data.local.RiderNotificationEntity;
import com.shanwari.rider.data.local.RiderProfileEntity;
import com.shanwari.rider.data.local.SyncHistoryEntity;
import com.shanwari.rider.location.RiderLocationService;
import com.shanwari.rider.network.ApiClient;
import com.shanwari.rider.network.NetworkMonitor;
import com.shanwari.rider.sync.SyncScheduler;
import com.shanwari.rider.utils.DeliveryStateMachine;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.LocationNavigationUtils;
import com.shanwari.rider.utils.RiderDataSanitizer;
import com.shanwari.rider.utils.RiderPrefs;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * Offline-first repository combining Room local cache, Express/Supabase delivery endpoints
 * (`/api/sql/rider-assignments`, `/api/automation/riders/heartbeat`), and Firestore Rider mirrors.
 *
 * SECURITY & OFFLINE GUARANTEES:
 * 1. Every server payload passes through `RiderDataSanitizer` so zero financial fields ever enter Room.
 * 2. Every mutation writes locally to Room + UUID-keyed `PendingOperationEntity` FIRST, then queues WorkManager.
 * 3. Server errors or empty error responses never wipe valid cached local assignments.
 * 4. Conflicts (order cancelled or reassigned while offline) are detected and recorded explicitly.
 */
public final class RiderRepository {
    public enum SyncBatchOutcome {
        ALL_SYNCED,
        RETRY_NEEDED,
        AUTH_REVOKED
    }

    public interface ActionCallback {
        void onResult(boolean ok, String message);
    }

    private static volatile RiderRepository instance;
    private final Context appContext;
    private final RiderDatabase db;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private RiderRepository(Context context) {
        this.appContext = context.getApplicationContext();
        this.db = RiderDatabase.getInstance(this.appContext);
    }

    public static RiderRepository getInstance(Context context) {
        if (instance == null) {
            synchronized (RiderRepository.class) {
                if (instance == null) {
                    instance = new RiderRepository(context);
                }
            }
        }
        return instance;
    }

    // ---- Reactive Room Observables ----

    public LiveData<RiderProfileEntity> observeProfile() {
        return db.riderProfileDao().observeLatest();
    }

    public LiveData<List<DeliveryAssignmentEntity>> observeAssignments(String riderId) {
        return db.deliveryAssignmentDao().observeForRider(riderId);
    }

    public LiveData<DeliveryAssignmentEntity> observeAssignmentById(String assignmentId) {
        return db.deliveryAssignmentDao().observeById(assignmentId);
    }

    public LiveData<Integer> observePendingCount(String riderId) {
        return db.pendingOperationDao().observePendingCount(riderId);
    }

    public LiveData<List<PendingOperationEntity>> observePendingAndIssueOps(String riderId) {
        return db.pendingOperationDao().observePendingAndIssues(riderId);
    }

    public LiveData<List<SyncHistoryEntity>> observeSyncHistory(String riderId) {
        return db.syncHistoryDao().observeRecent(riderId);
    }

    public LiveData<List<RiderNotificationEntity>> observeNotifications(String riderId) {
        return db.riderNotificationDao().observeForRider(riderId);
    }

    public LiveData<Integer> observeUnreadNotificationCount(String riderId) {
        return db.riderNotificationDao().observeUnreadCount(riderId);
    }

    public void markNotificationReadAsync(String notifId) {
        RiderDatabase.IO_EXECUTOR.execute(() -> db.riderNotificationDao().markReadSync(notifId));
    }

    public void markAllNotificationsReadAsync(String riderId) {
        RiderDatabase.IO_EXECUTOR.execute(() -> db.riderNotificationDao().markAllReadSync(riderId));
    }

    // ---- Local-First Queued Mutations ----

    public void queueDeliveryStatusTransition(
            DeliveryAssignmentEntity assignment,
            String targetStatus,
            String reason,
            ActionCallback cb
    ) {
        if (assignment == null || assignment.id.isEmpty()) {
            postResult(cb, false, "Invalid delivery assignment.");
            return;
        }
        String normalizedTarget = DeliveryStateMachine.normalizeStatus(targetStatus);
        String effectiveCurrent = assignment.getEffectiveStatus();
        if (!DeliveryStateMachine.canTransition(effectiveCurrent, normalizedTarget)) {
            postResult(cb, false, "Transition from " + DeliveryStateMachine.humanLabel(appContext, effectiveCurrent)
                    + " to " + DeliveryStateMachine.humanLabel(appContext, normalizedTarget) + " is not allowed.");
            return;
        }

        RiderDatabase.IO_EXECUTOR.execute(() -> {
            long nowMs = System.currentTimeMillis();
            String nowIso = FormatUtils.nowIsoUtc();

            PendingOperationEntity op = new PendingOperationEntity();
            op.operationId = UUID.randomUUID().toString();
            op.idempotencyKey = DeliveryStateMachine.buildIdempotencyKey(assignment.riderId, assignment.id, normalizedTarget);
            op.riderId = assignment.riderId;
            op.assignmentId = assignment.id;
            op.orderId = assignment.orderId;
            op.orderNumber = assignment.orderNumber;
            op.operationType = DeliveryStateMachine.STATUS_DECLINED.equals(normalizedTarget)
                    ? PendingOperationEntity.OP_DECLINE
                    : PendingOperationEntity.OP_STATUS_TRANSITION;
            op.targetStatus = normalizedTarget;
            op.reason = reason == null ? "" : reason.trim();
            op.syncState = PendingOperationEntity.STATE_PENDING;
            op.createdAtMs = nowMs;
            op.updatedAtMs = nowMs;

            try {
                JSONObject payload = new JSONObject();
                payload.put("assignmentId", assignment.id);
                payload.put("orderId", assignment.orderId);
                payload.put("orderNumber", assignment.orderNumber);
                payload.put("status", normalizedTarget);
                if (!op.reason.isEmpty()) {
                    payload.put("reason", op.reason);
                }
                payload.put("timestamp", nowIso);
                op.payloadJson = payload.toString();
            } catch (Exception ignored) {
            }

            long inserted = db.pendingOperationDao().insertIfUnique(op);
            if (inserted == -1L) {
                // Already queued with identical idempotency key — prevent duplicates cleanly
                SyncScheduler.enqueueImmediateSync(appContext);
                postResult(cb, true, "Update already queued for sync.");
                return;
            }

            // Persist local optimistic status marked explicitly as Pending Sync (not server-confirmed)
            db.deliveryAssignmentDao().markPendingLocalStatusSync(assignment.id, normalizedTarget, true, nowIso);
            evaluateAutoStopLiveLocationSync(assignment.riderId, normalizedTarget);

            SyncScheduler.enqueueImmediateSync(appContext);
            boolean online = NetworkMonitor.getInstance(appContext).isOnlineNow();
            postResult(cb, true, online
                    ? "Updated to " + DeliveryStateMachine.humanLabel(appContext, normalizedTarget) + " — syncing..."
                    : "Saved offline (" + DeliveryStateMachine.humanLabel(appContext, normalizedTarget) + ") — Pending Sync");
        });
    }

    public void queueOnlineStatusToggle(String riderId, boolean goOnline, double lat, double lng, ActionCallback cb) {
        if (riderId == null || riderId.trim().isEmpty()) {
            postResult(cb, false, "Rider session not active.");
            return;
        }
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            long nowMs = System.currentTimeMillis();
            String nowIso = FormatUtils.nowIsoUtc();

            db.riderProfileDao().updateOnlineSync(riderId, goOnline, nowIso);
            if (LocationNavigationUtils.isValidLatLng(lat, lng)) {
                db.riderProfileDao().updateLocationSync(riderId, lat, lng, -1, nowIso);
            }
            if (!goOnline) {
                RiderLocationService.stop(appContext);
            }

            PendingOperationEntity op = new PendingOperationEntity();
            op.operationId = UUID.randomUUID().toString();
            op.idempotencyKey = "rider_online:" + riderId + ":" + (goOnline ? "1" : "0") + ":" + (nowMs / 1000L);
            op.riderId = riderId;
            op.operationType = PendingOperationEntity.OP_TOGGLE_ONLINE;
            op.targetStatus = goOnline ? "online" : "offline";
            op.syncState = PendingOperationEntity.STATE_PENDING;
            op.createdAtMs = nowMs;
            op.updatedAtMs = nowMs;
            try {
                JSONObject payload = new JSONObject();
                payload.put("isOnline", goOnline);
                if (LocationNavigationUtils.isValidLatLng(lat, lng)) {
                    payload.put("lat", lat);
                    payload.put("lng", lng);
                }
                payload.put("timestamp", nowIso);
                op.payloadJson = payload.toString();
            } catch (Exception ignored) {
            }

            db.pendingOperationDao().upsert(op);
            SyncScheduler.enqueueImmediateSync(appContext);
            boolean online = NetworkMonitor.getInstance(appContext).isOnlineNow();
            postResult(cb, true, goOnline
                    ? (online ? "You are now Online" : "Marked Online locally — Pending Sync")
                    : (online ? "You are now Offline" : "Marked Offline locally — Pending Sync"));
        });
    }

    public void queueProfileUpdate(String riderId, String name, String phone, String vehicleType, String plateNumber,
                                   ActionCallback cb) {
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            RiderProfileEntity profile = db.riderProfileDao().getByIdSync(riderId);
            if (profile == null) {
                postResult(cb, false, "Rider profile not found.");
                return;
            }
            String nowIso = FormatUtils.nowIsoUtc();
            long nowMs = System.currentTimeMillis();
            profile.name = FormatUtils.safeText(name, profile.name);
            profile.phone = LocationNavigationUtils.normalizePkPhone(phone);
            profile.vehicleType = FormatUtils.safeText(vehicleType, "Bike");
            profile.plateNumber = plateNumber == null ? "" : plateNumber.trim().toUpperCase(Locale.US);
            profile.updatedAt = nowIso;
            db.riderProfileDao().upsert(profile);

            PendingOperationEntity op = new PendingOperationEntity();
            op.operationId = UUID.randomUUID().toString();
            op.idempotencyKey = "rider_profile:" + riderId + ":" + nowMs;
            op.riderId = riderId;
            op.operationType = PendingOperationEntity.OP_PROFILE_UPDATE;
            op.syncState = PendingOperationEntity.STATE_PENDING;
            op.createdAtMs = nowMs;
            op.updatedAtMs = nowMs;
            try {
                JSONObject payload = new JSONObject();
                payload.put("name", profile.name);
                payload.put("phone", profile.phone);
                payload.put("vehicleType", profile.vehicleType);
                payload.put("plateNumber", profile.plateNumber);
                op.payloadJson = payload.toString();
            } catch (Exception ignored) {
            }
            db.pendingOperationDao().upsert(op);
            SyncScheduler.enqueueImmediateSync(appContext);
            postResult(cb, true, "Profile saved locally — syncing with server.");
        });
    }

    public void sendLocationHeartbeatAsync(double lat, double lng, double accuracyMeters) {
        if (!LocationNavigationUtils.isValidLatLng(lat, lng)) return;
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            RiderProfileEntity profile = db.riderProfileDao().getLatestSync();
            if (profile == null || profile.riderId.isEmpty()) return;
            String nowIso = FormatUtils.nowIsoUtc();
            db.riderProfileDao().updateLocationSync(profile.riderId, lat, lng, accuracyMeters, nowIso);
            if (!NetworkMonitor.getInstance(appContext).isOnlineNow()) return;

            try {
                if ("phone".equalsIgnoreCase(profile.authMethod)) {
                    JSONObject body = new JSONObject();
                    body.put("isOnline", profile.isOnline);
                    body.put("lat", lat);
                    body.put("lng", lng);
                    body.put("accuracy", accuracyMeters);
                    ApiClient.getInstance(appContext).postJson("/api/rider/phone/online", body, true, true);
                } else {
                    JSONObject body = new JSONObject();
                    body.put("riderId", profile.riderId);
                    body.put("riderName", profile.name);
                    body.put("riderPhone", profile.phone);
                    body.put("isOnline", profile.isOnline);
                    body.put("lat", lat);
                    body.put("lng", lng);
                    body.put("accuracy", accuracyMeters);
                    body.put("updatedAt", nowIso);
                    ApiClient.getInstance(appContext).postJson("/api/automation/riders/heartbeat", body, true, true);

                    FirebaseFirestore fs = RiderApp.getFirestore();
                    if (fs != null) {
                        Map<String, Object> loc = new HashMap<>();
                        loc.put("lat", lat);
                        loc.put("lng", lng);
                        loc.put("accuracy", accuracyMeters);
                        loc.put("updatedAt", nowIso);
                        Map<String, Object> patch = new HashMap<>();
                        patch.put("location", loc);
                        patch.put("lastLat", lat);
                        patch.put("lastLng", lng);
                        patch.put("lastLocationAt", nowIso);
                        patch.put("lastSeenAt", nowIso);
                        patch.put("isOnline", profile.isOnline);
                        patch.put("updatedAt", nowIso);
                        Tasks.await(fs.collection("riders").document(profile.riderId)
                                .set(patch, SetOptions.merge()), 8, TimeUnit.SECONDS);
                    }
                }
            } catch (Exception ignored) {
            }
        });
    }

    // ---- Server Pull & Merge (Preserves Pending Offline Updates) ----

    public void refreshFromServerAsync(ActionCallback cb) {
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            if (!NetworkMonitor.getInstance(appContext).isOnlineNow()) {
                postResult(cb, false, "Offline — showing cached deliveries.");
                return;
            }
            String riderId = RiderAuthManager.getInstance(appContext).getActiveRiderIdSync();
            if (riderId == null || riderId.isEmpty()) {
                postResult(cb, false, "Sign in required.");
                return;
            }
            boolean ok = fetchAndMergeAssignmentsBlocking(riderId);
            postResult(cb, ok, ok ? "Synced latest deliveries" : "Could not reach server — showing local cache");
        });
    }

    public boolean fetchAndMergeAssignmentsBlocking(String riderId) {
        RiderProfileEntity profile = db.riderProfileDao().getByIdSync(riderId);
        boolean isPhoneMode = profile != null && "phone".equalsIgnoreCase(profile.authMethod);
        List<DeliveryAssignmentEntity> fetched = null;

        if (isPhoneMode) {
            ApiClient.ApiResponse resp = ApiClient.getInstance(appContext)
                    .getJson("/api/rider/phone/status", true, true);
            if (resp.isAuthRejected()) {
                RiderAuthManager.getInstance(appContext)
                        .handleRevokedSessionBlocking("Phone Rider session revoked by server.");
                return false;
            }
            if (resp.ok && resp.json != null) {
                fetched = parseAssignmentsArray(resp.json.optJSONArray("assignments"), riderId);
            }
        } else {
            try {
                String encoded = URLEncoder.encode(riderId, "UTF-8");
                ApiClient.ApiResponse resp = ApiClient.getInstance(appContext)
                        .getJson("/api/sql/rider-assignments?riderId=" + encoded, true, true);
                if (resp.isAuthRejected()) {
                    RiderAuthManager.getInstance(appContext)
                            .handleRevokedSessionBlocking("Rider authorization rejected by server (HTTP " + resp.statusCode + ").");
                    return false;
                }
                if (resp.ok && resp.json != null) {
                    JSONArray arr = resp.json.optJSONArray("assignments");
                    if (arr == null) arr = resp.json.optJSONArray("data");
                    fetched = parseAssignmentsArray(arr, riderId);
                }
            } catch (Exception ignored) {
            }

            // Always merge Firestore riderAssignments so Counter Firestore mirrors show up even when SQL is empty/unreachable
            String profileEmail = (profile != null && profile.email != null)
                    ? profile.email.trim().toLowerCase(Locale.US) : "";
            String profileUid = (profile != null && profile.uid != null) ? profile.uid.trim() : "";
            List<DeliveryAssignmentEntity> fsFetched =
                    fetchAssignmentsFromFirestoreBlocking(riderId, profileEmail, profileUid);
            if (fetched == null && fsFetched == null) {
                return false;
            }
            Map<String, DeliveryAssignmentEntity> mergedById = new HashMap<>();
            if (fsFetched != null) {
                for (DeliveryAssignmentEntity a : fsFetched) {
                    if (a != null && a.id != null) mergedById.put(a.id, a);
                }
            }
            if (fetched != null) {
                for (DeliveryAssignmentEntity a : fetched) {
                    if (a != null && a.id != null) mergedById.put(a.id, a);
                }
            }
            fetched = new ArrayList<>(mergedById.values());
        }

        if (fetched == null) {
            // Never overwrite cached Room rows on network failure
            return false;
        }

        mergeFetchedAssignmentsIntoRoom(riderId, fetched);
        RiderPrefs.getInstance(appContext).setLastSyncMs(System.currentTimeMillis());
        return true;
    }

    private List<DeliveryAssignmentEntity> fetchAssignmentsFromFirestoreBlocking(
            String riderId, String riderEmail, String riderUid) {
        FirebaseFirestore fs = RiderApp.getFirestore();
        if (fs == null) return null;
        Map<String, DeliveryAssignmentEntity> byId = new HashMap<>();
        boolean anyOk = false;
        long nowMs = System.currentTimeMillis();
        // Rider assign bug fix: teen pehchan se dhoondo, doc id, Gmail uid, email.
        // Delivered/completed par koi status filter nahi, deliver ke baad ghayab nahi hoga.
        String[][] queries = {
                {"riderId", riderId},
                {"riderId", riderUid},
                {"riderEmail", riderEmail},
        };
        java.util.Set<String> seenQueries = new java.util.HashSet<>();
        for (String[] q : queries) {
            if (q[1] == null || q[1].trim().isEmpty()) continue;
            if (!seenQueries.add(q[0] + "=" + q[1].trim())) continue;
            try {
                QuerySnapshot qs = Tasks.await(
                        fs.collection("riderAssignments").whereEqualTo(q[0], q[1].trim()).get(),
                        10, TimeUnit.SECONDS
                );
                anyOk = true;
                for (DocumentSnapshot doc : qs.getDocuments()) {
                    Map<String, Object> rawMap = doc.getData();
                    if (rawMap == null) continue;
                    JSONObject clean = RiderDataSanitizer.stripFinancialAndSecretFields(new JSONObject(rawMap));
                    DeliveryAssignmentEntity entity = mapJsonToEntity(clean, doc.getId(), riderId, nowMs);
                    if (entity != null) byId.put(entity.id, entity);
                }
            } catch (Exception ignored) {
            }
        }
        return anyOk ? new ArrayList<>(byId.values()) : null;
    }

    /** Sirf baqi COD parho. Paid online par server codDue/remaining 0 bhejta hai. */
    private long readCodDuePkr(JSONObject j) {
        String[] keys = {"codDuePkr", "cod_due_pkr", "remainingBalancePkr", "remaining_balance_pkr"};
        for (String k : keys) {
            if (j.has(k) && !j.isNull(k)) {
                double v = j.optDouble(k, Double.NaN);
                if (!Double.isNaN(v) && !Double.isInfinite(v)) {
                    return Math.max(0L, Math.round(v));
                }
            }
        }
        return 0L;
    }

    private void mergeFetchedAssignmentsIntoRoom(String riderId, List<DeliveryAssignmentEntity> serverList) {
        List<DeliveryAssignmentEntity> existingList = db.deliveryAssignmentDao().listForRiderSync(riderId);
        Map<String, DeliveryAssignmentEntity> existingMap = new HashMap<>();
        for (DeliveryAssignmentEntity ex : existingList) {
            existingMap.put(ex.id, ex);
        }

        List<DeliveryAssignmentEntity> merged = new ArrayList<>();
        long nowMs = System.currentTimeMillis();
        Set<String> serverIds = new HashSet<>();

        for (DeliveryAssignmentEntity fresh : serverList) {
            serverIds.add(fresh.id);
            DeliveryAssignmentEntity prev = existingMap.get(fresh.id);
            if (prev == null && DeliveryStateMachine.STATUS_ASSIGNED.equals(fresh.status)) {
                // Record a local delivery alert for newly assigned delivery
                RiderNotificationEntity notif = new RiderNotificationEntity();
                notif.id = "assign_" + fresh.id;
                notif.riderId = riderId;
                notif.title = "New Delivery Assigned";
                notif.body = RiderDataSanitizer.sanitizeNotificationText(
                        "Order " + FormatUtils.safeText(fresh.orderNumber, fresh.orderId)
                                + " is ready for pickup.");
                notif.type = "assignment";
                notif.orderId = fresh.orderId;
                notif.assignmentId = fresh.id;
                notif.read = false;
                notif.createdAtMs = nowMs;
                db.riderNotificationDao().upsert(notif);
            }

            if (prev != null && prev.hasPendingSync) {
                // Preserve local pending badge unless server already reached terminal or matched target
                if (DeliveryStateMachine.isTerminal(fresh.status)
                        || fresh.status.equals(prev.pendingLocalStatus)) {
                    fresh.hasPendingSync = false;
                    fresh.pendingLocalStatus = "";
                } else {
                    fresh.hasPendingSync = true;
                    fresh.pendingLocalStatus = prev.pendingLocalStatus;
                }
            }
            merged.add(fresh);
        }

        // Preserve any locally active assignments with unsynced ops not yet echoed back
        for (DeliveryAssignmentEntity prev : existingList) {
            if (!serverIds.contains(prev.id) && prev.hasPendingSync) {
                merged.add(prev);
            }
        }

        if (!merged.isEmpty()) {
            db.deliveryAssignmentDao().upsertAll(merged);
        }
    }

    // ---- WorkManager Outbox Execution ----

    public SyncBatchOutcome processPendingOperationsBlocking() {
        if (!NetworkMonitor.getInstance(appContext).isOnlineNow()) {
            return SyncBatchOutcome.RETRY_NEEDED;
        }

        // 1. Verify session is still active & authorized before replaying mutations
        RiderAuthManager.AuthResolution auth = RiderAuthManager.getInstance(appContext).resolveCurrentSessionBlocking();
        if (auth.state == RiderAuthManager.SessionState.SUSPENDED
                || auth.state == RiderAuthManager.SessionState.SIGNED_OUT) {
            return SyncBatchOutcome.AUTH_REVOKED;
        }
        if (auth.state != RiderAuthManager.SessionState.APPROVED || auth.profile == null) {
            return SyncBatchOutcome.RETRY_NEEDED;
        }

        String riderId = auth.profile.riderId;
        boolean isPhoneMode = "phone".equalsIgnoreCase(auth.profile.authMethod);

        // 2. Pull fresh server state first so conflict checks have up-to-date server statuses
        fetchAndMergeAssignmentsBlocking(riderId);

        List<PendingOperationEntity> ops = db.pendingOperationDao().listActionableSync();
        long nowMs = System.currentTimeMillis();
        boolean anyRetryNeeded = false;

        for (PendingOperationEntity op : ops) {
            if (op.nextRetryAtMs > nowMs && PendingOperationEntity.STATE_FAILED.equals(op.syncState)) {
                anyRetryNeeded = true;
                continue;
            }
            db.pendingOperationDao().updateStateSync(op.operationId, PendingOperationEntity.STATE_SYNCING, nowMs);

            if (PendingOperationEntity.OP_STATUS_TRANSITION.equals(op.operationType)
                    || PendingOperationEntity.OP_DECLINE.equals(op.operationType)) {
                SyncBatchOutcome res = replayStatusOperationBlocking(op, auth.profile, isPhoneMode);
                if (res == SyncBatchOutcome.AUTH_REVOKED) return SyncBatchOutcome.AUTH_REVOKED;
                if (res == SyncBatchOutcome.RETRY_NEEDED) anyRetryNeeded = true;
            } else if (PendingOperationEntity.OP_TOGGLE_ONLINE.equals(op.operationType)) {
                SyncBatchOutcome res = replayOnlineToggleBlocking(op, auth.profile, isPhoneMode);
                if (res == SyncBatchOutcome.AUTH_REVOKED) return SyncBatchOutcome.AUTH_REVOKED;
                if (res == SyncBatchOutcome.RETRY_NEEDED) anyRetryNeeded = true;
            } else if (PendingOperationEntity.OP_PROFILE_UPDATE.equals(op.operationType)) {
                SyncBatchOutcome res = replayProfileUpdateBlocking(op, auth.profile);
                if (res == SyncBatchOutcome.RETRY_NEEDED) anyRetryNeeded = true;
            }
        }

        // Pull latest confirmed state after pushing outbox
        fetchAndMergeAssignmentsBlocking(riderId);
        db.pendingOperationDao().pruneSyncedOlderThan(System.currentTimeMillis() - 24L * 60L * 60L * 1000L);
        db.syncHistoryDao().trimOldSync();

        return anyRetryNeeded ? SyncBatchOutcome.RETRY_NEEDED : SyncBatchOutcome.ALL_SYNCED;
    }

    private SyncBatchOutcome replayStatusOperationBlocking(
            PendingOperationEntity op,
            RiderProfileEntity profile,
            boolean isPhoneMode
    ) {
        long nowMs = System.currentTimeMillis();
        String nowIso = FormatUtils.nowIsoUtc();

        // Conflict detection against freshly fetched server assignment
        DeliveryAssignmentEntity latest = db.deliveryAssignmentDao().getByIdSync(op.assignmentId);
        if (latest != null && DeliveryStateMachine.isTerminal(latest.status)
                && !latest.status.equals(op.targetStatus)) {
            markConflict(op, "Order already " + DeliveryStateMachine.humanLabel(latest.status) + " on server.");
            db.deliveryAssignmentDao().markServerConfirmedSync(op.assignmentId, latest.status, nowIso, nowMs);
            return SyncBatchOutcome.ALL_SYNCED;
        }

        try {
            JSONObject body = new JSONObject();
            body.put("status", op.targetStatus);
            body.put("assignmentStatus", op.targetStatus);
            body.put("riderId", profile.riderId);
            body.put("riderName", profile.name);
            body.put("idempotencyKey", op.idempotencyKey);
            String mappedOrderStatus = DeliveryStateMachine.mapToOrderStatus(op.targetStatus);
            if (mappedOrderStatus != null) {
                body.put("orderStatus", mappedOrderStatus);
            }
            JSONObject orderPatch = new JSONObject();
            orderPatch.put("updatedAt", nowIso);
            if (DeliveryStateMachine.STATUS_ACCEPTED.equals(op.targetStatus)) {
                orderPatch.put("riderAcceptedAt", nowIso);
            } else if (DeliveryStateMachine.STATUS_PICKED_UP.equals(op.targetStatus)) {
                orderPatch.put("status", "dispatched");
                orderPatch.put("operationalState", "OUT_FOR_DELIVERY");
                orderPatch.put("dispatchedAt", nowIso);
            } else if (DeliveryStateMachine.STATUS_DELIVERED.equals(op.targetStatus)) {
                // Server derives completed (online paid) vs delivered (COD pending handover)
                // from the authoritative Supabase order row so Rider never holds financial fields.
                orderPatch.put("deliveredAt", nowIso);
            } else if (DeliveryStateMachine.STATUS_FAILED.equals(op.targetStatus)
                    || "delivery_failed".equalsIgnoreCase(op.targetStatus)) {
                orderPatch.put("status", "ready");
                orderPatch.put("operationalState", "READY");
                if (op.reason != null && !op.reason.isEmpty()) {
                    orderPatch.put("riderFailureReason", op.reason);
                }
            } else if (DeliveryStateMachine.STATUS_DECLINED.equals(op.targetStatus)) {
                orderPatch.put("status", "ready");
                orderPatch.put("operationalState", "READY");
                orderPatch.put("riderId", "");
                orderPatch.put("riderName", "");
                orderPatch.put("riderPhone", "");
            }
            if (latest != null && latest.orderId != null && !latest.orderId.isEmpty()) {
                body.put("orderId", latest.orderId);
            }
            body.put("orderPatch", orderPatch);
            if (op.reason != null && !op.reason.isEmpty()) {
                if (DeliveryStateMachine.STATUS_DECLINED.equals(op.targetStatus)) {
                    body.put("declineReason", op.reason);
                } else {
                    body.put("failureReason", op.reason);
                }
            }
            if (LocationNavigationUtils.isValidLatLng(profile.lastLat, profile.lastLng)) {
                body.put("riderLat", profile.lastLat);
                body.put("riderLng", profile.lastLng);
            }
            body.put("updatedAt", nowIso);

            String endpoint = isPhoneMode
                    ? "/api/rider/phone/assignment/" + URLEncoder.encode(op.assignmentId, "UTF-8")
                    : "/api/sql/rider-assignments/" + URLEncoder.encode(op.assignmentId, "UTF-8");

            ApiClient.ApiResponse resp = isPhoneMode
                    ? ApiClient.getInstance(appContext).postJson(endpoint, body, true, true)
                    : ApiClient.getInstance(appContext).patchJson(endpoint, body, true, true);

            if (resp.isAuthRejected()) {
                RiderAuthManager.getInstance(appContext)
                        .handleRevokedSessionBlocking("Server rejected Rider sync (" + resp.statusCode + ").");
                return SyncBatchOutcome.AUTH_REVOKED;
            }
            if (resp.isConflictOrGone()) {
                markConflict(op, "Server conflict (" + resp.statusCode + "): " + resp.error);
                if (latest != null) {
                    db.deliveryAssignmentDao().markServerConfirmedSync(op.assignmentId, latest.status, nowIso, nowMs);
                }
                return SyncBatchOutcome.ALL_SYNCED;
            }
            if (!resp.ok) {
                scheduleOperationRetry(op, resp.error);
                return SyncBatchOutcome.RETRY_NEEDED;
            }

            // Mirror non-financial status update to Firestore riderAssignments for realtime listeners
            if (!isPhoneMode) {
                mirrorStatusToFirestoreBestEffort(op, profile, nowIso);
            }

            db.pendingOperationDao().updateStateSync(op.operationId, PendingOperationEntity.STATE_SYNCED, nowMs);
            db.deliveryAssignmentDao().markServerConfirmedSync(op.assignmentId, op.targetStatus, nowIso, nowMs);
            recordSyncHistory(op.operationId, profile.riderId,
                    "Order " + FormatUtils.safeText(op.orderNumber, op.orderId) + " -> "
                            + DeliveryStateMachine.humanLabel(op.targetStatus),
                    "SUCCESS", "Confirmed by backend");
            return SyncBatchOutcome.ALL_SYNCED;
        } catch (Exception e) {
            scheduleOperationRetry(op, e.getMessage() != null ? e.getMessage() : "Sync error");
            return SyncBatchOutcome.RETRY_NEEDED;
        }
    }

    private void mirrorStatusToFirestoreBestEffort(PendingOperationEntity op, RiderProfileEntity profile, String nowIso) {
        FirebaseFirestore fs = RiderApp.getFirestore();
        if (fs == null) return;
        try {
            Map<String, Object> patch = new HashMap<>();
            patch.put("status", op.targetStatus);
            patch.put("updatedAt", nowIso);
            if (DeliveryStateMachine.STATUS_ACCEPTED.equals(op.targetStatus)) patch.put("acceptedAt", nowIso);
            if (DeliveryStateMachine.STATUS_ARRIVED_RESTAURANT.equals(op.targetStatus)) patch.put("arrivedRestaurantAt", nowIso);
            if (DeliveryStateMachine.STATUS_PICKED_UP.equals(op.targetStatus)) patch.put("pickedUpAt", nowIso);
            if (DeliveryStateMachine.STATUS_ARRIVED_CUSTOMER.equals(op.targetStatus)) patch.put("arrivedCustomerAt", nowIso);
            if (DeliveryStateMachine.STATUS_DELIVERED.equals(op.targetStatus)) patch.put("deliveredAt", nowIso);
            if (DeliveryStateMachine.STATUS_FAILED.equals(op.targetStatus)) {
                patch.put("failedAt", nowIso);
                patch.put("failureReason", op.reason);
            }
            if (DeliveryStateMachine.STATUS_DECLINED.equals(op.targetStatus)) {
                patch.put("declineReason", op.reason);
            }
            Tasks.await(fs.collection("riderAssignments").document(op.assignmentId)
                    .set(patch, SetOptions.merge()), 8, TimeUnit.SECONDS);
        } catch (Exception ignored) {
        }
    }

    private SyncBatchOutcome replayOnlineToggleBlocking(
            PendingOperationEntity op,
            RiderProfileEntity profile,
            boolean isPhoneMode
    ) {
        long nowMs = System.currentTimeMillis();
        String nowIso = FormatUtils.nowIsoUtc();
        try {
            JSONObject payload = new JSONObject(op.payloadJson);
            boolean goOnline = payload.optBoolean("isOnline", profile.isOnline);
            double lat = payload.optDouble("lat", profile.lastLat);
            double lng = payload.optDouble("lng", profile.lastLng);

            JSONObject body = new JSONObject();
            body.put("riderId", profile.riderId);
            body.put("riderName", profile.name);
            body.put("riderPhone", profile.phone);
            body.put("isOnline", goOnline);
            if (LocationNavigationUtils.isValidLatLng(lat, lng)) {
                body.put("lat", lat);
                body.put("lng", lng);
            }
            body.put("updatedAt", nowIso);

            String endpoint = isPhoneMode ? "/api/rider/phone/online" : "/api/automation/riders/heartbeat";
            ApiClient.ApiResponse resp = ApiClient.getInstance(appContext).postJson(endpoint, body, true, true);
            if (resp.isAuthRejected()) {
                RiderAuthManager.getInstance(appContext).handleRevokedSessionBlocking("Online status update rejected.");
                return SyncBatchOutcome.AUTH_REVOKED;
            }
            if (!resp.ok) {
                scheduleOperationRetry(op, resp.error);
                return SyncBatchOutcome.RETRY_NEEDED;
            }

            if (!isPhoneMode) {
                FirebaseFirestore fs = RiderApp.getFirestore();
                if (fs != null) {
                    Map<String, Object> patch = new HashMap<>();
                    patch.put("isOnline", goOnline);
                    patch.put("lastSeenAt", nowIso);
                    patch.put("updatedAt", nowIso);
                    try {
                        Tasks.await(fs.collection("riders").document(profile.riderId)
                                .set(patch, SetOptions.merge()), 8, TimeUnit.SECONDS);
                    } catch (Exception ignored) {
                    }
                }
            }

            db.pendingOperationDao().updateStateSync(op.operationId, PendingOperationEntity.STATE_SYNCED, nowMs);
            recordSyncHistory(op.operationId, profile.riderId,
                    goOnline ? "Rider status: Online" : "Rider status: Offline", "SUCCESS", "Synced");
            return SyncBatchOutcome.ALL_SYNCED;
        } catch (Exception e) {
            scheduleOperationRetry(op, e.getMessage() != null ? e.getMessage() : "Toggle sync failed");
            return SyncBatchOutcome.RETRY_NEEDED;
        }
    }

    private SyncBatchOutcome replayProfileUpdateBlocking(PendingOperationEntity op, RiderProfileEntity profile) {
        long nowMs = System.currentTimeMillis();
        FirebaseFirestore fs = RiderApp.getFirestore();
        if (fs == null || "phone".equalsIgnoreCase(profile.authMethod)) {
            db.pendingOperationDao().updateStateSync(op.operationId, PendingOperationEntity.STATE_SYNCED, nowMs);
            return SyncBatchOutcome.ALL_SYNCED;
        }
        try {
            JSONObject payload = new JSONObject(op.payloadJson);
            Map<String, Object> patch = new HashMap<>();
            patch.put("name", payload.optString("name", profile.name));
            patch.put("phone", payload.optString("phone", profile.phone));
            patch.put("vehicleType", payload.optString("vehicleType", profile.vehicleType));
            patch.put("plateNumber", payload.optString("plateNumber", profile.plateNumber));
            patch.put("updatedAt", FormatUtils.nowIsoUtc());
            Tasks.await(fs.collection("riders").document(profile.riderId)
                    .set(patch, SetOptions.merge()), 10, TimeUnit.SECONDS);
            db.pendingOperationDao().updateStateSync(op.operationId, PendingOperationEntity.STATE_SYNCED, nowMs);
            recordSyncHistory(op.operationId, profile.riderId, "Profile updated", "SUCCESS", "Saved to Firestore");
            return SyncBatchOutcome.ALL_SYNCED;
        } catch (Exception e) {
            scheduleOperationRetry(op, e.getMessage() != null ? e.getMessage() : "Profile update failed");
            return SyncBatchOutcome.RETRY_NEEDED;
        }
    }

    private void scheduleOperationRetry(PendingOperationEntity op, String error) {
        long nowMs = System.currentTimeMillis();
        int nextRetries = op.retryCount + 1;
        long backoffMs = Math.min(15L * 60L * 1000L, 15_000L * (1L << Math.min(nextRetries, 6)));
        db.pendingOperationDao().markRetrySync(
                op.operationId,
                PendingOperationEntity.STATE_FAILED,
                nextRetries,
                error == null ? "Network error" : error,
                nowMs + backoffMs,
                nowMs
        );
        recordSyncHistory(op.operationId, op.riderId,
                "Retry #" + nextRetries + " scheduled", "FAILED",
                error == null ? "Transient network error" : error);
    }

    private void markConflict(PendingOperationEntity op, String reason) {
        long nowMs = System.currentTimeMillis();
        db.pendingOperationDao().markRetrySync(
                op.operationId,
                PendingOperationEntity.STATE_CONFLICT,
                op.retryCount,
                reason,
                0L,
                nowMs
        );
        recordSyncHistory(op.operationId, op.riderId,
                "Conflict on " + FormatUtils.safeText(op.orderNumber, op.assignmentId),
                "CONFLICT", reason);
    }

    private void recordSyncHistory(String opId, String riderId, String summary, String outcome, String details) {
        SyncHistoryEntity h = new SyncHistoryEntity();
        h.operationId = opId == null ? "" : opId;
        h.riderId = riderId == null ? "" : riderId;
        h.summary = summary;
        h.outcome = outcome;
        h.details = details == null ? "" : details;
        h.timestampMs = System.currentTimeMillis();
        db.syncHistoryDao().insert(h);
    }

    private void evaluateAutoStopLiveLocationSync(String riderId, String transitionedStatus) {
        RiderProfileEntity profile = db.riderProfileDao().getByIdSync(riderId);
        List<DeliveryAssignmentEntity> all = db.deliveryAssignmentDao().listForRiderSync(riderId);
        int activeCount = 0;
        for (DeliveryAssignmentEntity d : all) {
            if (!DeliveryStateMachine.isTerminal(d.getEffectiveStatus())) {
                activeCount++;
            }
        }
        boolean riderOnline = profile != null && profile.isOnline;
        if (LocationNavigationUtils.shouldAutoStopLiveSharing(
                RiderLocationService.isCurrentlyTracking(), activeCount, transitionedStatus, riderOnline)) {
            RiderLocationService.stop(appContext);
        }
    }

    // ---- Strict Sanitized JSON Mapping (ZERO financial fields) ----

    private List<DeliveryAssignmentEntity> parseAssignmentsArray(JSONArray arr, String riderId) {
        List<DeliveryAssignmentEntity> out = new ArrayList<>();
        if (arr == null) return out;
        long nowMs = System.currentTimeMillis();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj == null) continue;
            JSONObject clean = RiderDataSanitizer.stripFinancialAndSecretFields(obj);
            DeliveryAssignmentEntity e = mapJsonToEntity(clean, clean.optString("id", ""), riderId, nowMs);
            if (e != null) out.add(e);
        }
        return out;
    }

    private DeliveryAssignmentEntity mapJsonToEntity(JSONObject j, String fallbackId, String defaultRiderId, long syncMs) {
        if (j == null) return null;
        String id = FormatUtils.safeText(j.optString("id", ""), fallbackId);
        if (id.isEmpty()) return null;

        DeliveryAssignmentEntity e = new DeliveryAssignmentEntity();
        e.id = id;
        e.orderId = FormatUtils.safeText(j.optString("order_id", j.optString("orderId", "")), id);
        e.orderNumber = FormatUtils.safeText(
                j.optString("order_number", j.optString("orderNumber", "")),
                "#" + (e.orderId.length() > 6 ? e.orderId.substring(e.orderId.length() - 6).toUpperCase(Locale.US) : e.orderId)
        );
        // Rider assign bug fix (29 Dec): assignment par riderId kabhi Admin doc id,
        // kabhi Gmail uid hota hai. Room ki pehchan hamesha login profile wali
        // defaultRiderId rakho, warna DAO observeForRider order ghayab kar deta hai.
        // Assignment wala asal id riderDocId mein mehfooz rehta hai.
        String assignmentRiderId = j.optString("rider_firebase_uid",
                j.optString("riderId", j.optString("rider_id", "")));
        e.riderId = defaultRiderId;
        e.riderDocId = FormatUtils.safeText(
                j.optString("rider_doc_id", j.optString("riderDocId", "")), assignmentRiderId);
        e.riderName = j.optString("rider_name", j.optString("riderName", ""));

        e.customerName = j.optString("customer_name", j.optString("customerName", ""));
        e.customerPhone = j.optString("customer_phone", j.optString("customerPhone", ""));
        e.deliveryAddress = j.optString("delivery_address", j.optString("deliveryAddress", ""));
        e.deliveryInstructions = j.optString("delivery_instructions", j.optString("deliveryInstructions", ""));
        e.itemsSummary = buildItemsSummary(j);

        e.deliveryLat = readDouble(j, "delivery_lat", "deliveryLat", "customer_lat", "customerLat");
        e.deliveryLng = readDouble(j, "delivery_lng", "deliveryLng", "customer_lng", "customerLng");
        JSONObject custLoc = j.optJSONObject("customerLocation");
        if (custLoc != null && !LocationNavigationUtils.isValidLatLng(e.deliveryLat, e.deliveryLng)) {
            e.deliveryLat = custLoc.optDouble("lat", Double.NaN);
            e.deliveryLng = custLoc.optDouble("lng", Double.NaN);
        }
        e.locationMapUrl = j.optString("location_map_url", j.optString("locationMapUrl", ""));

        e.riderLat = readDouble(j, "rider_lat", "riderLat");
        e.riderLng = readDouble(j, "rider_lng", "riderLng");
        e.riderLocationUpdatedAt = j.optString("rider_location_updated_at", j.optString("riderLocationUpdatedAt", ""));

        e.status = DeliveryStateMachine.normalizeStatus(
                j.optString("assignment_status", j.optString("status", DeliveryStateMachine.STATUS_ASSIGNED))
        );
        // Sirf baqi COD: pehle codDuePkr, phir remainingBalancePkr. Total minus
        // paid kabhi nahi, total sale rider ke paas aati hi nahi.
        e.codDuePkr = readCodDuePkr(j);
        e.declineReason = j.optString("decline_reason", j.optString("declineReason", ""));
        e.failureReason = j.optString("failure_reason", j.optString("failureReason", ""));

        e.assignedAt = j.optString("assigned_at", j.optString("assignedAt", ""));
        e.acceptedAt = j.optString("accepted_at", j.optString("acceptedAt", ""));
        e.arrivedRestaurantAt = j.optString("arrived_restaurant_at", j.optString("arrivedRestaurantAt", ""));
        e.pickedUpAt = j.optString("picked_up_at", j.optString("pickedUpAt", ""));
        e.arrivedCustomerAt = j.optString("arrived_customer_at", j.optString("arrivedCustomerAt", ""));
        e.deliveredAt = j.optString("delivered_at", j.optString("deliveredAt", ""));
        e.failedAt = j.optString("failed_at", j.optString("failedAt", ""));
        e.updatedAt = FormatUtils.safeText(j.optString("updated_at", j.optString("updatedAt", "")), FormatUtils.nowIsoUtc());
        e.lastSyncedMs = syncMs;
        return e;
    }

    /**
     * Builds quantity + item-name summary ONLY (strictly zero prices/line totals).
     */
    private String buildItemsSummary(JSONObject j) {
        String prebuilt = j.optString("items_summary", j.optString("itemsSummary", "")).trim();
        if (!prebuilt.isEmpty()) {
            return RiderDataSanitizer.sanitizeNotificationText(prebuilt);
        }
        JSONArray items = j.optJSONArray("items");
        if (items == null || items.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it == null) continue;
            int qty = Math.max(1, it.optInt("quantity", it.optInt("qty", 1)));
            String name = FormatUtils.safeText(it.optString("name", it.optString("title", "")), "Item");
            if (sb.length() > 0) sb.append(" • ");
            sb.append(qty).append("x ").append(name);
        }
        return sb.toString();
    }

    private double readDouble(JSONObject j, String... keys) {
        for (String k : keys) {
            if (j.has(k) && !j.isNull(k)) {
                double v = j.optDouble(k, Double.NaN);
                if (!Double.isNaN(v)) return v;
            }
        }
        return Double.NaN;
    }

    private void postResult(ActionCallback cb, boolean ok, String msg) {
        if (cb != null) {
            mainHandler.post(() -> cb.onResult(ok, msg));
        }
    }
}
