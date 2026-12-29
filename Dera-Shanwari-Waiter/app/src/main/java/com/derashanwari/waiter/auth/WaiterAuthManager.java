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
        boolean canPrintBills = false;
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
                    Boolean activeField = staffDoc.getBoolean("active");
                    active = activeField == null || activeField;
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
                    Boolean billPerm = staffDoc.getBoolean("canPrintBills");
                    canPrintBills = Boolean.TRUE.equals(billPerm)
                            || "owner".equals(primaryRole)
                            || "admin".equals(primaryRole)
                            || "manager".equals(primaryRole);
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
                    String status = waiterDoc.getString("status");
                    if ("approved".equalsIgnoreCase(status)) {
                        approvedInWaiters = true;
                        active = true;
                        if (primaryRole.isEmpty()) primaryRole = "waiter";
                        String wn = waiterDoc.getString("name");
                        if (wn != null && !wn.trim().isEmpty()) displayName = wn.trim();
                        String wp = waiterDoc.getString("phone");
                        if (wp != null && !wp.trim().isEmpty()) phone = wp.trim();
                    } else if ("revoked".equalsIgnoreCase(status) || "disabled".equalsIgnoreCase(status)) {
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

        boolean allowed = WaiterPermissions.hasWaiterPortalAccess(
                email, active, primaryRole, rolesCsv.toString(), approvedInWaiters
        );

        if (!allowed) {
            dao.clearSession();
            firebaseAuth.signOut();
            postError(callback, "Access denied. This account (" + email + ") is not authorized for the Dera Shanwari Waiter App.");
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
        session.canPrintBills = canPrintBills || WaiterPermissions.isPrimaryOwner(email);
        session.canRemoveSyncedItems = canRemoveSynced || WaiterPermissions.isPrimaryOwner(email);
        session.lastVerifiedAtMs = now;
        session.updatedAtMs = now;
        dao.upsertSession(session);
        postSuccess(callback, session);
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
