package com.derashanwari.counter.models;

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
    public String codCollectionStatus;
    public String riderId;
    public String riderName;
    public double totalPkr;
    public boolean bumpedIncomplete;
    public String createdAt;
    public List<OrderItemModel> items = new ArrayList<>();

    public static OrderModel fromSnapshot(DocumentSnapshot doc) {
        OrderModel o = new OrderModel();
        o.id = doc.getId();
        o.orderNumber = doc.getString("orderNumber") != null ? doc.getString("orderNumber") : o.id;
        o.channel = doc.getString("channel") != null ? doc.getString("channel") : "counter_app";
        o.orderType = doc.getString("orderType") != null ? doc.getString("orderType") : "dine_in";
        o.status = doc.getString("status") != null ? doc.getString("status") : "pending";
        o.tableId = doc.getString("tableId");
        o.tableLabel = doc.getString("tableLabel");
        o.customerName = doc.getString("customerName");
        o.customerPhone = doc.getString("customerPhone");
        o.deliveryAddress = doc.getString("deliveryAddress");
        o.paymentMethod = doc.getString("paymentMethod") != null ? doc.getString("paymentMethod") : "cash";
        o.paymentStatus = doc.getString("paymentStatus") != null ? doc.getString("paymentStatus") : "unpaid";
        o.codCollectionStatus = doc.getString("codCollectionStatus");
        o.riderId = doc.getString("riderId");
        o.riderName = doc.getString("riderName");
        Object t = doc.get("totalPkr");
        o.totalPkr = t instanceof Number ? ((Number) t).doubleValue() : 0.0;
        Boolean bumped = doc.getBoolean("bumpedIncomplete");
        o.bumpedIncomplete = bumped != null && bumped;
        Object created = doc.get("createdAt");
        o.createdAt = created != null ? String.valueOf(created) : "";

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

    /** Strict isolation rule: Table orders stay ONLY in Tables section, never in Orders pipeline. */
    public boolean isTableOrder() {
        return "dine_in".equalsIgnoreCase(orderType) || (tableId != null && !tableId.trim().isEmpty());
    }

    public String getItemsSummary() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < items.size(); i++) {
            if (i > 0) sb.append(", ");
            sb.append(items.get(i).quantity).append("x ").append(items.get(i).name);
        }
        return sb.toString();
    }
}
