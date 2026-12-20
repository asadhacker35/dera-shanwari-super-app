package com.derashanwari.admin.repository;

import androidx.annotation.NonNull;

import com.derashanwari.admin.firebase.Constants;
import com.derashanwari.admin.firebase.FirestoreProvider;
import com.derashanwari.admin.models.DeviceAuthModel;
import com.derashanwari.admin.models.OrderModel;
import com.derashanwari.admin.models.RiderModel;
import com.derashanwari.admin.models.SosAlertModel;
import com.derashanwari.admin.models.StaffAccessModel;
import com.derashanwari.admin.models.TableModel;
import com.google.android.gms.tasks.Task;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.ListenerRegistration;
import com.google.firebase.firestore.Query;
import com.google.firebase.firestore.SetOptions;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class AdminRepository {

    public interface DataCallback<T> {
        void onData(List<T> items);
        void onError(Exception e);
    }

    private final FirebaseFirestore db;

    public AdminRepository() {
        this.db = FirestoreProvider.getDb();
    }

    public ListenerRegistration listenOrders(@NonNull DataCallback<OrderModel> callback) {
        return db.collection(Constants.COL_ORDERS)
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(150)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) {
                        callback.onError(err);
                        return;
                    }
                    List<OrderModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(OrderModel.fromSnapshot(d));
                        }
                    }
                    callback.onData(list);
                });
    }

    public ListenerRegistration listenTables(@NonNull DataCallback<TableModel> callback) {
        return db.collection(Constants.COL_TABLES)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) {
                        callback.onError(err);
                        return;
                    }
                    List<TableModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(TableModel.fromSnapshot(d));
                        }
                    }
                    callback.onData(list);
                });
    }

    public ListenerRegistration listenRiders(@NonNull DataCallback<RiderModel> callback) {
        return db.collection(Constants.COL_RIDERS)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) {
                        callback.onError(err);
                        return;
                    }
                    List<RiderModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(RiderModel.fromSnapshot(d));
                        }
                    }
                    callback.onData(list);
                });
    }

    public ListenerRegistration listenSosAlerts(@NonNull DataCallback<SosAlertModel> callback) {
        return db.collection(Constants.COL_RIDER_SOS)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) {
                        callback.onError(err);
                        return;
                    }
                    List<SosAlertModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            SosAlertModel s = SosAlertModel.fromSnapshot(d);
                            if (!"resolved".equalsIgnoreCase(s.status)) {
                                list.add(s);
                            }
                        }
                    }
                    callback.onData(list);
                });
    }

    public ListenerRegistration listenAuthorizedStaff(@NonNull DataCallback<StaffAccessModel> callback) {
        return db.collection(Constants.COL_AUTHORIZED_EMAILS)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) {
                        callback.onError(err);
                        return;
                    }
                    List<StaffAccessModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(StaffAccessModel.fromSnapshot(d));
                        }
                    }
                    callback.onData(list);
                });
    }

    public ListenerRegistration listenDevices(@NonNull DataCallback<DeviceAuthModel> callback) {
        return db.collection(Constants.COL_DEVICE_SYNC_STATE)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) {
                        callback.onError(err);
                        return;
                    }
                    List<DeviceAuthModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(DeviceAuthModel.fromSnapshot(d));
                        }
                    }
                    callback.onData(list);
                });
    }

    public Task<Void> authorizeStaffEmail(String rawEmail, String label, String role, boolean releaseTables, boolean manageOffers) {
        String email = rawEmail.trim().toLowerCase(Locale.US);
        String nowIso = isoNow();
        Map<String, Object> perms = new HashMap<>();
        perms.put("readOrders", true);
        perms.put("acceptOrders", !"waiter".equals(role) && !"rider".equals(role));
        perms.put("updateOrderStatus", true);
        perms.put("releaseTables", releaseTables || "counter".equals(role) || "manager".equals(role));
        perms.put("manageOffers", manageOffers || "manager".equals(role));

        Map<String, Object> payload = new HashMap<>();
        payload.put("email", email);
        payload.put("label", label != null ? label.trim() : "");
        payload.put("role", role);
        payload.put("status", "active");
        payload.put("active", true);
        payload.put("canReleaseTables", releaseTables);
        payload.put("canManageOffers", manageOffers);
        payload.put("permissions", perms);
        payload.put("updatedAt", nowIso);
        payload.put("updatedBy", currentAdminEmail());

        return db.collection(Constants.COL_AUTHORIZED_EMAILS)
                .document(email)
                .set(payload, SetOptions.merge());
    }

    public Task<Void> updateStaffStatus(String email, String newStatus, boolean active) {
        Map<String, Object> updates = new HashMap<>();
        updates.put("status", newStatus);
        updates.put("active", active);
        updates.put("updatedAt", isoNow());
        updates.put("updatedBy", currentAdminEmail());
        return db.collection(Constants.COL_AUTHORIZED_EMAILS)
                .document(email.trim().toLowerCase(Locale.US))
                .update(updates);
    }

    public Task<Void> updateDeviceAuthorization(String deviceId, boolean authorized) {
        Map<String, Object> updates = new HashMap<>();
        updates.put("authorized", authorized);
        updates.put("status", authorized ? "approved" : "revoked");
        updates.put("approvedBy", currentAdminEmail());
        updates.put("updatedAt", isoNow());
        return db.collection(Constants.COL_DEVICE_SYNC_STATE)
                .document(deviceId)
                .set(updates, SetOptions.merge());
    }

    public Task<Void> updateOrderStatus(String orderId, String newStatus) {
        Map<String, Object> updates = new HashMap<>();
        updates.put("status", newStatus);
        updates.put("updatedAt", isoNow());
        updates.put("updatedBy", currentAdminEmail());
        if ("completed".equals(newStatus)) {
            updates.put("completedAt", isoNow());
            updates.put("completedBy", currentAdminEmail());
            updates.put("operationalState", "COMPLETED");
        } else if ("cancelled".equals(newStatus)) {
            updates.put("operationalState", "CANCELLED");
        }
        return db.collection(Constants.COL_ORDERS).document(orderId).update(updates);
    }

    public Task<Void> verifyOnlinePayment(String orderId, double totalPkr) {
        Map<String, Object> updates = new HashMap<>();
        updates.put("paymentVerificationStatus", "verified");
        updates.put("paymentStatus", "paid");
        updates.put("paymentState", "ONLINE_PAID_VERIFIED");
        updates.put("paidPkr", totalPkr);
        updates.put("remainingBalancePkr", 0);
        updates.put("paymentVerifiedBy", currentAdminEmail());
        updates.put("paymentVerifiedAt", isoNow());
        updates.put("updatedAt", isoNow());
        return db.collection(Constants.COL_ORDERS).document(orderId).update(updates);
    }

    public Task<Void> resolveBumpedOrder(String orderId, String note) {
        Map<String, Object> updates = new HashMap<>();
        updates.put("bumpedIncomplete", false);
        updates.put("bumpResolvedAt", isoNow());
        updates.put("bumpResolvedBy", currentAdminEmail());
        updates.put("bumpResolutionNote", note);
        updates.put("updatedAt", isoNow());
        return db.collection(Constants.COL_ORDERS).document(orderId).update(updates);
    }

    public Task<Void> resolveSosAlert(String sosId) {
        Map<String, Object> updates = new HashMap<>();
        updates.put("status", "resolved");
        updates.put("resolvedBy", currentAdminEmail());
        updates.put("resolvedAt", FieldValue.serverTimestamp());
        return db.collection(Constants.COL_RIDER_SOS).document(sosId).update(updates);
    }

    private String currentAdminEmail() {
        if (FirebaseAuth.getInstance().getCurrentUser() != null &&
                FirebaseAuth.getInstance().getCurrentUser().getEmail() != null) {
            return FirebaseAuth.getInstance().getCurrentUser().getEmail();
        }
        return Constants.MASTER_SUPER_ADMIN_EMAIL;
    }

    private String isoNow() {
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date());
    }
}
