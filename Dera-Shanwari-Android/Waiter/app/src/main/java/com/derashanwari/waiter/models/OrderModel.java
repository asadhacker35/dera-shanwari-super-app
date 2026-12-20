package com.derashanwari.waiter.models;

import com.google.firebase.firestore.DocumentSnapshot;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class OrderModel {
    public String id;
    public String orderNumber;
    public String orderType;
    public String status;
    public String tableId;
    public String tableLabel;
    public double totalPkr;
    public boolean isServed;
    public List<OrderItemModel> items = new ArrayList<>();

    public static OrderModel fromSnapshot(DocumentSnapshot doc) {
        OrderModel o = new OrderModel();
        o.id = doc.getId();
        o.orderNumber = doc.getString("orderNumber") != null ? doc.getString("orderNumber") : o.id;
        o.orderType = doc.getString("orderType") != null ? doc.getString("orderType") : "dine_in";
        o.status = doc.getString("status") != null ? doc.getString("status") : "pending";
        o.tableId = doc.getString("tableId");
        o.tableLabel = doc.getString("tableLabel");
        Object t = doc.get("totalPkr");
        o.totalPkr = t instanceof Number ? ((Number) t).doubleValue() : 0.0;
        Boolean srv = doc.getBoolean("isServed");
        o.isServed = srv != null && srv;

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

    public boolean isActiveDineIn() {
        return "dine_in".equalsIgnoreCase(orderType)
                && !"completed".equals(status)
                && !"cancelled".equals(status);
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
