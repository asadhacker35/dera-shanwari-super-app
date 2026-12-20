package com.derashanwari.rider.repository;

import androidx.annotation.NonNull;

import com.derashanwari.rider.firebase.Constants;
import com.derashanwari.rider.firebase.FirestoreProvider;
import com.derashanwari.rider.models.RiderAssignmentModel;
import com.google.android.gms.tasks.Task;
import com.google.firebase.firestore.DocumentSnapshot;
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

public class RiderRepository {

    public interface DataCallback<T> {
        void onData(List<T> items);
        void onError(Exception e);
    }

    private final FirebaseFirestore db;

    public RiderRepository() {
        this.db = FirestoreProvider.getDb();
    }

    public ListenerRegistration listenDeliveryOrders(@NonNull DataCallback<RiderAssignmentModel> cb) {
        return db.collection(Constants.COL_ORDERS)
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(120)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) { cb.onError(err); return; }
                    List<RiderAssignmentModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            String type = d.getString("orderType");
                            if ("delivery".equalsIgnoreCase(type)) {
                                list.add(RiderAssignmentModel.fromOrderSnapshot(d));
                            }
                        }
                    }
                    cb.onData(list);
                });
    }

    public Task<Void> updateAvailability(String deviceId, String availability) {
        Map<String, Object> m = new HashMap<>();
        m.put("availability", availability);
        m.put("updatedAt", isoNow());
        return db.collection(Constants.COL_RIDERS).document(deviceId).set(m, SetOptions.merge());
    }

    public Task<Void> publishExplicitLocation(String deviceId, double lat, double lng, boolean liveMode) {
        Map<String, Object> m = new HashMap<>();
        m.put("lastLat", lat);
        m.put("lastLng", lng);
        m.put("liveLocationEnabled", liveMode);
        m.put("lastLocationAt", isoNow());
        return db.collection(Constants.COL_RIDERS).document(deviceId).set(m, SetOptions.merge());
    }

    public Task<Void> triggerSosAlert(String deviceId, String message, Double lat, Double lng) {
        String sosId = "sos_" + System.currentTimeMillis();
        Map<String, Object> m = new HashMap<>();
        m.put("id", sosId);
        m.put("riderId", deviceId);
        m.put("riderName", "Rider " + deviceId);
        m.put("message", message);
        m.put("status", "open");
        if (lat != null) m.put("lat", lat);
        if (lng != null) m.put("lng", lng);
        m.put("createdAt", isoNow());
        return db.collection(Constants.COL_RIDER_SOS).document(sosId).set(m);
    }

    public Task<Void> markPickedUp(String orderId) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("status", "dispatched");
        u.put("operationalState", "OUT_FOR_DELIVERY");
        u.put("dispatchedAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> markDelivered(String orderId) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("status", "delivered");
        u.put("operationalState", "DELIVERED_PENDING_HANDOVER");
        u.put("deliveredAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> confirmCodCollected(String orderId, double amountPkr) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("codCollectionStatus", "collected_by_rider");
        u.put("codCollectedByRiderPkr", amountPkr);
        u.put("paymentState", "COD_COLLECTED_BY_RIDER");
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> submitCodHandover(String orderId, double amountPkr) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("codCollectionStatus", "submitted_to_counter");
        u.put("codHandedOverPkr", amountPkr);
        u.put("paymentState", "COD_HANDED_TO_COUNTER");
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    private String isoNow() {
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date());
    }
}
