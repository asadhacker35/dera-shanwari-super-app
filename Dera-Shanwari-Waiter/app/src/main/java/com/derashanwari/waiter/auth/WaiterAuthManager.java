package com.derashanwari.waiter.auth;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.WaiterDao;
import com.derashanwari.waiter.data.local.WaiterDatabase;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.utils.WaiterPermissions;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;

import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Waiter Staff Authentication & Offline-First Session Manager.
 * - Verifies Waiter access against BOTH `authorizedEmails/{emailLower}` AND `waiters/{uid}` (`status == 'approved'`).
 * - Persists verified session in Room so the app launches instantaneously when offline or restarted.
 * - Re-verifies quietly when online and blocks revoked/disabled accounts.
 * - NEVER grants table-freeing / table-closing permissions to Waiter sessions.
 */
public class WaiterAuthManager {

    public interface AuthCallback {
        void onSuccess(WaiterSessionEntity session);
        void onError(String message);
        default void onPendingApproval(String message) {
            onError(message);
        }
    }

    private final WaiterDao dao;
    private final FirebaseAuth firebaseAuth;
    private final FirebaseFirestore firestore;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public WaiterAuthManager(Context context) {
        this.dao = WaiterDatabase.getInstance(context).waiterDao();
        this.firebaseAuth = FirebaseAuth.getInstance();
        this.firestore = WaiterApp.getInstance() != null && WaiterApp.getInstance().getFirestore() != null
                ? WaiterApp.getInstance().getFirestore()
                : FirebaseFirestore.getInstance(com.derashanwari.waiter.BuildConfig.FIRESTORE_DATABASE_ID);
    }

    public void checkCachedSessionForInstantLaunch(AuthCallback callback) {
        executor.execute(() -> {
            WaiterSessionEntity cached = dao.getSessionSync();
            FirebaseUser fbUser = firebaseAuth.getCurrentUser();
            if (cached != null && cached.active && fbUser != null) {
                mainHandler.post(() -> callback.onSuccess(cached));
            } else if (cached != null && cached.active && !WaiterApp.getInstance().getNetworkMonitor().checkOnlineNow()) {
                // Allow previously authorized Waiter to continue offline without login interruption
                mainHandler.post(() -> callback.onSuccess(cached));
            } else {
                mainHandler.post(() -> callback.onError("Please sign in with an authorized Waiter Google account."));
            }
        });
    }

    public void signInWithGoogleIdToken(String idToken, AuthCallback callback) {
        if (idToken == null || idToken.trim().isEmpty()) {
            callback.onError("Google Sign-In did not return an ID token. Check SHA-1 configuration in Firebase Console.");
            return;
        }
        executor.execute(() -> {
            try {
                AuthCredential cred = GoogleAuthProvider.getCredential(idToken, null);
                Tasks.await(firebaseAuth.signInWithCredential(cred), 20, TimeUnit.SECONDS);
                FirebaseUser user = firebaseAuth.getCurrentUser();
                if (user == null || user.getEmail() == null) {
                    postError(callback, "Firebase sign-in failed to return an email address.");
                    return;
                }
                verifyWaiterAuthorizationBlocking(user, callback);
            } catch (Exception e) {
                postError(callback, "Google Sign-In failed: " + e.getMessage());
            }
        });
    }

    public void revalidateOnlineQuietly(AuthCallback onRevokedOrUpdated) {
        executor.execute(() -> {
            FirebaseUser user = firebaseAuth.getCurrentUser();
            if (user == null || user.getEmail() == null) return;
            if (!WaiterApp.getInstance().getNetworkMonitor().checkOnlineNow()) return;
            verifyWaiterAuthorizationBlocking(user, onRevokedOrUpdated);
        });
    }

    private void verifyWaiterAuthorizationBlocking(FirebaseUser user, AuthCallback callback) {
        String email = user.getEmail() == null ? "" : user.getEmail().trim().toLowerCase(Locale.US);
        String uid = user.getUid();
        String fallbackName = user.getDisplayName() != null && !user.getDisplayName().trim().isEmpty()
                ? user.getDisplayName().trim()
                : email.split("@")[0];

        boolean active = false;
        String primaryRole = "";
        StringBuilder rolesCsv = new StringBuilder();
        boolean approvedInWaiters = false;
        String staffStatus = null;
        String waiterStatus = null;
        boolean staffDocExists = false;
        boolean waiterDocExists = false;
        boolean canRemoveSynced = false;
        String displayName = fallbackName;
        String phone = "";

        try {
            if (firestore != null) {
                DocumentSnapshot staffDoc = Tasks.await(
                        firestore.collection("authorizedEmails").document(email).get(),
                        12, TimeUnit.SECONDS
                );
                if (staffDoc != null && staffDoc.exists()) {
                    staffDocExists = true;
                    staffStatus = staffDoc.getString("status");
                    Boolean activeField = staffDoc.getBoolean("active");
                    active = (activeField == null || activeField)
                            && !"pending".equalsIgnoreCase(staffStatus)
                            && !"suspended".equalsIgnoreCase(staffStatus)
                            && !"revoked".equalsIgnoreCase(staffStatus);
                    String role = staffDoc.getString("role");
                    if (role != null) primaryRole = role.trim().toLowerCase(Locale.US);
                    Object rolesObj = staffDoc.get("roles");
                    if (rolesObj instanceof List) {
                        for (Object o : (List<?>) rolesObj) {
                            if (o != null) {
                                if (rolesCsv.length() > 0) rolesCsv.append(',');
                                rolesCsv.append(String.valueOf(o).trim().toLowerCase(Locale.US));
                            }
                        }
                    }
                    String n = staffDoc.getString("displayName");
                    if (n != null && !n.trim().isEmpty()) displayName = n.trim();
                    String p = staffDoc.getString("phone");
                    if (p != null) phone = p.trim();
                    // Zahid hukum 29 Dec: canPrintBills flag Waiter app mein parha hi nahi jata,
                    // Print Bill sirf Counter/Admin ka hai, flag true ho tab bhi nahi khulega.
                    Boolean removePerm = staffDoc.getBoolean("canRemoveSyncedItems");
                    canRemoveSynced = Boolean.TRUE.equals(removePerm)
                            || "owner".equals(primaryRole)
                            || "admin".equals(primaryRole);
                }

                DocumentSnapshot waiterDoc = Tasks.await(
                        firestore.collection("waiters").document(uid).get(),
                        12, TimeUnit.SECONDS
                );
                if (waiterDoc != null && waiterDoc.exists()) {
                    waiterDocExists = true;
                    String status = waiterDoc.getString("status");
                    waiterStatus = status;
                    if ("approved".equalsIgnoreCase(status)) {
                        approvedInWaiters = true;
                        active = true;
                        if (primaryRole.isEmpty()) primaryRole = "waiter";
                        String wn = waiterDoc.getString("name");
                        if (wn != null && !wn.trim().isEmpty()) displayName = wn.trim();
                        String wp = waiterDoc.getString("phone");
                        if (wp != null && !wp.trim().isEmpty()) phone = wp.trim();
                    } else if ("revoked".equalsIgnoreCase(status) || "disabled".equalsIgnoreCase(status)
                            || "suspended".equalsIgnoreCase(status)) {
                        active = false;
                        approvedInWaiters = false;
                    }
                }
            }
        } catch (Exception e) {
            // If offline or Firestore unreachable during revalidation, keep valid cached session if matches
            WaiterSessionEntity cached = dao.getSessionSync();
            if (cached != null && cached.active && email.equalsIgnoreCase(cached.email)) {
                postSuccess(callback, cached);
                return;
            }
            if (!WaiterPermissions.isPrimaryOwner(email)) {
                postError(callback, "Unable to verify Waiter authorization: " + e.getMessage());
                return;
            }
        }

        if ("suspended".equalsIgnoreCase(staffStatus) || "revoked".equalsIgnoreCase(staffStatus)) {
            active = false;
            approvedInWaiters = false;
        }
        boolean allowed = WaiterPermissions.hasWaiterPortalAccess(
                email, active, primaryRole, rolesCsv.toString(), approvedInWaiters
        );

        if (!allowed) {
            dao.clearSession();
            boolean rejected = "suspended".equalsIgnoreCase(staffStatus)
                    || "revoked".equalsIgnoreCase(staffStatus)
                    || "revoked".equalsIgnoreCase(waiterStatus)
                    || "disabled".equalsIgnoreCase(waiterStatus)
                    || "suspended".equalsIgnoreCase(waiterStatus);
            if (rejected) {
                firebaseAuth.signOut();
                postError(callback, StaffApprovalRequest.rejectedMessage());
                return;
            }
            // Naya profile pending mein Admin ke paas, pending page hi rahega.
            if (!waiterDocExists) {
                createPendingWaiterDocBlocking(user, email, fallbackName);
            }
            String state = StaffApprovalRequest.ensurePendingBlocking(firestore, user);
            if ("rejected".equals(state)) {
                firebaseAuth.signOut();
                postError(callback, StaffApprovalRequest.rejectedMessage());
                return;
            }
            requestAdminPush();
            mainHandler.post(() -> callback.onPendingApproval(StaffApprovalRequest.pendingMessage()));
            return;
        }

        long now = System.currentTimeMillis();
        WaiterSessionEntity session = new WaiterSessionEntity();
        session.id = "current_waiter_session";
        session.uid = uid;
        session.email = email;
        session.displayName = displayName;
        session.phone = phone;
        session.primaryRole = primaryRole.isEmpty() ? (WaiterPermissions.isPrimaryOwner(email) ? "owner" : "waiter") : primaryRole;
        session.rolesCsv = rolesCsv.toString();
        session.active = true;
        session.canRemoveSyncedItems = canRemoveSynced || WaiterPermissions.isPrimaryOwner(email);
        session.lastVerifiedAtMs = now;
        session.updatedAtMs = now;
        dao.upsertSession(session);
        postSuccess(callback, session);
    }

    private void createPendingWaiterDocBlocking(FirebaseUser user, String email, String name) {
        try {
            java.util.Map<String, Object> data = new java.util.HashMap<>();
            data.put("uid", user.getUid());
            data.put("name", name);
            data.put("email", email);
            data.put("phone", "");
            data.put("status", "pending");
            data.put("isOnline", false);
            data.put("createdAt", new java.text.SimpleDateFormat(
                    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new java.util.Date()));
            Tasks.await(firestore.collection("waiters").document(user.getUid()).set(data),
                    8, TimeUnit.SECONDS);
        } catch (Exception ignored) {
        }
    }

    private void requestAdminPush() {
        try {
            org.json.JSONObject body = new org.json.JSONObject();
            body.put("portal", "waiter");
            new com.derashanwari.waiter.network.ApiClient()
                    .post("/api/notifications/staff-approval-request", body);
        } catch (Exception ignored) {
        }
    }

    public void signOut(Runnable onComplete) {
        executor.execute(() -> {
            dao.clearSession();
            firebaseAuth.signOut();
            mainHandler.post(onComplete);
        });
    }

    private void postSuccess(AuthCallback cb, WaiterSessionEntity session) {
        if (cb != null) mainHandler.post(() -> cb.onSuccess(session));
    }

    private void postError(AuthCallback cb, String msg) {
        if (cb != null) mainHandler.post(() -> cb.onError(msg));
    }
}
