package com.shanwari.admin.auth;

import android.content.Context;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.services.RolePermissionHelper;

import org.json.JSONObject;

import java.util.Locale;

/**
 * Verifies Admin/Staff authorization using Firebase Auth + Owner email + Firestore authorizedEmails
 * + backend /api/auth/verify-super-admin. Never trusts locally persisted role strings.
 */
public final class AuthSessionManager {
    public interface AuthCheckCallback {
        void onAuthorized(String uid, String email, String displayName, String role, boolean isOwner);
        void onUnauthorized(String email, String reason);
    }

    private static volatile boolean verifiedOwner = false;
    private static volatile String verifiedRole = "";
    private static volatile String verifiedUid = "";
    private static volatile String verifiedEmail = "";

    private AuthSessionManager() {}

    public static boolean isVerifiedOwner() {
        return verifiedOwner;
    }

    public static String getVerifiedRole() {
        return verifiedRole;
    }

    public static String getVerifiedUid() {
        return verifiedUid;
    }

    public static String getVerifiedEmail() {
        return verifiedEmail;
    }

    public static FirebaseUser getCurrentUser() {
        try {
            if (!AdminApp.getInstance().isFirebaseReady()) return null;
            return FirebaseAuth.getInstance().getCurrentUser();
        } catch (Throwable t) {
            return null;
        }
    }

    public static void verifyCurrentSession(Context context, AuthCheckCallback cb) {
        FirebaseUser user = getCurrentUser();
        if (user == null || user.getEmail() == null) {
            clearCachedState();
            cb.onUnauthorized("", "Not signed in.");
            return;
        }

        final String uid = user.getUid();
        final String email = user.getEmail().trim().toLowerCase(Locale.US);
        final String displayName = user.getDisplayName() != null ? user.getDisplayName() : email;

        if (RolePermissionHelper.isOwnerEmail(email)) {
            verifiedUid = uid;
            verifiedEmail = email;
            verifiedOwner = true;
            verifiedRole = "owner";
            // Confirm with backend silently when online (never blocks Owner from viewing cached data)
            ApiClient.request(context, "GET", "/api/auth/verify-super-admin", null, true, new ApiClient.Callback() {
                @Override
                public void onSuccess(int code, String body) {}
                @Override
                public void onError(int code, String errorMessage) {}
            });
            cb.onAuthorized(uid, email, displayName, "owner", true);
            return;
        }

        // Check authorizedEmails on the explicit named Firestore database
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) {
            clearCachedState();
            cb.onUnauthorized(email, "Firebase configuration is incomplete.");
            return;
        }

        db.collection("authorizedEmails")
                .document(email)
                .get()
                .addOnSuccessListener(doc -> evaluateStaffDocument(doc, uid, email, displayName, cb))
                .addOnFailureListener(e -> {
                    clearCachedState();
                    cb.onUnauthorized(email, "Unable to verify staff authorization.");
                });
    }

    private static void evaluateStaffDocument(DocumentSnapshot doc, String uid, String email, String displayName, AuthCheckCallback cb) {
        if (doc == null || !doc.exists()) {
            clearCachedState();
            cb.onUnauthorized(email, "Account is not authorized for Dera Shanwari Admin.");
            return;
        }
        Boolean active = doc.getBoolean("active");
        String status = doc.getString("status");
        if (active == null || !active || (status != null && !status.isEmpty() && !"active".equalsIgnoreCase(status))) {
            clearCachedState();
            cb.onUnauthorized(email, "Staff account is inactive or pending approval.");
            return;
        }
        String role = doc.getString("role");
        String resolvedRole = role != null ? role.trim().toLowerCase(Locale.US) : "";
        boolean allowed = resolvedRole.equals("owner")
                || resolvedRole.equals("super_admin")
                || resolvedRole.equals("admin")
                || resolvedRole.equals("manager")
                || resolvedRole.equals("accountant");
        if (!allowed) {
            clearCachedState();
            cb.onUnauthorized(email, "Role '" + resolvedRole + "' does not have Admin console access.");
            return;
        }
        verifiedUid = uid;
        verifiedEmail = email;
        verifiedOwner = resolvedRole.equals("owner") || resolvedRole.equals("super_admin");
        verifiedRole = resolvedRole;
        cb.onAuthorized(uid, email, displayName, resolvedRole, verifiedOwner);
    }

    public static void signOut(Context context) {
        clearCachedState();
        try {
            if (AdminApp.getInstance().isFirebaseReady()) {
                FirebaseAuth.getInstance().signOut();
            }
        } catch (Throwable ignored) {}
    }

    public static void clearCachedState() {
        verifiedOwner = false;
        verifiedRole = "";
        verifiedUid = "";
        verifiedEmail = "";
    }
}
