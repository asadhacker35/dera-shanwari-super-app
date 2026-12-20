package com.derashanwari.counter.repository;

import androidx.annotation.NonNull;

import com.derashanwari.counter.firebase.Constants;
import com.derashanwari.counter.firebase.FirestoreProvider;
import com.derashanwari.counter.models.MenuItemModel;
import com.derashanwari.counter.models.OrderItemModel;
import com.derashanwari.counter.models.OrderModel;
import com.derashanwari.counter.models.RiderModel;
import com.derashanwari.counter.models.TableModel;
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

public class CounterRepository {

    public interface DataCallback<T> {
        void onData(List<T> items);
        void onError(Exception e);
    }

    private final FirebaseFirestore db;

    public CounterRepository() {
        this.db = FirestoreProvider.getDb();
    }

    public ListenerRegistration listenMenu(@NonNull DataCallback<MenuItemModel> cb) {
        return db.collection(Constants.COL_MENU_ITEMS)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) { cb.onError(err); return; }
                    List<MenuItemModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            MenuItemModel m = MenuItemModel.fromSnapshot(d);
                            if (m.available) list.add(m);
                        }
                    }
                    cb.onData(list);
                });
    }

    public ListenerRegistration listenTables(@NonNull DataCallback<TableModel> cb) {
        return db.collection(Constants.COL_TABLES)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) { cb.onError(err); return; }
                    List<TableModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(TableModel.fromSnapshot(d));
                        }
                    }
                    cb.onData(list);
                });
    }

    public ListenerRegistration listenOrders(@NonNull DataCallback<OrderModel> cb) {
        return db.collection(Constants.COL_ORDERS)
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(150)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) { cb.onError(err); return; }
                    List<OrderModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(OrderModel.fromSnapshot(d));
                        }
                    }
                    cb.onData(list);
                });
    }

    public ListenerRegistration listenRiders(@NonNull DataCallback<RiderModel> cb) {
        return db.collection(Constants.COL_RIDERS)
                .addSnapshotListener((snap, err) -> {
                    if (err != null) { cb.onError(err); return; }
                    List<RiderModel> list = new ArrayList<>();
                    if (snap != null) {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            list.add(RiderModel.fromSnapshot(d));
                        }
                    }
                    cb.onData(list);
                });
    }

    public Task<Void> createCounterOrder(String orderId,
                                         String orderNumber,
                                         String orderType,
                                         TableModel table,
                                         String customerName,
                                         String customerPhone,
                                         String deliveryAddress,
                                         List<OrderItemModel> items,
                                         double totalPkr,
                                         String deviceId) {
        String now = isoNow();
        List<Map<String, Object>> itemMaps = new ArrayList<>();
        for (OrderItemModel it : items) itemMaps.add(it.toMap());

        Map<String, Object> doc = new HashMap<>();
        doc.put("id", orderId);
        doc.put("orderNumber", orderNumber);
        doc.put("channel", "counter_app");
        doc.put("orderType", orderType);
        doc.put("status", "preparing");
        doc.put("operationalState", "PREPARING");
        doc.put("items", itemMaps);
        doc.put("subtotalPkr", totalPkr);
        doc.put("totalPkr", totalPkr);
        doc.put("paidPkr", 0);
        doc.put("remainingBalancePkr", totalPkr);
        doc.put("paymentMethod", "delivery".equals(orderType) ? "cod" : "cash");
        doc.put("paymentStatus", "unpaid");
        doc.put("createdDeviceId", deviceId);
        doc.put("createdByRole", "counter");
        doc.put("createdAt", now);
        doc.put("updatedAt", now);

        if ("dine_in".equals(orderType) && table != null) {
            doc.put("tableId", table.id);
            doc.put("tableLabel", table.label);
            Map<String, Object> tUpdate = new HashMap<>();
            tUpdate.put("status", "occupied");
            tUpdate.put("activeOrderId", orderId);
            tUpdate.put("updatedAt", now);
            db.collection(Constants.COL_TABLES).document(table.id).set(tUpdate, SetOptions.merge());
        } else {
            if (customerName != null && !customerName.isEmpty()) doc.put("customerName", customerName);
            if (customerPhone != null && !customerPhone.isEmpty()) doc.put("customerPhone", customerPhone);
            if (deliveryAddress != null && !deliveryAddress.isEmpty()) doc.put("deliveryAddress", deliveryAddress);
        }

        return db.collection(Constants.COL_ORDERS).document(orderId).set(doc);
    }

    public Task<Void> acceptOrderAndPrintMeta(String orderId) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("status", "preparing");
        u.put("operationalState", "PREPARING");
        u.put("acceptedAt", now);
        u.put("kitchenSentAt", now);
        u.put("kitchenPrintCount", 1);
        u.put("printCount", 1);
        u.put("lastPrintedAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> markOrderReady(String orderId) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("status", "ready");
        u.put("operationalState", "READY");
        u.put("readyAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> assignRider(OrderModel order, RiderModel rider) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("status", "dispatched");
        u.put("operationalState", "ASSIGNED_TO_RIDER");
        u.put("riderId", rider.id);
        u.put("riderName", rider.name);
        u.put("riderPhone", rider.phone);
        u.put("dispatchedAt", now);
        u.put("updatedAt", now);

        Map<String, Object> assign = new HashMap<>();
        assign.put("orderId", order.id);
        assign.put("orderNumber", order.orderNumber);
        assign.put("riderId", rider.id);
        assign.put("riderName", rider.name);
        assign.put("status", "assigned");
        assign.put("codAmountPkr", order.totalPkr);
        assign.put("customerName", order.customerName != null ? order.customerName : "Customer");
        assign.put("customerPhone", order.customerPhone != null ? order.customerPhone : "");
        assign.put("deliveryAddress", order.deliveryAddress != null ? order.deliveryAddress : "");
        assign.put("updatedAt", now);
        db.collection(Constants.COL_RIDER_ASSIGNMENTS).document("assign_" + order.id).set(assign, SetOptions.merge());

        return db.collection(Constants.COL_ORDERS).document(order.id).update(u);
    }

    public Task<Void> collectCodAndComplete(String orderId, double totalPkr) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("status", "completed");
        u.put("operationalState", "COMPLETED");
        u.put("paymentStatus", "paid");
        u.put("paymentState", "PAID_COMPLETE");
        u.put("codCollectionStatus", "received_at_counter");
        u.put("codConfirmedAmountPkr", totalPkr);
        u.put("paidPkr", totalPkr);
        u.put("remainingBalancePkr", 0);
        u.put("completedAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> settleAndFreeTable(TableModel table, OrderModel activeOrder) {
        String now = isoNow();
        if (activeOrder != null) {
            Map<String, Object> o = new HashMap<>();
            o.put("status", "completed");
            o.put("operationalState", "COMPLETED");
            o.put("paymentStatus", "paid");
            o.put("paymentState", "PAID_COMPLETE");
            o.put("paidPkr", activeOrder.totalPkr);
            o.put("remainingBalancePkr", 0);
            o.put("completedAt", now);
            o.put("updatedAt", now);
            db.collection(Constants.COL_ORDERS).document(activeOrder.id).update(o);
        }
        Map<String, Object> t = new HashMap<>();
        t.put("status", "available");
        t.put("activeOrderId", null);
        t.put("updatedAt", now);
        return db.collection(Constants.COL_TABLES).document(table.id).update(t);
    }

    public Task<Void> bumpOrderIncomplete(String orderId, String reason, String tableId) {
        String now = isoNow();
        Map<String, Object> o = new HashMap<>();
        o.put("bumpedIncomplete", true);
        o.put("incompleteReason", reason);
        o.put("operationalState", "BUMPED_INCOMPLETE");
        o.put("bumpedAt", now);
        o.put("bumpedRole", "counter");
        o.put("updatedAt", now);
        if (tableId != null && !tableId.isEmpty()) {
            Map<String, Object> t = new HashMap<>();
            t.put("status", "available");
            t.put("activeOrderId", null);
            t.put("updatedAt", now);
            db.collection(Constants.COL_TABLES).document(tableId).update(t);
        }
        return db.collection(Constants.COL_ORDERS).document(orderId).update(o);
    }

    public Task<Void> rejectOrder(String orderId, String reason) {
        String now = isoNow();
        Map<String, Object> o = new HashMap<>();
        o.put("status", "cancelled");
        o.put("operationalState", "CANCELLED");
        o.put("rejectedReason", reason);
        o.put("rejectedAt", now);
        o.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(o);
    }

    private String isoNow() {
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date());
    }
}
