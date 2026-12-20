package com.derashanwari.waiter.repository;

import androidx.annotation.NonNull;

import com.derashanwari.waiter.firebase.Constants;
import com.derashanwari.waiter.firebase.FirestoreProvider;
import com.derashanwari.waiter.models.MenuItemModel;
import com.derashanwari.waiter.models.OrderItemModel;
import com.derashanwari.waiter.models.OrderModel;
import com.derashanwari.waiter.models.TableModel;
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

public class WaiterRepository {

    public interface DataCallback<T> {
        void onData(List<T> items);
        void onError(Exception e);
    }

    private final FirebaseFirestore db;

    public WaiterRepository() {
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
                .limit(120)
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

    public Task<Void> submitOrAppendTableOrder(String orderId,
                                               String orderNumber,
                                               TableModel table,
                                               OrderModel existingOrder,
                                               List<OrderItemModel> newItems,
                                               String deviceId) {
        String now = isoNow();
        if (existingOrder != null) {
            // Append add-on items to existing active table order
            List<OrderItemModel> merged = new ArrayList<>(existingOrder.items);
            merged.addAll(newItems);
            double newTotal = 0;
            List<Map<String, Object>> itemMaps = new ArrayList<>();
            for (OrderItemModel it : merged) {
                newTotal += it.getLineTotal();
                itemMaps.add(it.toMap());
            }
            Map<String, Object> upd = new HashMap<>();
            upd.put("items", itemMaps);
            upd.put("subtotalPkr", newTotal);
            upd.put("totalPkr", newTotal);
            upd.put("remainingBalancePkr", newTotal);
            upd.put("lastAddOnAt", now);
            upd.put("updatedAt", now);
            return db.collection(Constants.COL_ORDERS).document(existingOrder.id).update(upd);
        }

        double total = 0;
        List<Map<String, Object>> itemMaps = new ArrayList<>();
        for (OrderItemModel it : newItems) {
            total += it.getLineTotal();
            itemMaps.add(it.toMap());
        }
        Map<String, Object> doc = new HashMap<>();
        doc.put("id", orderId);
        doc.put("orderNumber", orderNumber);
        doc.put("channel", "waiter_app");
        doc.put("orderType", "dine_in");
        doc.put("status", "preparing");
        doc.put("operationalState", "PREPARING");
        doc.put("tableId", table.id);
        doc.put("tableLabel", table.label);
        doc.put("items", itemMaps);
        doc.put("subtotalPkr", total);
        doc.put("totalPkr", total);
        doc.put("paidPkr", 0);
        doc.put("remainingBalancePkr", total);
        doc.put("paymentMethod", "cash");
        doc.put("paymentStatus", "unpaid");
        doc.put("createdDeviceId", deviceId);
        doc.put("createdByRole", "waiter");
        doc.put("createdAt", now);
        doc.put("updatedAt", now);

        Map<String, Object> tUpd = new HashMap<>();
        tUpd.put("status", "occupied");
        tUpd.put("activeOrderId", orderId);
        tUpd.put("updatedAt", now);
        db.collection(Constants.COL_TABLES).document(table.id).set(tUpd, SetOptions.merge());

        return db.collection(Constants.COL_ORDERS).document(orderId).set(doc);
    }

    public Task<Void> markOrderServed(String orderId) {
        String now = isoNow();
        Map<String, Object> u = new HashMap<>();
        u.put("isServed", true);
        u.put("servedAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(orderId).update(u);
    }

    public Task<Void> transferOrderTable(OrderModel order, TableModel targetTable) {
        String now = isoNow();
        if (order.tableId != null && !order.tableId.isEmpty()) {
            Map<String, Object> oldT = new HashMap<>();
            oldT.put("status", "available");
            oldT.put("activeOrderId", null);
            oldT.put("updatedAt", now);
            db.collection(Constants.COL_TABLES).document(order.tableId).update(oldT);
        }
        Map<String, Object> newT = new HashMap<>();
        newT.put("status", "occupied");
        newT.put("activeOrderId", order.id);
        newT.put("updatedAt", now);
        db.collection(Constants.COL_TABLES).document(targetTable.id).set(newT, SetOptions.merge());

        Map<String, Object> u = new HashMap<>();
        u.put("tableId", targetTable.id);
        u.put("tableLabel", targetTable.label);
        u.put("lastTableTransferFrom", order.tableLabel);
        u.put("lastTableTransferTo", targetTable.label);
        u.put("lastTableTransferAt", now);
        u.put("updatedAt", now);
        return db.collection(Constants.COL_ORDERS).document(order.id).update(u);
    }

    private String isoNow() {
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date());
    }
}
