package com.derashanwari.admin.models;

import com.google.firebase.firestore.DocumentSnapshot;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class OrderModel {
    public String id;
    public String orderNumber;
    public String channel;
    public String orderType;
    public String status;
    public String tableId;
    public String tableLabel;
    public String customerName;
    public String customerPhone;
    public String deliveryAddress;
    public String paymentMethod;
    public String paymentStatus;
    public String paymentVerificationStatus;
    public String codCollectionStatus;
    public double totalPkr;
    public double paidPkr;
    public boolean bumpedIncomplete;
    public String incompleteReason;
    public String riderId;
    public String riderName;
    public String createdAt;
    public List<OrderItemModel> items = new ArrayList<>();

    public static OrderModel fromSnapshot(DocumentSnapshot doc) {
        OrderModel o = new OrderModel();
        o.id = doc.getId();
        o.orderNumber = safeStr(doc.getString("orderNumber"), o.id);
        o.channel = safeStr(doc.getString("channel"), "counter_app");
        o.orderType = safeStr(doc.getString("orderType"), "dine_in");
        o.status = safeStr(doc.getString("status"), "pending");
        o.tableId = doc.getString("tableId");
        o.tableLabel = doc.getString("tableLabel");
        o.customerName = doc.getString("customerName");
        o.customerPhone = doc.getString("customerPhone");
        o.deliveryAddress = doc.getString("deliveryAddress");
        o.paymentMethod = safeStr(doc.getString("paymentMethod"), "cash");
        o.paymentStatus = safeStr(doc.getString("paymentStatus"), "unpaid");
        o.paymentVerificationStatus = doc.getString("paymentVerificationStatus");
        o.codCollectionStatus = doc.getString("codCollectionStatus");
        o.totalPkr = safeDouble(doc.get("totalPkr"));
        o.paidPkr = safeDouble(doc.get("paidPkr"));
        Boolean bumped = doc.getBoolean("bumpedIncomplete");
        o.bumpedIncomplete = bumped != null && bumped;
        o.incompleteReason = doc.getString("incompleteReason");
        o.riderId = doc.getString("riderId");
        o.riderName = doc.getString("riderName");
        Object createdObj = doc.get("createdAt");
        o.createdAt = createdObj != null ? String.valueOf(createdObj) : "";

        Object rawItems = doc.get("items");
        if (rawItems instanceof List<?>) {
            for (Object entry : (List<?>) rawItems) {
                if (entry instanceof Map<?, ?>) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> m = (Map<String, Object>) entry;
                    o.items.add(OrderItemModel.fromMap(m));
                }
            }
        }
        return o;
    }

    public String getItemsSummary() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < items.size(); i++) {
            OrderItemModel it = items.get(i);
            if (i > 0) sb.append(", ");
            sb.append(it.quantity).append("x ").append(it.name);
        }
        return sb.length() > 0 ? sb.toString() : "No items";
    }

    public boolean isActive() {
        return !"completed".equals(status) && !"cancelled".equals(status);
    }

    private static String safeStr(String val, String def) {
        return (val != null && !val.trim().isEmpty()) ? val : def;
    }

    private static double safeDouble(Object val) {
        if (val instanceof Number) return ((Number) val).doubleValue();
        try { return val != null ? Double.parseDouble(String.valueOf(val)) : 0.0; } catch (Exception e) { return 0.0; }
    }
}
