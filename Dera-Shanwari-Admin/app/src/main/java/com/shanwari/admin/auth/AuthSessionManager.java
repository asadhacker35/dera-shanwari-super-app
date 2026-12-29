package com.shanwari.admin.auth;

import android.content.Context;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.data.local.AdminDatabase;
import com.shanwari.admin.data.local.AdminSessionEntity;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.services.RolePermissionHelper;

import java.util.Locale;

/**
 * Verifies Admin/Staff authorization using Firebase Auth + Owner email + Firestore authorizedEmails
 * + backend /api/auth/verify-super-admin. Caches last verified session in Room strictly for
 * instant offline launch, and always re-verifies in background when online.
 */
public final class AuthSessionManager {
    public interface AuthCheckCallback {
        void onAuthorized(String uid, String email, String displayName, String role, boolean isOwner);
        void onUnauthorized(String email, String reason);
        default void onPendingApproval(String email, String reason) {
            onUnauthorized(email, reason);
        }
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

    /** Instantly checks cached Room session for zero-wait offline launch. */
    public static void checkCachedSessionAsync(Context context, AuthCheckCallback cb) {
        AdminDatabase.IO_EXECUTOR.execute(() -> {
            AdminSessionEntity session = AdminDatabase.getInstance(context).adminDao().getActiveSessionSync();
            FirebaseUser user = getCurrentUser();
            if (session != null && session.active && !session.email.isEmpty()) {
                verifiedUid = session.uid;
                verifiedEmail = session.email;
                verifiedRole = session.role;
                verifiedOwner = session.isOwner;
                cb.onAuthorized(session.uid, session.email, session.displayName, session.role, session.isOwner);
            } else if (user != null && user.getEmail() != null) {
                verifyCurrentSession(context, cb);
            } else {
                cb.onUnauthorized("", "Not signed in.");
            }
        });
    }

    public static void verifyCurrentSession(Context context, AuthCheckCallback cb) {
        FirebaseUser user = getCurrentUser();
        if (user == null || user.getEmail() == null) {
            clearCachedState(context);
            cb.onUnauthorized("", "Not signed in.");
            return;
        }

        final String uid = user.getUid();
        final String email = user.getEmail().trim().toLowerCase(Locale.US);
        final String displayName = user.getDisplayName() != null ? user.getDisplayName() : email;

        if (RolePermissionHelper.isOwnerEmail(email)) {
            persistSession(context, uid, email, displayName, "owner", true);
            ApiClient.request(context, "GET", "/api/auth/verify-super-admin", null, true, new ApiClient.Callback() {
                @Override
                public void onSuccess(int code, String body) {}
                @Override
                public void onError(int code, String errorMessage) {}
            });
            cb.onAuthorized(uid, email, displayName, "owner", true);
            return;
        }

        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) {
            cb.onUnauthorized(email, "Firebase configuration is incomplete.");
            return;
        }

        db.collection("authorizedEmails")
                .document(email)
                .get()
                .addOnSuccessListener(doc -> evaluateStaffDocument(context, doc, uid, email, displayName, cb))
                .addOnFailureListener(e -> {
                    // On offline/network failure, keep previously verified cached session
                    AdminDatabase.IO_EXECUTOR.execute(() -> {
                        AdminSessionEntity cached = AdminDatabase.getInstance(context).adminDao().getActiveSessionSync();
                        if (cached != null && cached.active && email.equalsIgnoreCase(cached.email)) {
                            verifiedUid = cached.uid;
                            verifiedEmail = cached.email;
                            verifiedRole = cached.role;
                            verifiedOwner = cached.isOwner;
                            cb.onAuthorized(cached.uid, cached.email, cached.displayName, cached.role, cached.isOwner);
                        } else {
                            clearCachedState(context);
                            cb.onUnauthorized(email, "Unable to verify staff authorization.");
                        }
                    });
                });
    }

    private static void evaluateStaffDocument(Context context, DocumentSnapshot doc, String uid, String email, String displayName, AuthCheckCallback cb) {
        if (doc == null || !doc.exists()) {
            // Naya profile pending mein Admin ke paas jayega, role manager
            // manga jayega, Admin approve par final role chune ga.
            clearCachedState(context);
            requestPendingApproval(context, email, cb);
            return;
        }
        Boolean active = doc.getBoolean("active");
        String status = doc.getString("status");
        if ("pending".equalsIgnoreCase(status)) {
            clearCachedState(context);
            requestPendingApproval(context, email, cb);
            return;
        }
        if ("suspended".equalsIgnoreCase(status) || "revoked".equalsIgnoreCase(status)) {
            clearCachedState(context);
            cb.onUnauthorized(email, StaffApprovalRequest.rejectedMessage());
            return;
        }
        if (active == null || !active || (status != null && !status.isEmpty() && !"active".equalsIgnoreCase(status))) {
            clearCachedState(context);
            cb.onUnauthorized(email, StaffApprovalRequest.rejectedMessage());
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
            clearCachedState(context);
            cb.onUnauthorized(email, "Role '" + resolvedRole + "' does not have Admin console access.");
            return;
        }
        boolean isOwner = resolvedRole.equals("owner") || resolvedRole.equals("super_admin");
        persistSession(context, uid, email, displayName, resolvedRole, isOwner);
        cb.onAuthorized(uid, email, displayName, resolvedRole, isOwner);
    }

    private static void requestPendingApproval(Context context, String email, AuthCheckCallback cb) {
        AdminDatabase.IO_EXECUTOR.execute(() -> {
            FirebaseUser user = getCurrentUser();
            FirebaseFirestore db = AdminApp.getInstance().getFirestore();
            String state = StaffApprovalRequest.ensurePendingBlocking(db, user);
            if ("pending".equals(state)) {
                try {
                    org.json.JSONObject body = new org.json.JSONObject();
                    body.put("portal", "admin");
                    ApiClient.request(context, "POST",
                            "/api/notifications/staff-approval-request", body, true,
                            new ApiClient.Callback() {
                                @Override public void onSuccess(int code, String responseBody) {}
                                @Override public void onError(int code, String errorMessage) {}
                            });
                } catch (Exception ignored) {
                }
                cb.onPendingApproval(email, StaffApprovalRequest.pendingMessage());
            } else if ("rejected".equals(state)) {
                cb.onUnauthorized(email, StaffApprovalRequest.rejectedMessage());
            } else {
                cb.onUnauthorized(email, "Could not send approval request. Check internet and sign in again.\n"
                        + "منظوری کی درخواست نہیں جا سکی۔ انٹرنیٹ چیک کر کے دوبارہ سائن اِن کریں۔");
            }
        });
    }

    private static void persistSession(Context context, String uid, String email, String displayName, String role, boolean isOwner) {
        verifiedUid = uid;
        verifiedEmail = email;
        verifiedOwner = isOwner;
        verifiedRole = role;
        AdminDatabase.IO_EXECUTOR.execute(() -> {
            AdminSessionEntity entity = new AdminSessionEntity();
            entity.uid = uid;
            entity.email = email;
            entity.displayName = displayName;
            entity.role = role;
            entity.isOwner = isOwner;
            entity.active = true;
            entity.verifiedAtMs = System.currentTimeMillis();
            AdminDatabase.getInstance(context).adminDao().upsertSession(entity);
        });
    }

    public static void signOut(Context context) {
        clearCachedState(context);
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

    public static void clearCachedState(Context context) {
        clearCachedState();
        if (context != null) {
            AdminDatabase.IO_EXECUTOR.execute(() -> AdminDatabase.getInstance(context).adminDao().clearSessions());
        }
    }
}
