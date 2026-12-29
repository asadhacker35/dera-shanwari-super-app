package com.derashanwari.counter.auth;

import android.content.Context;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.data.local.CounterDao;
import com.derashanwari.counter.data.local.CounterDatabase;
import com.derashanwari.counter.data.local.CounterSessionEntity;
import com.derashanwari.counter.network.ApiClient;
import com.derashanwari.counter.utils.CounterPermissions;

import org.json.JSONObject;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Offline-first Counter Staff Authentication Manager:
 * - If a valid cached Counter session exists in Room and FirebaseAuth has a signed-in user,
 *   the Counter app opens IMMEDIATELY offline without waiting for network verification.
 * - Whenever internet is available, re-verifies against Firestore authorizedEmails/{emailLower}
 *   so revoked/disabled staff accounts are blocked promptly.
 */
public class CounterAuthManager {

    public interface AuthCallback {
        void onSuccess(CounterSessionEntity session, boolean verifiedOnline);
        void onDenied(String reason);
        // Pending page hi rahega jab tak Admin approve na kare.
        default void onPendingApproval(String reason) {
            onDenied(reason);
        }
    }

    private final FirebaseAuth firebaseAuth;
    private final FirebaseFirestore firestore;
    private final CounterDao dao;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    public CounterAuthManager(Context context) {
        this.firebaseAuth = FirebaseAuth.getInstance();
        this.firestore = CounterApp.getInstance().getFirestore();
        this.dao = CounterDatabase.getInstance(context).counterDao();
    }

    /**
     * Checks cached Room session instantly (offline-safe).
     */
    public void checkOfflineSessionAsync(AuthCallback callback) {
        executor.execute(() -> {
            FirebaseUser currentUser = firebaseAuth.getCurrentUser();
            CounterSessionEntity cached = dao.getSessionSync();
            if (currentUser != null && cached != null
                    && cached.uid != null && cached.uid.equals(currentUser.getUid())
                    && CounterPermissions.hasCounterPortalAccess(
                            cached.email, cached.active, cached.primaryRole, cached.rolesCsv)) {
                callback.onSuccess(cached, false);
            } else {
                callback.onDenied("Please sign in with an authorized Dera Shanwari Counter account.");
            }
        });
    }

    /**
     * Signs in via Google ID Token and validates Counter staff role in Firestore.
     */
    public void signInWithGoogleIdToken(String idToken, AuthCallback callback) {
        AuthCredential credential = GoogleAuthProvider.getCredential(idToken, null);
        firebaseAuth.signInWithCredential(credential)
                .addOnSuccessListener(authResult -> {
                    FirebaseUser user = authResult.getUser();
                    if (user == null || user.getEmail() == null) {
                        callback.onDenied("Google account did not return a valid email address.");
                        return;
                    }
                    verifyCounterRoleOnline(user, callback);
                })
                .addOnFailureListener(e -> callback.onDenied(
                        "Google sign-in failed: " + (e.getMessage() != null ? e.getMessage() : "Unknown error")));
    }

    /**
     * Re-verifies currently signed-in user against Firestore authorizedEmails/{emailLower}.
     * If offline, preserves valid cached session; if online and revoked, clears local session.
     */
    public void verifyCounterRoleOnline(FirebaseUser user, AuthCallback callback) {
        if (user == null || user.getEmail() == null) {
            callback.onDenied("No active user session.");
            return;
        }
        String emailLower = user.getEmail().trim().toLowerCase(Locale.US);

        if (CounterPermissions.isPrimaryOwner(emailLower)) {
            CounterSessionEntity ownerSession = buildOwnerSession(user, emailLower);
            executor.execute(() -> {
                dao.upsertSession(ownerSession);
                callback.onSuccess(ownerSession, true);
            });
            return;
        }

        firestore.collection("authorizedEmails").document(emailLower).get()
                .addOnSuccessListener(doc -> executor.execute(() -> handleStaffDoc(user, emailLower, doc, callback)))
                .addOnFailureListener(e -> executor.execute(() -> {
                    // Offline or transient Firestore error: allow valid cached Counter session to continue working!
                    CounterSessionEntity cached = dao.getSessionSync();
                    if (cached != null && emailLower.equalsIgnoreCase(cached.email)
                            && CounterPermissions.hasCounterPortalAccess(
                                    cached.email, cached.active, cached.primaryRole, cached.rolesCsv)) {
                        callback.onSuccess(cached, false);
                    } else {
                        callback.onDenied("Could not verify Counter staff access online: " + e.getMessage());
                    }
                }));
    }

    @SuppressWarnings("unchecked")
    private void handleStaffDoc(FirebaseUser user, String emailLower, DocumentSnapshot doc, AuthCallback callback) {
        if (doc == null || !doc.exists()) {
            // Naya profile pending mein Admin ke paas jayega.
            String state = StaffApprovalRequest.ensurePendingBlocking(firestore, user);
            dao.clearSession();
            if ("pending".equals(state)) {
                requestAdminPush();
                callback.onPendingApproval(StaffApprovalRequest.pendingMessage());
            } else if ("rejected".equals(state)) {
                clearLocalAndSignOut();
                callback.onDenied(StaffApprovalRequest.rejectedMessage());
            } else {
                callback.onDenied("Could not send approval request. Check internet and sign in again.\n"
                        + "منظوری کی درخواست نہیں جا سکی۔ انٹرنیٹ چیک کر کے دوبارہ سائن اِن کریں۔");
            }
            return;
        }

        boolean active = !Boolean.FALSE.equals(doc.getBoolean("active"));
        String status = doc.getString("status");
        if ("pending".equalsIgnoreCase(status)) {
            dao.clearSession();
            StaffApprovalRequest.ensurePendingBlocking(firestore, user);
            requestAdminPush();
            callback.onPendingApproval(StaffApprovalRequest.pendingMessage());
            return;
        }
        if (status != null && ("revoked".equalsIgnoreCase(status) || "suspended".equalsIgnoreCase(status) || "inactive".equalsIgnoreCase(status))) {
            clearLocalAndSignOut();
            callback.onDenied(StaffApprovalRequest.rejectedMessage());
            return;
        }

        String primaryRole = doc.getString("role");
        if (primaryRole == null || primaryRole.trim().isEmpty()) {
            primaryRole = "counter";
        }

        StringBuilder rolesCsv = new StringBuilder(primaryRole.trim().toLowerCase(Locale.US));
        Object rolesObj = doc.get("roles");
        if (rolesObj instanceof List<?>) {
            for (Object item : (List<?>) rolesObj) {
                if (item != null) {
                    String r = item.toString().trim().toLowerCase(Locale.US);
                    if (!r.isEmpty() && !rolesCsv.toString().contains(r)) {
                        rolesCsv.append(",").append(r);
                    }
                }
            }
        }

        if (!CounterPermissions.hasCounterPortalAccess(emailLower, active, primaryRole, rolesCsv.toString())) {
            clearLocalAndSignOut();
            callback.onDenied("Your role (" + primaryRole + ") does not have Counter Portal permission or has been deactivated.");
            return;
        }

        boolean explicitReleaseTables = Boolean.TRUE.equals(doc.getBoolean("canReleaseTables"));
        boolean explicitForceFree = Boolean.TRUE.equals(doc.getBoolean("canForceFreeTable"));
        boolean explicitDiscount = Boolean.TRUE.equals(doc.getBoolean("canApplyDiscount"));
        boolean explicitAssign = true;
        boolean explicitCod = true;

        Object permObj = doc.get("permissions");
        if (permObj instanceof Map<?, ?>) {
            Map<String, Object> permMap = (Map<String, Object>) permObj;
            if (permMap.containsKey("releaseTables")) {
                explicitReleaseTables = Boolean.TRUE.equals(permMap.get("releaseTables"));
            }
            if (permMap.containsKey("forceFreeTable")) {
                explicitForceFree = Boolean.TRUE.equals(permMap.get("forceFreeTable"));
            }
            if (permMap.containsKey("applyDiscount")) {
                explicitDiscount = Boolean.TRUE.equals(permMap.get("applyDiscount"));
            }
            if (permMap.containsKey("assignRiders")) {
                explicitAssign = Boolean.TRUE.equals(permMap.get("assignRiders"));
            }
            if (permMap.containsKey("confirmCod")) {
                explicitCod = Boolean.TRUE.equals(permMap.get("confirmCod"));
            }
        }

        CounterSessionEntity session = new CounterSessionEntity();
        session.id = "current_session";
        session.uid = user.getUid();
        session.email = emailLower;
        session.displayName = doc.getString("name") != null ? doc.getString("name")
                : (user.getDisplayName() != null ? user.getDisplayName() : emailLower);
        session.primaryRole = primaryRole.trim().toLowerCase(Locale.US);
        session.rolesCsv = rolesCsv.toString();
        session.active = active;
        session.canReleaseTables = CounterPermissions.canReleaseTable(emailLower, active, session.primaryRole, session.rolesCsv, explicitReleaseTables);
        session.canForceFreeTable = CounterPermissions.canForceFreeTable(emailLower, active, session.primaryRole, session.rolesCsv, explicitForceFree);
        session.canApplyDiscount = CounterPermissions.canApplyDiscount(emailLower, active, session.primaryRole, session.rolesCsv, explicitDiscount);
        session.canAssignRiders = CounterPermissions.canAssignRiders(emailLower, active, session.primaryRole, session.rolesCsv, explicitAssign);
        session.canConfirmCod = explicitCod;
        session.canPrintReceipts = CounterPermissions.canPrintReceipts(emailLower, active, session.primaryRole, session.rolesCsv);
        session.lastVerifiedAtMs = System.currentTimeMillis();
        session.updatedAtMs = System.currentTimeMillis();

        dao.upsertSession(session);
        callback.onSuccess(session, true);
    }

    private void requestAdminPush() {
        try {
            JSONObject body = new JSONObject();
            body.put("portal", "counter");
            new ApiClient().executeRequest("POST", "/api/notifications/staff-approval-request", body);
        } catch (Exception ignored) {
            // Notification record Staff Access mein maujood hai.
        }
    }

    private CounterSessionEntity buildOwnerSession(FirebaseUser user, String emailLower) {
        CounterSessionEntity s = new CounterSessionEntity();
        s.id = "current_session";
        s.uid = user.getUid();
        s.email = emailLower;
        s.displayName = user.getDisplayName() != null ? user.getDisplayName() : "Dera Shanwari Owner";
        s.primaryRole = "owner";
        s.rolesCsv = "owner,admin,counter,cashier";
        s.active = true;
        s.canReleaseTables = true;
        s.canForceFreeTable = true;
        s.canApplyDiscount = true;
        s.canAssignRiders = true;
        s.canConfirmCod = true;
        s.canPrintReceipts = true;
        s.lastVerifiedAtMs = System.currentTimeMillis();
        s.updatedAtMs = System.currentTimeMillis();
        return s;
    }

    public void signOutAsync(Runnable onDone) {
        executor.execute(() -> {
            clearLocalAndSignOut();
            if (onDone != null) onDone.run();
        });
    }

    private void clearLocalAndSignOut() {
        dao.clearSession();
        firebaseAuth.signOut();
    }
}
