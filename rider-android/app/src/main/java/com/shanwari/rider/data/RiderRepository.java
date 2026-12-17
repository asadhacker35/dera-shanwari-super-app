package com.shanwari.rider.data;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.DocumentReference;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreException;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.model.AppNotification;
import com.shanwari.rider.model.OrderDetail;
import com.shanwari.rider.model.QueuedSyncEvent;
import com.shanwari.rider.model.RestaurantInfo;
import com.shanwari.rider.model.RiderAssignment;
import com.shanwari.rider.model.RiderProfile;
import com.shanwari.rider.model.RiderSosEvent;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public class RiderRepository {
    public interface Callback<T> {
        void onSuccess(T data);
        void onError(@NonNull String message);
    }

    public interface VoidCallback {
        void onSuccess(boolean committedOnline);
        void onError(@NonNull String message, boolean conflictCancelledByAdmin);
    }

    private static final ListenerRegistration NO_OP_REGISTRATION = () -> {};

    private final Context appContext;
    private final OfflineSyncQueue syncQueue;
    private final RiderSessionStore sessionStore;
    private final NetworkMonitor networkMonitor;

    public RiderRepository(@NonNull Context context) {
        this.appContext = context.getApplicationContext();
        this.syncQueue = new OfflineSyncQueue(this.appContext);
        this.sessionStore = new RiderSessionStore(this.appContext);
        this.networkMonitor = new NetworkMonitor(this.appContext);
    }

    @NonNull
    private FirebaseFirestore db() {
        return FirestoreClientProvider.getDb(appContext);
    }

    @NonNull
    private FirebaseAuth auth() {
        return FirestoreClientProvider.getAuth(appContext);
    }

    @Nullable
    public FirebaseUser currentUser() {
        try {
            return auth().getCurrentUser();
        } catch (Throwable ignored) {
            return null;
        }
    }

    @NonNull
    public OfflineSyncQueue getSyncQueue() {
        return syncQueue;
    }

    @NonNull
    public RiderSessionStore getSessionStore() {
        return sessionStore;
    }

    public void fetchRiderProfile(@NonNull String uid, @NonNull Callback<RiderProfile> cb) {
        try {
            db().collection(FirebaseContract.COL_RIDERS).document(uid).get()
                    .addOnSuccessListener(doc -> {
                        try {
                            if (doc == null || !doc.exists()) {
                                cb.onSuccess(null);
                            } else {
                                RiderProfile profile = RiderProfile.fromSnapshot(doc);
                                sessionStore.saveRiderSummary(uid, profile.name);
                                cb.onSuccess(profile);
                            }
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    })
                    .addOnFailureListener(e -> cb.onError(readableError(e)));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
        }
    }

    public void registerPendingRider(
            @NonNull String uid,
            @NonNull String email,
            @NonNull String photoUrl,
            @NonNull String name,
            @NonNull String phone,
            @NonNull String vehicleType,
            @NonNull String plateNumber,
            @NonNull Callback<RiderProfile> cb
    ) {
        try {
            String now = TimeUtils.nowIsoUtc();
            Map<String, Object> doc = new HashMap<>();
            doc.put("id", uid);
            doc.put("uid", uid);
            doc.put("email", clampStr(email, 200));
            if (!photoUrl.isEmpty()) doc.put("photoUrl", clampStr(photoUrl, 1000));
            doc.put("name", clampStr(name.trim(), 120));
            doc.put("phone", clampStr(phone.trim(), 32));
            String cleanVehicle = vehicleType.trim().isEmpty() ? "Bike" : vehicleType.trim();
            doc.put("vehicleType", clampStr(cleanVehicle, 60));
            doc.put("plateNumber", clampStr(plateNumber.trim(), 40));
            doc.put("status", FirebaseContract.RIDER_PENDING);
            doc.put("isOnline", false);
            doc.put("totalDeliveries", 0);
            doc.put("createdAt", now);
            doc.put("updatedAt", now);

            db().collection(FirebaseContract.COL_RIDERS).document(uid).set(doc)
                    .addOnSuccessListener(unused -> fetchRiderProfile(uid, cb))
                    .addOnFailureListener(e -> cb.onError(readableError(e)));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
        }
    }

    @NonNull
    public ListenerRegistration listenRiderProfile(
            @NonNull String uid,
            @NonNull Callback<RiderProfile> cb
    ) {
        try {
            return db().collection(FirebaseContract.COL_RIDERS).document(uid)
                    .addSnapshotListener((doc, err) -> {
                        if (err != null) {
                            cb.onError(readableError(err));
                            return;
                        }
                        try {
                            if (doc != null && doc.exists()) {
                                RiderProfile p = RiderProfile.fromSnapshot(doc);
                                sessionStore.saveRiderSummary(uid, p.name);
                                cb.onSuccess(p);
                            } else {
                                cb.onSuccess(null);
                            }
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
            return NO_OP_REGISTRATION;
        }
    }

    public void setAvailability(
            @NonNull String uid,
            boolean online,
            @NonNull Callback<Boolean> cb
    ) {
        setAvailabilityInternal(uid, online, true, cb);
    }

    private void setAvailabilityInternal(
            @NonNull String uid,
            boolean online,
            boolean allowTokenRetry,
            @NonNull Callback<Boolean> cb
    ) {
        try {
            String now = TimeUtils.nowIsoUtc();
            Map<String, Object> update = new HashMap<>();
            update.put("isOnline", online);
            update.put("lastSeenAt", now);
            update.put("updatedAt", now);
            db().collection(FirebaseContract.COL_RIDERS).document(uid).update(update)
                    .addOnSuccessListener(unused -> {
                        sessionStore.setLastSyncIso(now);
                        cb.onSuccess(online);
                    })
                    .addOnFailureListener(e -> {
                        boolean isPerm = e instanceof FirebaseFirestoreException
                                && ((FirebaseFirestoreException) e).getCode() == FirebaseFirestoreException.Code.PERMISSION_DENIED;
                        FirebaseUser u = currentUser();
                        if (isPerm && allowTokenRetry && u != null) {
                            u.getIdToken(true)
                                    .addOnSuccessListener(res -> setAvailabilityInternal(uid, online, false, cb))
                                    .addOnFailureListener(err -> cb.onError(readableError(e)));
                        } else {
                            cb.onError(readableError(e));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
        }
    }

    public void updatePresenceAndLocation(
            @NonNull String uid,
            double lat,
            double lng,
            float accuracyMeters
    ) {
        try {
            String now = TimeUtils.nowIsoUtc();
            Map<String, Object> update = new HashMap<>();
            update.put("lastLat", lat);
            update.put("lastLng", lng);
            update.put("locationAccuracyMeters", (double) accuracyMeters);
            update.put("lastSeenAt", now);
            update.put("updatedAt", now);
            FirebaseFirestore database = db();
            database.collection(FirebaseContract.COL_RIDERS).document(uid).update(update)
                    .addOnSuccessListener(unused -> sessionStore.setLastSyncIso(now))
                    .addOnFailureListener(e -> {});

            // Also mirror live GPS to active assignments & publicOrderTracking so customer sees live rider pin
            database.collection(FirebaseContract.COL_RIDER_ASSIGNMENTS)
                    .whereEqualTo("riderId", uid)
                    .limit(10)
                    .get()
                    .addOnSuccessListener(snap -> {
                        if (snap == null) return;
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            RiderAssignment a = RiderAssignment.fromSnapshot(d);
                            if (!a.isActive()) continue;
                            Map<String, Object> assignGps = new HashMap<>();
                            assignGps.put("riderLat", lat);
                            assignGps.put("riderLng", lng);
                            assignGps.put("riderLocationUpdatedAt", now);
                            assignGps.put("updatedAt", now);
                            database.collection(FirebaseContract.COL_RIDER_ASSIGNMENTS)
                                    .document(a.id)
                                    .update(assignGps)
                                    .addOnFailureListener(e -> {});

                            if (!a.orderId.isEmpty()) {
                                Map<String, Object> trackGps = new HashMap<>();
                                trackGps.put("riderLat", lat);
                                trackGps.put("riderLng", lng);
                                trackGps.put("riderLocationUpdatedAt", now);
                                trackGps.put("updatedAt", now);
                                database.collection(FirebaseContract.COL_PUBLIC_TRACKING)
                                        .document(a.orderId)
                                        .update(trackGps)
                                        .addOnFailureListener(e -> {});
                            }
                        }
                    })
                    .addOnFailureListener(e -> {});
        } catch (Throwable ignored) {
        }
    }

    public static void saveFcmTokenStatic(@NonNull String token) {
        saveFcmTokenStatic(null, token);
    }

    public static void saveFcmTokenStatic(@Nullable Context context, @NonNull String token) {
        try {
            String trimmed = token.trim();
            if (trimmed.isEmpty()) return;
            FirebaseUser user = FirestoreClientProvider.getAuth(context).getCurrentUser();
            if (user == null) return;
            Map<String, Object> update = new HashMap<>();
            update.put("fcmToken", clampStr(trimmed, 512));
            update.put("updatedAt", TimeUtils.nowIsoUtc());
            FirestoreClientProvider.getDb(context)
                    .collection(FirebaseContract.COL_RIDERS)
                    .document(user.getUid())
                    .update(update)
                    .addOnFailureListener(e -> {});
        } catch (Throwable ignored) {
        }
    }

    @NonNull
    public ListenerRegistration listenAssignments(
            @NonNull String uid,
            @NonNull Callback<List<RiderAssignment>> cb
    ) {
        try {
            return db().collection(FirebaseContract.COL_RIDER_ASSIGNMENTS)
                    .whereEqualTo("riderId", uid)
                    .limit(100)
                    .addSnapshotListener((snap, err) -> {
                        if (err != null) {
                            cb.onError(readableError(err));
                            return;
                        }
                        try {
                            List<RiderAssignment> list = new ArrayList<>();
                            if (snap != null) {
                                for (DocumentSnapshot d : snap.getDocuments()) {
                                    list.add(RiderAssignment.fromSnapshot(d));
                                }
                            }
                            Collections.sort(list, (a, b) -> safeStr(b.assignedAt).compareTo(safeStr(a.assignedAt)));
                            sessionStore.setLastSyncIso(TimeUtils.nowIsoUtc());
                            cb.onSuccess(list);
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
            return NO_OP_REGISTRATION;
        }
    }

    @NonNull
    public ListenerRegistration listenAssignment(
            @NonNull String assignmentId,
            @NonNull Callback<RiderAssignment> cb
    ) {
        try {
            return db().collection(FirebaseContract.COL_RIDER_ASSIGNMENTS).document(assignmentId)
                    .addSnapshotListener((doc, err) -> {
                        if (err != null) {
                            cb.onError(readableError(err));
                            return;
                        }
                        try {
                            if (doc != null && doc.exists()) {
                                cb.onSuccess(RiderAssignment.fromSnapshot(doc));
                            } else {
                                cb.onError("Assignment not found or revoked by Admin.");
                            }
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
            return NO_OP_REGISTRATION;
        }
    }

    @NonNull
    public ListenerRegistration listenOrderDetail(
            @NonNull String orderId,
            @NonNull Callback<OrderDetail> cb
    ) {
        try {
            return db().collection(FirebaseContract.COL_ORDERS).document(orderId)
                    .addSnapshotListener((doc, err) -> {
                        if (err != null) {
                            cb.onError(readableError(err));
                            return;
                        }
                        try {
                            if (doc != null && doc.exists()) {
                                cb.onSuccess(OrderDetail.fromSnapshot(doc));
                            } else {
                                cb.onError("Order removed or reassigned.");
                            }
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
            return NO_OP_REGISTRATION;
        }
    }

    public void fetchRestaurantInfo(@NonNull Callback<RestaurantInfo> cb) {
        try {
            db().collection(FirebaseContract.COL_SETTINGS).document(FirebaseContract.DOC_SETTINGS_DEFAULT)
                    .get()
                    .addOnSuccessListener(doc -> {
                        try {
                            if (doc != null && doc.exists()) {
                                RestaurantInfo info = RestaurantInfo.fromSnapshot(doc);
                                sessionStore.saveRestaurantEmergencyPhone(info.bestEmergencyNumber());
                                cb.onSuccess(info);
                            } else {
                                cb.onSuccess(new RestaurantInfo());
                            }
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    })
                    .addOnFailureListener(e -> cb.onError(readableError(e)));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
        }
    }

    @NonNull
    public ListenerRegistration listenNotifications(
            @NonNull String uid,
            @NonNull Callback<List<AppNotification>> cb
    ) {
        try {
            return db().collection(FirebaseContract.COL_NOTIFICATIONS)
                    .whereEqualTo("riderId", uid)
                    .limit(50)
                    .addSnapshotListener((snap, err) -> {
                        if (err != null) {
                            cb.onError(readableError(err));
                            return;
                        }
                        try {
                            List<AppNotification> items = new ArrayList<>();
                            if (snap != null) {
                                for (DocumentSnapshot d : snap.getDocuments()) {
                                    items.add(AppNotification.fromSnapshot(d));
                                }
                            }
                            Collections.sort(items, (a, b) -> safeStr(b.createdAt).compareTo(safeStr(a.createdAt)));
                            cb.onSuccess(items);
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
            return NO_OP_REGISTRATION;
        }
    }

    @NonNull
    public ListenerRegistration listenOpenSos(
            @NonNull String uid,
            @NonNull Callback<List<RiderSosEvent>> cb
    ) {
        try {
            return db().collection(FirebaseContract.COL_RIDER_SOS)
                    .whereEqualTo("riderId", uid)
                    .limit(20)
                    .addSnapshotListener((snap, err) -> {
                        if (err != null) {
                            cb.onError(readableError(err));
                            return;
                        }
                        try {
                            List<RiderSosEvent> items = new ArrayList<>();
                            if (snap != null) {
                                for (DocumentSnapshot d : snap.getDocuments()) {
                                    items.add(RiderSosEvent.fromSnapshot(d));
                                }
                            }
                            Collections.sort(items, (a, b) -> safeStr(b.createdAt).compareTo(safeStr(a.createdAt)));
                            cb.onSuccess(items);
                        } catch (Throwable t) {
                            cb.onError(readableThrowable(t));
                        }
                    });
        } catch (Throwable t) {
            cb.onError(readableThrowable(t));
            return NO_OP_REGISTRATION;
        }
    }

    public void transitionAssignmentStatus(
            @NonNull RiderAssignment assignment,
            @NonNull String targetStatus,
            @Nullable String reason,
            @Nullable Double collectedCashPkr,
            @Nullable String cashMismatchNote,
            boolean acceptDeclineEnabled,
            @NonNull VoidCallback cb
    ) {
        FirebaseUser user = currentUser();
        if (user == null) {
            cb.onError("Not signed in.", false);
            return;
        }
        if (!DeliveryTransitionValidator.canTransition(assignment.status, targetStatus, acceptDeclineEnabled)) {
            cb.onError("Invalid or duplicate transition from " + assignment.status + " to " + targetStatus, false);
            return;
        }

        String eventId = "evt_rider_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String now = TimeUtils.nowIsoUtc();

        if (!networkMonitor.isOnlineNow()) {
            QueuedSyncEvent ev = new QueuedSyncEvent();
            ev.eventId = eventId;
            ev.kind = "assignment_status";
            ev.targetId = assignment.id;
            ev.orderId = assignment.orderId;
            ev.nextStatus = targetStatus;
            ev.reason = reason != null ? reason : "";
            ev.note = cashMismatchNote != null ? cashMismatchNote : "";
            ev.collectedCashPkr = collectedCashPkr;
            ev.clientTimestampIso = now;
            syncQueue.enqueue(ev);
            cb.onSuccess(false);
            return;
        }

        executeAssignmentTransitionOnline(
                user,
                assignment,
                targetStatus,
                reason,
                collectedCashPkr,
                cashMismatchNote,
                eventId,
                now,
                cb
        );
    }

    private void executeAssignmentTransitionOnline(
            @NonNull FirebaseUser user,
            @NonNull RiderAssignment assignment,
            @NonNull String targetStatus,
            @Nullable String reason,
            @Nullable Double collectedCashPkr,
            @Nullable String cashMismatchNote,
            @NonNull String eventId,
            @NonNull String timestampIso,
            @NonNull VoidCallback cb
    ) {
        try {
            FirebaseFirestore database = db();
            DocumentReference assignRef = database.collection(FirebaseContract.COL_RIDER_ASSIGNMENTS).document(assignment.id);
            assignRef.get().addOnSuccessListener(freshDoc -> {
                try {
                    if (freshDoc == null || !freshDoc.exists()) {
                        cb.onError("Assignment no longer exists.", true);
                        return;
                    }
                    RiderAssignment fresh = RiderAssignment.fromSnapshot(freshDoc);
                    if (!user.getUid().equals(fresh.riderId)) {
                        cb.onError("Order was reassigned to another rider by Admin.", true);
                        return;
                    }
                    if (DeliveryTransitionValidator.isAdminConflict(fresh.status)) {
                        cb.onError("Admin already updated/cancelled this order (" + fresh.status + ").", true);
                        return;
                    }
                    if (eventId.equals(fresh.lastEventId) || targetStatus.equals(fresh.status)) {
                        cb.onSuccess(true);
                        return;
                    }

                    Map<String, Object> assignUpdate = new HashMap<>();
                    assignUpdate.put("status", targetStatus);
                    assignUpdate.put("lastEventId", eventId);
                    assignUpdate.put("updatedAt", timestampIso);
                    switch (targetStatus) {
                        case FirebaseContract.STATUS_ACCEPTED:
                            assignUpdate.put("acceptedAt", timestampIso);
                            break;
                        case FirebaseContract.STATUS_ARRIVED_RESTAURANT:
                            assignUpdate.put("arrivedRestaurantAt", timestampIso);
                            break;
                        case FirebaseContract.STATUS_PICKED_UP:
                            assignUpdate.put("pickedUpAt", timestampIso);
                            break;
                        case FirebaseContract.STATUS_ARRIVED_CUSTOMER:
                            assignUpdate.put("arrivedCustomerAt", timestampIso);
                            break;
                        case FirebaseContract.STATUS_DELIVERED:
                            assignUpdate.put("deliveredAt", timestampIso);
                            if (fresh.requiresCashCollection()) {
                                double cashAmt = collectedCashPkr != null ? collectedCashPkr : fresh.totalPkr;
                                assignUpdate.put("collectedCashPkr", cashAmt);
                                assignUpdate.put("cashHandoverStatus", "with_rider");
                                assignUpdate.put("cashCollectedAt", timestampIso);
                            } else {
                                if (collectedCashPkr != null) assignUpdate.put("collectedCashPkr", collectedCashPkr);
                                assignUpdate.put("cashHandoverStatus", "not_applicable");
                            }
                            if (cashMismatchNote != null && !cashMismatchNote.trim().isEmpty()) {
                                assignUpdate.put("cashMismatchNote", clampStr(cashMismatchNote.trim(), 300));
                            }
                            break;
                        case FirebaseContract.STATUS_FAILED:
                            assignUpdate.put("failedAt", timestampIso);
                            assignUpdate.put("failureReason", clampStr(reason != null ? reason : "Delivery issue", 300));
                            break;
                        case FirebaseContract.STATUS_DECLINED:
                            assignUpdate.put("declinedAt", timestampIso);
                            assignUpdate.put("declineReason", clampStr(reason != null ? reason : "Rider declined", 300));
                            break;
                    }

                    // Step 1: Commit primary riderAssignments status transition first so auxiliary docs never block Accept/Arrived/PickedUp/Delivered
                    assignRef.update(assignUpdate)
                            .addOnSuccessListener(unused -> {
                                sessionStore.setLastSyncIso(timestampIso);
                                cb.onSuccess(true);

                                // Step 2: Best-effort parallel sync to orders, publicOrderTracking, order events, notifications, and rider profile
                                final String orderTargetStatus;
                                if (FirebaseContract.STATUS_DELIVERED.equals(targetStatus)) {
                                    orderTargetStatus = "delivered";
                                } else if (FirebaseContract.STATUS_PICKED_UP.equals(targetStatus)) {
                                    orderTargetStatus = "dispatched";
                                } else {
                                    orderTargetStatus = null;
                                }

                                if (orderTargetStatus != null && !assignment.orderId.isEmpty()) {
                                    Map<String, Object> orderPatch = new HashMap<>();
                                    orderPatch.put("status", orderTargetStatus);
                                    orderPatch.put("updatedAt", timestampIso);
                                    if ("delivered".equals(orderTargetStatus)) {
                                        orderPatch.put("deliveredAt", timestampIso);
                                    }
                                    database.collection(FirebaseContract.COL_ORDERS)
                                            .document(assignment.orderId)
                                            .update(orderPatch)
                                            .addOnFailureListener(e -> {});

                                    Map<String, Object> trackingPatch = new HashMap<>();
                                    trackingPatch.put("status", orderTargetStatus);
                                    trackingPatch.put("updatedAt", timestampIso);
                                    database.collection(FirebaseContract.COL_PUBLIC_TRACKING)
                                            .document(assignment.orderId)
                                            .update(trackingPatch)
                                            .addOnFailureListener(e -> {});
                                }

                                if (!assignment.orderId.isEmpty()) {
                                    Map<String, Object> evt = new HashMap<>();
                                    evt.put("id", eventId);
                                    evt.put("eventId", eventId);
                                    evt.put("orderId", assignment.orderId);
                                    evt.put("riderId", user.getUid());
                                    evt.put("action", "rider_" + targetStatus);
                                    evt.put("fromStatus", fresh.status);
                                    evt.put("toStatus", targetStatus);
                                    evt.put("note", clampStr(buildEventNote(targetStatus, reason, collectedCashPkr, cashMismatchNote), 400));
                                    evt.put("actorEmail", clampStr(user.getEmail() != null ? user.getEmail() : user.getUid(), 200));
                                    evt.put("createdAt", timestampIso);
                                    database.collection(FirebaseContract.COL_ORDERS)
                                            .document(assignment.orderId)
                                            .collection(FirebaseContract.SUBCOL_ORDER_EVENTS)
                                            .document(eventId)
                                            .set(evt)
                                            .addOnFailureListener(e -> {});
                                }

                                String notifType = mapNotificationType(targetStatus);
                                if (!notifType.isEmpty()) {
                                    String notifId = "notif_" + eventId;
                                    Map<String, Object> notif = new HashMap<>();
                                    notif.put("id", notifId);
                                    notif.put("type", notifType);
                                    notif.put("title", clampStr("Order " + assignment.orderNumber + " · " + targetStatus.replace("_", " "), 160));
                                    notif.put("message", clampStr(buildEventNote(targetStatus, reason, collectedCashPkr, cashMismatchNote), 1000));
                                    notif.put("orderId", assignment.orderId);
                                    notif.put("riderId", user.getUid());
                                    notif.put("status", "logged");
                                    notif.put("read", false);
                                    notif.put("createdAt", timestampIso);
                                    notif.put("updatedAt", timestampIso);
                                    database.collection(FirebaseContract.COL_NOTIFICATIONS)
                                            .document(notifId)
                                            .set(notif)
                                            .addOnFailureListener(e -> {});
                                }

                                boolean clearActive = FirebaseContract.STATUS_DELIVERED.equals(targetStatus)
                                        || FirebaseContract.STATUS_FAILED.equals(targetStatus)
                                        || FirebaseContract.STATUS_DECLINED.equals(targetStatus);
                                Map<String, Object> riderPatch = new HashMap<>();
                                riderPatch.put("activeOrderId", clearActive ? "" : assignment.orderId);
                                riderPatch.put("lastSeenAt", timestampIso);
                                riderPatch.put("updatedAt", timestampIso);
                                database.collection(FirebaseContract.COL_RIDERS)
                                        .document(user.getUid())
                                        .update(riderPatch)
                                        .addOnFailureListener(e -> {});
                            })
                            .addOnFailureListener(e -> {
                                boolean isPerm = e instanceof FirebaseFirestoreException
                                        && ((FirebaseFirestoreException) e).getCode() == FirebaseFirestoreException.Code.PERMISSION_DENIED;
                                cb.onError(readableError(e), isPerm);
                            });
                } catch (Throwable t) {
                    cb.onError(readableThrowable(t), false);
                }
            }).addOnFailureListener(e -> cb.onError(readableError(e), false));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t), false);
        }
    }

    public void markCashSubmittedToCounter(
            @NonNull RiderAssignment assignment,
            @NonNull VoidCallback cb
    ) {
        FirebaseUser user = currentUser();
        if (user == null) {
            cb.onError("Not signed in.", false);
            return;
        }
        try {
            String now = TimeUtils.nowIsoUtc();
            Map<String, Object> patch = new HashMap<>();
            patch.put("cashHandoverStatus", "submitted_by_rider");
            patch.put("cashSubmittedAt", now);
            patch.put("updatedAt", now);
            db().collection(FirebaseContract.COL_RIDER_ASSIGNMENTS)
                    .document(assignment.id)
                    .update(patch)
                    .addOnSuccessListener(unused -> {
                        try {
                            String notifId = "notif_cash_" + System.currentTimeMillis();
                            double amt = assignment.collectedCashPkr != null ? assignment.collectedCashPkr : assignment.totalPkr;
                            Map<String, Object> notif = new HashMap<>();
                            notif.put("id", notifId);
                            notif.put("type", "rider_cash_submitted");
                            notif.put("title", clampStr("Cash Submitted · " + assignment.orderNumber, 160));
                            notif.put("message", clampStr("Rider submitted Rs. " + Math.round(amt) + " to counter.", 1000));
                            notif.put("orderId", assignment.orderId);
                            notif.put("riderId", user.getUid());
                            notif.put("status", "logged");
                            notif.put("read", false);
                            notif.put("createdAt", now);
                            notif.put("updatedAt", now);
                            db().collection(FirebaseContract.COL_NOTIFICATIONS).document(notifId).set(notif)
                                    .addOnFailureListener(e -> {});
                        } catch (Throwable ignored) {}
                        cb.onSuccess(true);
                    })
                    .addOnFailureListener(e -> cb.onError(readableError(e), false));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t), false);
        }
    }

    public void sendSosAlert(
            @NonNull RiderProfile rider,
            @Nullable String activeOrderId,
            @NonNull String reason,
            @Nullable String message,
            @Nullable Double lat,
            @Nullable Double lng,
            @NonNull VoidCallback cb
    ) {
        FirebaseUser user = currentUser();
        if (user == null) {
            cb.onError("Not signed in.", false);
            return;
        }
        String now = TimeUtils.nowIsoUtc();
        String sosId = "sos_" + user.getUid() + "_" + System.currentTimeMillis();

        if (!networkMonitor.isOnlineNow()) {
            QueuedSyncEvent ev = new QueuedSyncEvent();
            ev.eventId = sosId;
            ev.kind = "sos_create";
            ev.targetId = sosId;
            ev.orderId = activeOrderId != null ? activeOrderId : "";
            ev.reason = reason;
            ev.note = message != null ? message : "";
            ev.lat = lat;
            ev.lng = lng;
            ev.clientTimestampIso = now;
            syncQueue.enqueue(ev);
            cb.onSuccess(false);
            return;
        }

        try {
            Map<String, Object> doc = new HashMap<>();
            doc.put("id", sosId);
            doc.put("riderId", user.getUid());
            doc.put("riderName", rider.name);
            doc.put("riderPhone", rider.phone);
            if (activeOrderId != null && !activeOrderId.isEmpty()) doc.put("orderId", activeOrderId);
            doc.put("reason", reason);
            if (message != null && !message.trim().isEmpty()) doc.put("message", message.trim());
            if (lat != null && lng != null) {
                doc.put("lat", lat);
                doc.put("lng", lng);
            }
            doc.put("status", "open");
            doc.put("createdAt", now);
            doc.put("updatedAt", now);

            db().collection(FirebaseContract.COL_RIDER_SOS).document(sosId).set(doc)
                    .addOnSuccessListener(unused -> {
                        sessionStore.setLastSyncIso(now);
                        cb.onSuccess(true);
                    })
                    .addOnFailureListener(e -> cb.onError(readableError(e), false));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t), false);
        }
    }

    public void resolveSosAlert(
            @NonNull String sosId,
            @NonNull String resolvedReason,
            @NonNull VoidCallback cb
    ) {
        FirebaseUser user = currentUser();
        if (user == null) {
            cb.onError("Not signed in.", false);
            return;
        }
        try {
            String now = TimeUtils.nowIsoUtc();
            Map<String, Object> patch = new HashMap<>();
            patch.put("status", "resolved");
            patch.put("resolvedReason", resolvedReason.trim());
            patch.put("resolvedBy", user.getEmail() != null ? user.getEmail() : user.getUid());
            patch.put("updatedAt", now);
            db().collection(FirebaseContract.COL_RIDER_SOS).document(sosId).update(patch)
                    .addOnSuccessListener(unused -> cb.onSuccess(true))
                    .addOnFailureListener(e -> cb.onError(readableError(e), false));
        } catch (Throwable t) {
            cb.onError(readableThrowable(t), false);
        }
    }

    public void flushOfflineQueue(@Nullable RiderProfile profile) {
        try {
            if (!networkMonitor.isOnlineNow()) return;
            FirebaseUser user = currentUser();
            if (user == null) return;
            FirebaseFirestore database = db();
            List<QueuedSyncEvent> pending = syncQueue.getAll();
            for (QueuedSyncEvent ev : pending) {
                if ("assignment_status".equals(ev.kind)) {
                    database.collection(FirebaseContract.COL_RIDER_ASSIGNMENTS).document(ev.targetId).get()
                            .addOnSuccessListener(doc -> {
                                try {
                                    if (doc == null || !doc.exists()) {
                                        syncQueue.removeByEventId(ev.eventId);
                                        return;
                                    }
                                    RiderAssignment a = RiderAssignment.fromSnapshot(doc);
                                    if (!user.getUid().equals(a.riderId)
                                            || DeliveryTransitionValidator.isAdminConflict(a.status)) {
                                        // Admin cancelled/reassigned — discard stale offline event safely
                                        syncQueue.removeByEventId(ev.eventId);
                                        return;
                                    }
                                    executeAssignmentTransitionOnline(
                                            user, a, ev.nextStatus, ev.reason,
                                            ev.collectedCashPkr, ev.note, ev.eventId,
                                            TimeUtils.nowIsoUtc(),
                                            new VoidCallback() {
                                                @Override
                                                public void onSuccess(boolean committedOnline) {
                                                    syncQueue.removeByEventId(ev.eventId);
                                                }

                                                @Override
                                                public void onError(@NonNull String message, boolean conflict) {
                                                    if (conflict) {
                                                        syncQueue.removeByEventId(ev.eventId);
                                                    }
                                                }
                                            }
                                    );
                                } catch (Throwable ignored) {
                                }
                            })
                            .addOnFailureListener(e -> {});
                } else if ("sos_create".equals(ev.kind) && profile != null) {
                    Map<String, Object> doc = new HashMap<>();
                    doc.put("id", ev.targetId);
                    doc.put("riderId", user.getUid());
                    doc.put("riderName", profile.name);
                    doc.put("riderPhone", profile.phone);
                    if (!ev.orderId.isEmpty()) doc.put("orderId", ev.orderId);
                    doc.put("reason", ev.reason);
                    if (!ev.note.isEmpty()) doc.put("message", ev.note);
                    if (ev.lat != null && ev.lng != null) {
                        doc.put("lat", ev.lat);
                        doc.put("lng", ev.lng);
                    }
                    doc.put("status", "open");
                    doc.put("createdAt", ev.clientTimestampIso.isEmpty() ? TimeUtils.nowIsoUtc() : ev.clientTimestampIso);
                    doc.put("updatedAt", TimeUtils.nowIsoUtc());
                    database.collection(FirebaseContract.COL_RIDER_SOS).document(ev.targetId).set(doc)
                            .addOnSuccessListener(unused -> syncQueue.removeByEventId(ev.eventId))
                            .addOnFailureListener(e -> {});
                }
            }
        } catch (Throwable ignored) {
        }
    }

    public void markNotificationRead(@NonNull String notifId) {
        try {
            Map<String, Object> patch = new HashMap<>();
            patch.put("read", true);
            patch.put("updatedAt", TimeUtils.nowIsoUtc());
            db().collection(FirebaseContract.COL_NOTIFICATIONS).document(notifId).update(patch)
                    .addOnFailureListener(e -> {});
        } catch (Throwable ignored) {
        }
    }

    public void signOut(@NonNull Context context) {
        try {
            FirebaseUser u = currentUser();
            if (u != null) {
                String now = TimeUtils.nowIsoUtc();
                Map<String, Object> offlinePatch = new HashMap<>();
                offlinePatch.put("isOnline", false);
                offlinePatch.put("lastSeenAt", now);
                offlinePatch.put("updatedAt", now);
                db().collection(FirebaseContract.COL_RIDERS).document(u.getUid()).update(offlinePatch)
                        .addOnFailureListener(e -> {});
            }
        } catch (Throwable ignored) {
        }
        try {
            syncQueue.clear();
            sessionStore.clearAllOnSignOut();
        } catch (Throwable ignored) {
        }
        try {
            auth().signOut();
        } catch (Throwable ignored) {
        }
    }

    @NonNull
    private static String mapNotificationType(@NonNull String targetStatus) {
        switch (targetStatus) {
            case FirebaseContract.STATUS_ACCEPTED: return "rider_accepted";
            case FirebaseContract.STATUS_DECLINED: return "rider_declined";
            case FirebaseContract.STATUS_ARRIVED_RESTAURANT: return "rider_arrived_restaurant";
            case FirebaseContract.STATUS_PICKED_UP: return "rider_picked_up";
            case FirebaseContract.STATUS_ARRIVED_CUSTOMER: return "rider_arrived_customer";
            case FirebaseContract.STATUS_DELIVERED: return "rider_delivered";
            case FirebaseContract.STATUS_FAILED: return "rider_delivery_issue";
            default: return "";
        }
    }

    @NonNull
    private static String buildEventNote(
            @NonNull String status,
            @Nullable String reason,
            @Nullable Double cash,
            @Nullable String mismatch
    ) {
        StringBuilder sb = new StringBuilder("Status: ").append(status);
        if (reason != null && !reason.trim().isEmpty()) {
            sb.append(" | Reason: ").append(reason.trim());
        }
        if (cash != null) {
            sb.append(" | Cash collected: Rs. ").append(Math.round(cash));
        }
        if (mismatch != null && !mismatch.trim().isEmpty()) {
            sb.append(" | Cash note: ").append(mismatch.trim());
        }
        return sb.toString();
    }

    @NonNull
    private static String safeStr(@Nullable String s) {
        return s != null ? s : "";
    }

    @NonNull
    private static String clampStr(@Nullable String s, int maxLen) {
        if (s == null) return "";
        return s.length() <= maxLen ? s : s.substring(0, maxLen);
    }

    @NonNull
    private static String readableError(@Nullable Exception e) {
        if (e == null) return "Unknown error";
        String msg = e.getMessage();
        return msg != null && !msg.isEmpty() ? msg : e.getClass().getSimpleName();
    }

    @NonNull
    private static String readableThrowable(@Nullable Throwable t) {
        if (t == null) return "Unknown error";
        String msg = t.getMessage();
        return msg != null && !msg.trim().isEmpty() ? msg : t.getClass().getSimpleName();
    }
}
