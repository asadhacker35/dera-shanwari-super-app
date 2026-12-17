package com.shanwari.rider.model;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.firestore.DocumentSnapshot;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class OrderDetail {
    public String id = "";
    public String orderNumber = "";
    public String orderType = "delivery";
    public String status = "";
    public String customerName = "";
    public String customerPhone = "";
    public String deliveryAddress = "";
    @Nullable public Double deliveryLat;
    @Nullable public Double deliveryLng;
    public String deliveryInstructions = "";
    public String notes = "";
    public String paymentMethod = "";
    public String paymentStatus = "unpaid";
    public double totalPkr = 0;
    public double paidPkr = 0;
    public String riderId = "";
    public String cancelReason = "";
    public final List<OrderLineItem> items = new ArrayList<>();

    public OrderDetail() {}

    @NonNull
    @SuppressWarnings("unchecked")
    public static OrderDetail fromSnapshot(@NonNull DocumentSnapshot doc) {
        OrderDetail o = new OrderDetail();
        o.id = SnapshotReaders.str(doc, "id", doc.getId());
        o.orderNumber = SnapshotReaders.str(doc, "orderNumber", "");
        o.orderType = SnapshotReaders.str(doc, "orderType", "delivery");
        o.status = SnapshotReaders.str(doc, "status", "");
        o.customerName = SnapshotReaders.str(doc, "customerName", "");
        o.customerPhone = SnapshotReaders.str(doc, "customerPhone", "");
        o.deliveryAddress = SnapshotReaders.str(doc, "deliveryAddress", "");
        o.deliveryLat = SnapshotReaders.optDouble(doc, "deliveryLat");
        o.deliveryLng = SnapshotReaders.optDouble(doc, "deliveryLng");
        o.deliveryInstructions = SnapshotReaders.str(doc, "deliveryInstructions", "");
        o.notes = SnapshotReaders.str(doc, "notes", "");
        o.paymentMethod = SnapshotReaders.str(doc, "paymentMethod", "");
        o.paymentStatus = SnapshotReaders.str(doc, "paymentStatus", "unpaid");
        o.totalPkr = SnapshotReaders.dbl(doc, "totalPkr", 0.0);
        o.paidPkr = SnapshotReaders.dbl(doc, "paidPkr", 0.0);
        o.riderId = SnapshotReaders.str(doc, "riderId", "");
        o.cancelReason = SnapshotReaders.str(doc, "cancelReason", "");

        try {
            Object rawItems = doc.get("items");
            if (rawItems instanceof List<?>) {
                for (Object entry : (List<?>) rawItems) {
                    if (entry instanceof Map<?, ?>) {
                        o.items.add(OrderLineItem.fromMap((Map<String, Object>) entry));
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        return o;
    }

    public double amountDuePkr() {
        if ("paid".equalsIgnoreCase(paymentStatus)) {
            return 0.0;
        }
        return Math.max(0.0, totalPkr - paidPkr);
    }
}
