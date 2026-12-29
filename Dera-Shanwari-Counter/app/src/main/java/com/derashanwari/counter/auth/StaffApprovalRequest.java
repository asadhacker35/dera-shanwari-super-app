package com.derashanwari.counter.auth;

import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;

import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;

/**
 * Zahid lazmi shart 29 Dec 2026: naya Counter sign-in pending mein Admin
 * ke paas jayega. Admin approve kare to access, warna pending page hi
 * rahega. Reject ho to access band, khud se nayi darkhwast nahi banegi.
 * Ye helper sirf pending record aur Admin notification record banata hai,
 * access kabhi nahi deta. Background thread se chalao.
 */
public final class StaffApprovalRequest {

    public static final String PORTAL = "counter";
    public static final String REQUESTED_ROLE = "counter";
    public static final String PENDING_TITLE_EN = "Waiting for Admin Approval";
    public static final String PENDING_TITLE_UR = "ایڈمن کی منظوری باقی ہے";
    public static final String PENDING_BODY_EN =
            "Your Counter sign-in request has been sent to Admin. You cannot open this app, "
                    + "see orders, or see total sale until Admin approves you.";
    public static final String PENDING_BODY_UR =
            "آپ کی کاؤنٹر سائن اِن درخواست ایڈمن کو بھیج دی گئی ہے۔ جب تک منظوری نہیں ملتی، "
                    + "آپ یہ ایپ نہیں کھول سکتے، آرڈر یا کل فروخت نہیں دیکھ سکتے۔";
    public static final String REJECTED_BODY_EN =
            "Access Not Approved. Admin has not approved this account, so app access is closed.";
    public static final String REJECTED_BODY_UR =
            "رسائی منظور نہیں ہوئی۔ ایڈمن نے اس اکاؤنٹ کی منظوری نہیں دی، اس لیے ایپ تک رسائی بند ہے۔";

    private StaffApprovalRequest() {}

    public static String pendingMessage() {
        return PENDING_TITLE_EN + ". " + PENDING_BODY_EN + "\n"
                + PENDING_TITLE_UR + "۔ " + PENDING_BODY_UR;
    }

    public static String rejectedMessage() {
        return REJECTED_BODY_EN + "\n" + REJECTED_BODY_UR;
    }

    private static String nowIso() {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date());
    }

    /**
     * @return "pending", "active", "rejected" ya "error"
     */
    public static String ensurePendingBlocking(FirebaseFirestore db, FirebaseUser user) {
        if (db == null || user == null || user.getEmail() == null) return "error";
        String email = user.getEmail().trim().toLowerCase(Locale.US);
        if (email.isEmpty() || !user.isEmailVerified()) return "error";
        try {
            DocumentSnapshot existing = Tasks.await(
                    db.collection("authorizedEmails").document(email).get(),
                    12, TimeUnit.SECONDS);
            if (existing != null && existing.exists()) {
                String status = existing.getString("status");
                Boolean active = existing.getBoolean("active");
                if ("pending".equalsIgnoreCase(status)) {
                    notifyAdminBlocking(db, user, email);
                    return "pending";
                }
                if (Boolean.TRUE.equals(active)
                        && (status == null || status.isEmpty() || "active".equalsIgnoreCase(status))) {
                    return "active";
                }
                return "rejected";
            }

            String now = nowIso();
            String name = user.getDisplayName() != null && !user.getDisplayName().trim().isEmpty()
                    ? user.getDisplayName().trim() : email.split("@")[0];
            Map<String, Object> permissions = new HashMap<>();
            for (String key : Arrays.asList(
                    "readOrders", "acceptOrders", "updateOrderStatus", "updateOrderInfo",
                    "kitchenAccess", "printReceipts", "managePos", "manageTables",
                    "releaseTables", "forceFreeTable", "applyDiscount", "manageOffers",
                    "manageMenu", "assignRiders", "confirmCod", "viewReports")) {
                permissions.put(key, false);
            }
            Map<String, Object> record = new HashMap<>();
            record.put("id", email);
            record.put("email", email);
            record.put("name", name.length() > 120 ? name.substring(0, 120) : name);
            record.put("role", REQUESTED_ROLE);
            record.put("roles", Arrays.asList(REQUESTED_ROLE));
            record.put("canManageOffers", false);
            record.put("canReleaseTables", false);
            record.put("permissions", permissions);
            record.put("status", "pending");
            record.put("active", false);
            record.put("uid", user.getUid());
            if (user.getPhotoUrl() != null) {
                record.put("photoUrl", user.getPhotoUrl().toString());
            }
            record.put("notes", "Requested Counter access by sign-in");
            record.put("requestedPortal", PORTAL);
            record.put("approvalRequestedAt", now);
            record.put("createdBy", "self-sign-in");
            record.put("createdAt", now);
            record.put("updatedAt", now);
            record.put("lastLoginAt", now);
            record.put("lastActivityAt", now);
            Tasks.await(db.collection("authorizedEmails").document(email).set(record),
                    12, TimeUnit.SECONDS);
            notifyAdminBlocking(db, user, email);
            return "pending";
        } catch (Exception e) {
            return "error";
        }
    }

    private static void notifyAdminBlocking(FirebaseFirestore db, FirebaseUser user, String email) {
        String safeUid = user.getUid().replaceAll("[^a-zA-Z0-9_-]", "");
        String notifId = "staff_approval_" + safeUid + "_" + PORTAL;
        String now = nowIso();
        String name = user.getDisplayName() != null && !user.getDisplayName().trim().isEmpty()
                ? user.getDisplayName().trim() : email;
        Map<String, Object> notif = new HashMap<>();
        notif.put("id", notifId);
        notif.put("type", "staff_approval_request");
        notif.put("title", "New Counter sign-in waiting for approval");
        notif.put("message", name + " (" + email + ") signed in to the Counter app "
                + "and is waiting in Staff Access. Approve or reject there. "
                + "نیا کاؤنٹر سائن اِن منظوری کے لیے ایڈمن کے پاس ہے۔");
        notif.put("channel", "in_app");
        notif.put("targetAudience", "admin");
        notif.put("targetRole", "admin");
        notif.put("staffUid", user.getUid());
        notif.put("staffEmail", email);
        notif.put("requestedPortal", PORTAL);
        notif.put("status", "pending_manual");
        notif.put("read", false);
        notif.put("createdAt", now);
        notif.put("updatedAt", now);
        try {
            Tasks.await(db.collection("notifications").document(notifId).set(notif),
                    8, TimeUnit.SECONDS);
        } catch (Exception ignored) {
            // Deterministic id hai, dobara sign-in par update rules se rukega,
            // dohra notification nahi banega.
        }
    }
}
