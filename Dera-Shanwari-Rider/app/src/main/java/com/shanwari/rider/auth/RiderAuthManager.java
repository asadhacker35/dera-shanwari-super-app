package com.shanwari.rider.auth;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.QuerySnapshot;
import com.google.firebase.firestore.SetOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import com.shanwari.rider.RiderApp;
import com.shanwari.rider.data.local.RiderDatabase;
import com.shanwari.rider.data.local.RiderProfileEntity;
import com.shanwari.rider.data.local.SyncHistoryEntity;
import com.shanwari.rider.location.RiderLocationService;
import com.shanwari.rider.network.ApiClient;
import com.shanwari.rider.network.NetworkMonitor;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.LocationNavigationUtils;
import com.shanwari.rider.utils.RiderApprovalResolver;
import com.shanwari.rider.utils.RiderPrefs;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * Handles Rider authentication (Google Sign-In via Firebase Auth + Counter-approved Phone Mode),
 * authorization resolution against Firestore `authorizedEmails` and `riders/{uid}`, offline cached
 * startup without re-login, and live session revocation handling.
 */
public final class RiderAuthManager {
    public enum SessionState {
        SIGNED_OUT,
        APPROVED,
        NEEDS_REGISTRATION,
        PENDING_APPROVAL,
        SUSPENDED
    }

    public static class AuthResolution {
        public final SessionState state;
        public final RiderProfileEntity profile;
        public final String message;
        public final boolean fromOfflineCache;

        public AuthResolution(SessionState state, RiderProfileEntity profile, String message, boolean fromOfflineCache) {
            this.state = state;
            this.profile = profile;
            this.message = message;
            this.fromOfflineCache = fromOfflineCache;
        }
    }

    public interface Callback<T> {
        void onComplete(T result);
    }

    private static volatile RiderAuthManager instance;
    private final Context appContext;
    private final RiderDatabase db;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private RiderAuthManager(Context context) {
        this.appContext = context.getApplicationContext();
        this.db = RiderDatabase.getInstance(this.appContext);
    }

    public static RiderAuthManager getInstance(Context context) {
        if (instance == null) {
            synchronized (RiderAuthManager.class) {
                if (instance == null) {
                    instance = new RiderAuthManager(context);
                }
            }
        }
        return instance;
    }

    public void resolveCurrentSessionAsync(Callback<AuthResolution> cb) {
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            AuthResolution res = resolveCurrentSessionBlocking();
            postToMain(() -> cb.onComplete(res));
        });
    }

    /**
     * Resolves active Rider session. Supports full offline launch using cached Room profile
     * when the Rider was previously approved and remains signed in.
     */
    public AuthResolution resolveCurrentSessionBlocking() {
        FirebaseUser fbUser = FirebaseAuth.getInstance().getCurrentUser();
        RiderPrefs prefs = RiderPrefs.getInstance(appContext);
        boolean online = NetworkMonitor.getInstance(appContext).isOnlineNow();

        // 1. Firebase Google-authenticated Rider
        if (fbUser != null) {
            RiderProfileEntity cached = db.riderProfileDao().getByIdSync(fbUser.getUid());
            if (cached == null && fbUser.getEmail() != null && !fbUser.getEmail().trim().isEmpty()) {
                cached = db.riderProfileDao().getLatestSync();
                if (cached != null && !fbUser.getEmail().trim().equalsIgnoreCase(cached.email)) {
                    cached = null;
                }
            }
            if (cached != null && "approved".equalsIgnoreCase(cached.status)) {
                if (online) {
                    final RiderProfileEntity cachedSnapshot = cached;
                    RiderDatabase.IO_EXECUTOR.execute(() -> verifyFirebaseRiderOnlineBlocking(fbUser, cachedSnapshot));
                }
                return new AuthResolution(SessionState.APPROVED, cached,
                        online ? "Verified cached session active" : "Offline cached session active", true);
            }
            if (!online) {
                if (cached != null && "suspended".equalsIgnoreCase(cached.status)) {
                    return new AuthResolution(SessionState.SUSPENDED, cached, "Account suspended", true);
                }
                return new AuthResolution(SessionState.PENDING_APPROVAL, cached,
                        "Connect to the internet once to verify Rider approval.", true);
            }
            return verifyFirebaseRiderOnlineBlocking(fbUser, cached);
        }

        // 2. Counter-approved Phone-Mode Rider
        if (prefs.hasPhoneSession()) {
            String phoneRiderId = prefs.getPhoneRiderId();
            RiderProfileEntity cached = db.riderProfileDao().getByIdSync(phoneRiderId);
            if (cached != null && "approved".equalsIgnoreCase(cached.status)) {
                if (online) {
                    final RiderProfileEntity cachedSnapshot = cached;
                    RiderDatabase.IO_EXECUTOR.execute(() -> verifyPhoneSessionOnlineBlocking(cachedSnapshot));
                }
                return new AuthResolution(SessionState.APPROVED, cached,
                        online ? "Cached phone session active" : "Offline phone session active", true);
            }
            if (!online) {
                return new AuthResolution(SessionState.PENDING_APPROVAL, cached, "Waiting for network to verify phone session", true);
            }
            return verifyPhoneSessionOnlineBlocking(cached);
        }

        return new AuthResolution(SessionState.SIGNED_OUT, null, prefs.getAuthRevokedReason(), false);
    }

    private AuthResolution verifyFirebaseRiderOnlineBlocking(FirebaseUser user, RiderProfileEntity cached) {
        FirebaseFirestore fs = RiderApp.getFirestore();
        if (fs == null) {
            if (cached != null && "approved".equalsIgnoreCase(cached.status)) {
                return new AuthResolution(SessionState.APPROVED, cached, "Using cached Rider profile", true);
            }
            return new AuthResolution(SessionState.PENDING_APPROVAL, cached, "Firestore service unavailable", false);
        }

        String uid = user.getUid();
        String email = user.getEmail() != null ? user.getEmail().trim().toLowerCase(Locale.US) : "";
        String nowIso = FormatUtils.nowIsoUtc();

        boolean authDocActive = false;
        String authDocStatus = "";
        String authDocRole = "";
        List<String> authDocRoles = new ArrayList<>();

        try {
            if (!email.isEmpty()) {
                DocumentSnapshot authSnap = Tasks.await(
                        fs.collection("authorizedEmails").document(email).get(), 10, TimeUnit.SECONDS);
                if (authSnap != null && authSnap.exists()) {
                    Boolean activeVal = authSnap.getBoolean("active");
                    authDocActive = activeVal == null || activeVal;
                    authDocStatus = safeStr(authSnap.getString("status"));
                    authDocRole = safeStr(authSnap.getString("role"));
                    Object rolesObj = authSnap.get("roles");
                    if (rolesObj instanceof List<?>) {
                        for (Object item : (List<?>) rolesObj) {
                            if (item != null) authDocRoles.add(String.valueOf(item));
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Firestore read failure -> rely on rider doc or cached profile
        }

        DocumentSnapshot riderDoc = null;
        try {
            riderDoc = Tasks.await(fs.collection("riders").document(uid).get(), 10, TimeUnit.SECONDS);
            if ((riderDoc == null || !riderDoc.exists()) && !email.isEmpty()) {
                QuerySnapshot byEmail = Tasks.await(
                        fs.collection("riders").whereEqualTo("email", email).limit(1).get(),
                        10, TimeUnit.SECONDS
                );
                if (byEmail != null && !byEmail.isEmpty()) {
                    riderDoc = byEmail.getDocuments().get(0);
                }
            }
        } catch (Exception e) {
            if (cached != null && "approved".equalsIgnoreCase(cached.status)) {
                return new AuthResolution(SessionState.APPROVED, cached, "Offline fallback profile", true);
            }
        }

        String docStatus = (riderDoc != null && riderDoc.exists()) ? safeStr(riderDoc.getString("status")) : "";
        RiderApprovalResolver.Result resolved = RiderApprovalResolver.resolve(
                true, email, docStatus, authDocActive, authDocStatus, authDocRole, authDocRoles
        );

        RiderProfileEntity profile = cached != null ? cached : new RiderProfileEntity();
        profile.riderId = (riderDoc != null && riderDoc.exists()) ? riderDoc.getId() : uid;
        profile.uid = uid;
        profile.email = email;
        profile.authMethod = "google";
        profile.isOwner = RiderApprovalResolver.isOwnerEmail(email);
        profile.isGmailPreAuthorized = resolved.isGmailPreAuthorizedRider;
        profile.lastServerVerifiedMs = System.currentTimeMillis();
        profile.updatedAt = nowIso;

        if (riderDoc != null && riderDoc.exists()) {
            profile.name = FormatUtils.safeText(riderDoc.getString("name"),
                    FormatUtils.safeText(user.getDisplayName(), email));
            profile.phone = safeStr(riderDoc.getString("phone"));
            profile.vehicleType = FormatUtils.safeText(riderDoc.getString("vehicleType"), "Bike");
            profile.plateNumber = safeStr(riderDoc.getString("plateNumber"));
            Boolean onlineFlag = riderDoc.getBoolean("isOnline");
            if (onlineFlag != null) profile.isOnline = onlineFlag;
            Long totalDel = riderDoc.getLong("totalDeliveries");
            if (totalDel != null) profile.totalDeliveries = totalDel.intValue();
        } else {
            profile.name = FormatUtils.safeText(user.getDisplayName(), email.isEmpty() ? "Dera Rider" : email.split("@")[0]);
            if (profile.vehicleType == null || profile.vehicleType.isEmpty()) profile.vehicleType = "Bike";
        }

        if (resolved.isEffectiveApproved) {
            profile.status = "approved";
            // Auto-bootstrap riders/{uid} when pre-authorized or Owner (matches RiderApp.tsx)
            if (riderDoc == null || !riderDoc.exists() || !"approved".equalsIgnoreCase(docStatus)) {
                try {
                    Map<String, Object> bootstrap = new HashMap<>();
                    bootstrap.put("id", uid);
                    bootstrap.put("uid", uid);
                    bootstrap.put("email", email);
                    bootstrap.put("name", profile.name);
                    bootstrap.put("phone", profile.phone);
                    bootstrap.put("vehicleType", profile.vehicleType);
                    bootstrap.put("plateNumber", profile.plateNumber);
                    bootstrap.put("status", "approved");
                    bootstrap.put("isOnline", profile.isOnline);
                    bootstrap.put("updatedAt", nowIso);
                    if (riderDoc == null || !riderDoc.exists()) {
                        bootstrap.put("createdAt", nowIso);
                        bootstrap.put("totalDeliveries", 0);
                    }
                    Tasks.await(fs.collection("riders").document(uid).set(bootstrap, SetOptions.merge()),
                            10, TimeUnit.SECONDS);
                    profile.riderId = uid;
                } catch (Exception ignored) {
                }
            }
            // Rider assign bug fix: Admin ke banaye doc mein uid khali ho to pehli
            // sign in par uid aur email usi doc mein jod do, warna assignment
            // riderId (doc id) aur Gmail uid alag reh kar order ghayab hota hai.
            if (riderDoc != null && riderDoc.exists() && !riderDoc.getId().equals(uid)) {
                try {
                    Map<String, Object> identity = new HashMap<>();
                    identity.put("uid", uid);
                    identity.put("email", email);
                    identity.put("updatedAt", nowIso);
                    Tasks.await(fs.collection("riders").document(riderDoc.getId())
                            .set(identity, SetOptions.merge()), 10, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                }
            }
            db.riderProfileDao().upsert(profile);
            RiderPrefs.getInstance(appContext).setAuthRevokedReason("");
            registerCurrentFcmTokenAsync(profile.riderId, profile.name);
            return new AuthResolution(SessionState.APPROVED, profile, "Approved", false);
        }

        if (resolved.isSuspended) {
            profile.status = "suspended";
            db.riderProfileDao().upsert(profile);
            RiderLocationService.stop(appContext);
            return new AuthResolution(SessionState.SUSPENDED, profile,
                    "Your Rider account has been suspended by Admin.", false);
        }

        if (riderDoc == null || !riderDoc.exists()) {
            profile.status = "pending";
            return new AuthResolution(SessionState.NEEDS_REGISTRATION, profile,
                    "Complete Rider registration to request Admin approval.", false);
        }

        profile.status = "pending";
        db.riderProfileDao().upsert(profile);
        StaffApprovalRequest.ensurePendingBlocking(fs, user);
        requestAdminPush();
        return new AuthResolution(SessionState.PENDING_APPROVAL, profile,
                StaffApprovalRequest.pendingMessage(), false);
    }

    private AuthResolution verifyPhoneSessionOnlineBlocking(RiderProfileEntity cached) {
        ApiClient.ApiResponse resp = ApiClient.getInstance(appContext).getJson("/api/rider/phone/status", true, true);
        if (resp.isAuthRejected()) {
            handleRevokedSessionBlocking("Phone Rider session expired or revoked by Counter/Admin.");
            return new AuthResolution(SessionState.SIGNED_OUT, null,
                    "Phone Rider session expired or revoked.", false);
        }
        if (!resp.ok || resp.json == null) {
            if (cached != null && "approved".equalsIgnoreCase(cached.status)) {
                return new AuthResolution(SessionState.APPROVED, cached, "Offline cached phone session", true);
            }
            return new AuthResolution(SessionState.PENDING_APPROVAL, cached, "Unable to reach server", false);
        }

        JSONObject riderObj = resp.json.optJSONObject("rider");
        String status = riderObj != null ? riderObj.optString("status", "pending") : resp.json.optString("status", "pending");

        RiderPrefs prefs = RiderPrefs.getInstance(appContext);
        RiderProfileEntity profile = cached != null ? cached : new RiderProfileEntity();
        profile.riderId = riderObj != null
                ? FormatUtils.safeText(riderObj.optString("id", ""), prefs.getPhoneRiderId())
                : prefs.getPhoneRiderId();
        profile.uid = profile.riderId;
        profile.name = riderObj != null
                ? FormatUtils.safeText(riderObj.optString("name", ""), prefs.getPhoneRiderName())
                : prefs.getPhoneRiderName();
        profile.phone = riderObj != null
                ? FormatUtils.safeText(riderObj.optString("phone", ""), prefs.getPhoneRiderNumber())
                : prefs.getPhoneRiderNumber();
        profile.vehicleType = riderObj != null ? FormatUtils.safeText(riderObj.optString("vehicleType", ""), "Bike") : "Bike";
        profile.plateNumber = riderObj != null ? riderObj.optString("plateNumber", "") : "";
        profile.isOnline = riderObj != null && riderObj.optBoolean("isOnline", profile.isOnline);
        profile.authMethod = "phone";
        profile.status = status;
        profile.lastServerVerifiedMs = System.currentTimeMillis();
        profile.updatedAt = FormatUtils.nowIsoUtc();
        db.riderProfileDao().upsert(profile);

        if ("approved".equalsIgnoreCase(status)) {
            registerCurrentFcmTokenAsync(profile.riderId, profile.name);
            return new AuthResolution(SessionState.APPROVED, profile, "Approved", false);
        }
        if ("suspended".equalsIgnoreCase(status) || "rejected".equalsIgnoreCase(status)) {
            RiderLocationService.stop(appContext);
            return new AuthResolution(SessionState.SUSPENDED, profile,
                    "Rider phone access was suspended or rejected.", false);
        }
        return new AuthResolution(SessionState.PENDING_APPROVAL, profile,
                "Waiting for Counter or Admin to approve your phone login.", false);
    }

    private void requestAdminPush() {
        try {
            JSONObject body = new JSONObject();
            body.put("portal", "rider");
            ApiClient.getInstance(appContext).postJson(
                    "/api/notifications/staff-approval-request", body, true, true);
        } catch (Exception ignored) {
        }
    }

    public void signInWithGoogleIdToken(String idToken, Callback<AuthResolution> cb) {
        if (idToken == null || idToken.trim().isEmpty()) {
            postToMain(() -> cb.onComplete(new AuthResolution(SessionState.SIGNED_OUT, null, "Invalid Google token", false)));
            return;
        }
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            try {
                AuthCredential cred = GoogleAuthProvider.getCredential(idToken, null);
                Tasks.await(FirebaseAuth.getInstance().signInWithCredential(cred), 15, TimeUnit.SECONDS);
                RiderPrefs.getInstance(appContext).clearPhoneSession();
                AuthResolution res = resolveCurrentSessionBlocking();
                postToMain(() -> cb.onComplete(res));
            } catch (Exception e) {
                postToMain(() -> cb.onComplete(new AuthResolution(SessionState.SIGNED_OUT, null,
                        "Google Sign-In failed: " + safeStr(e.getMessage()), false)));
            }
        });
    }

    public void submitRiderRegistration(String name, String phone, String vehicleType, String plateNumber,
                                        Callback<AuthResolution> cb) {
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
            FirebaseFirestore fs = RiderApp.getFirestore();
            if (user == null || fs == null) {
                postToMain(() -> cb.onComplete(new AuthResolution(SessionState.SIGNED_OUT, null, "Please sign in first", false)));
                return;
            }
            String uid = user.getUid();
            String email = user.getEmail() != null ? user.getEmail().trim().toLowerCase(Locale.US) : "";
            String nowIso = FormatUtils.nowIsoUtc();
            String cleanPhone = LocationNavigationUtils.normalizePkPhone(phone);

            try {
                Map<String, Object> doc = new HashMap<>();
                doc.put("id", uid);
                doc.put("uid", uid);
                doc.put("email", email);
                doc.put("name", name.trim());
                doc.put("phone", cleanPhone.isEmpty() ? phone.trim() : cleanPhone);
                doc.put("vehicleType", FormatUtils.safeText(vehicleType, "Bike"));
                doc.put("plateNumber", safeStr(plateNumber).toUpperCase(Locale.US));
                doc.put("status", "pending");
                doc.put("isOnline", false);
                doc.put("totalDeliveries", 0);
                doc.put("createdAt", nowIso);
                doc.put("updatedAt", nowIso);

                Tasks.await(fs.collection("riders").document(uid).set(doc, SetOptions.merge()), 12, TimeUnit.SECONDS);

                // Naya profile pending mein Admin ke paas: unified pending
                // record, deterministic notification, Admin push request.
                StaffApprovalRequest.ensurePendingBlocking(fs, user);
                requestAdminPush();
                AuthResolution res = resolveCurrentSessionBlocking();
                postToMain(() -> cb.onComplete(res));
            } catch (Exception e) {
                postToMain(() -> cb.onComplete(new AuthResolution(SessionState.NEEDS_REGISTRATION, null,
                        "Registration failed: " + safeStr(e.getMessage()), false)));
            }
        });
    }

    public void requestPhoneLogin(String name, String phone, String vehicleType, String plateNumber,
                                  Callback<AuthResolution> cb) {
        requestPhoneLogin(name, phone, "", vehicleType, plateNumber, cb);
    }

    public void requestPhoneLogin(String name, String phone, String email, String vehicleType, String plateNumber,
                                  Callback<AuthResolution> cb) {
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            try {
                String cleanEmail = email != null ? email.trim().toLowerCase(Locale.US) : "";
                JSONObject payload = new JSONObject();
                payload.put("name", name.trim());
                payload.put("phone", LocationNavigationUtils.normalizePkPhone(phone));
                if (!cleanEmail.isEmpty()) {
                    payload.put("email", cleanEmail);
                }
                payload.put("vehicleType", FormatUtils.safeText(vehicleType, "Bike"));
                payload.put("plateNumber", safeStr(plateNumber).toUpperCase(Locale.US));
                payload.put("deviceId", RiderPrefs.getInstance(appContext).getOrCreateDeviceId());

                ApiClient.ApiResponse resp = ApiClient.getInstance(appContext)
                        .postJson("/api/rider/phone/request", payload, false, false);
                if (!resp.ok || resp.json == null) {
                    postToMain(() -> cb.onComplete(new AuthResolution(SessionState.SIGNED_OUT, null,
                            "Phone request failed: " + resp.error, false)));
                    return;
                }

                String token = resp.json.optString("token", "");
                JSONObject riderObj = resp.json.optJSONObject("rider");
                String riderId = riderObj != null ? riderObj.optString("id", "") : resp.json.optString("riderId", "");
                if (token.isEmpty() || riderId.isEmpty()) {
                    postToMain(() -> cb.onComplete(new AuthResolution(SessionState.SIGNED_OUT, null,
                            "Server did not return a valid phone session.", false)));
                    return;
                }

                RiderPrefs.getInstance(appContext).savePhoneSession(token, riderId, name.trim(), phone.trim());
                RiderProfileEntity seed = null;
                if (!cleanEmail.isEmpty()) {
                    seed = new RiderProfileEntity();
                    seed.riderId = riderId;
                    seed.uid = riderId;
                    seed.email = cleanEmail;
                    seed.name = name.trim();
                    seed.phone = LocationNavigationUtils.normalizePkPhone(phone);
                    seed.authMethod = "phone";
                }
                AuthResolution res = verifyPhoneSessionOnlineBlocking(seed);
                postToMain(() -> cb.onComplete(res));
            } catch (Exception e) {
                postToMain(() -> cb.onComplete(new AuthResolution(SessionState.SIGNED_OUT, null,
                        "Phone login error: " + safeStr(e.getMessage()), false)));
            }
        });
    }

    public void handleRevokedSessionBlocking(String reason) {
        RiderLocationService.stop(appContext);
        RiderProfileEntity latest = db.riderProfileDao().getLatestSync();
        if (latest != null) {
            SyncHistoryEntity entry = new SyncHistoryEntity();
            entry.operationId = UUID.randomUUID().toString();
            entry.riderId = latest.riderId;
            entry.summary = "Session revoked";
            entry.outcome = "AUTH_REVOKED";
            entry.details = reason;
            entry.timestampMs = System.currentTimeMillis();
            db.syncHistoryDao().insert(entry);
        }
        RiderPrefs.getInstance(appContext).clearPhoneSession();
        RiderPrefs.getInstance(appContext).setAuthRevokedReason(reason);
        try {
            FirebaseAuth.getInstance().signOut();
        } catch (Exception ignored) {
        }
    }

    public void signOutAsync(Runnable onDone) {
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            RiderLocationService.stop(appContext);
            unregisterPushTokenBlocking();
            RiderPrefs.getInstance(appContext).clearPhoneSession();
            RiderPrefs.getInstance(appContext).setAuthRevokedReason("");
            try {
                FirebaseAuth.getInstance().signOut();
            } catch (Exception ignored) {
            }
            db.riderProfileDao().clearAllSync();
            db.deliveryAssignmentDao().clearAllSync();
            if (onDone != null) postToMain(onDone);
        });
    }

    public void registerCurrentFcmTokenAsync(String riderId, String riderName) {
        try {
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
                if (token == null || token.trim().isEmpty()) return;
                RiderPrefs.getInstance(appContext).setFcmToken(token);
                RiderDatabase.IO_EXECUTOR.execute(() -> pushTokenRegistrationBlocking(token, riderId, riderName));
            });
        } catch (Exception ignored) {
        }
    }

    public void pushTokenRegistrationBlocking(String fcmToken, String riderId, String riderName) {
        if (fcmToken == null || fcmToken.trim().isEmpty()) return;
        try {
            JSONObject body = new JSONObject();
            body.put("fcmToken", fcmToken.trim());
            body.put("portal", "rider");
            body.put("role", "rider");
            body.put("platform", "android_native");
            body.put("permissionState", "granted");
            body.put("enabled", true);
            body.put("deviceId", RiderPrefs.getInstance(appContext).getOrCreateDeviceId());
            body.put("riderId", safeStr(riderId));
            body.put("riderName", safeStr(riderName));
            ApiClient.getInstance(appContext).postJson("/api/push/register", body, true, true);
        } catch (Exception ignored) {
        }
    }

    private void unregisterPushTokenBlocking() {
        String token = RiderPrefs.getInstance(appContext).getFcmToken();
        if (token == null || token.isEmpty()) return;
        try {
            JSONObject body = new JSONObject();
            body.put("fcmToken", token);
            body.put("deviceId", RiderPrefs.getInstance(appContext).getOrCreateDeviceId());
            body.put("portal", "rider");
            ApiClient.getInstance(appContext).postJson("/api/push/unregister", body, true, true);
        } catch (Exception ignored) {
        }
    }

    public String getActiveRiderIdSync() {
        RiderProfileEntity latest = db.riderProfileDao().getLatestSync();
        if (latest != null && !latest.riderId.isEmpty()) return latest.riderId;
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user != null) return user.getUid();
        return RiderPrefs.getInstance(appContext).getPhoneRiderId();
    }

    private void postToMain(Runnable r) {
        mainHandler.post(r);
    }

    private static String safeStr(String s) {
        return s == null ? "" : s.trim();
    }
}
