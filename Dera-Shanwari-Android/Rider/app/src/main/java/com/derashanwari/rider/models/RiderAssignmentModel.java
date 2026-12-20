package com.derashanwari.rider.models;

import com.google.firebase.firestore.DocumentSnapshot;

import java.util.List;
import java.util.Map;

public class RiderAssignmentModel {
    public String orderId;
    public String orderNumber;
    public String status;
    public String customerName;
    public String customerPhone;
    public String deliveryAddress;
    public String paymentMethod;
    public String codCollectionStatus;
    public double totalPkr;
    public String itemsSummary;

    public static RiderAssignmentModel fromOrderSnapshot(DocumentSnapshot doc) {
        RiderAssignmentModel m = new RiderAssignmentModel();
        m.orderId = doc.getId();
        m.orderNumber = doc.getString("orderNumber") != null ? doc.getString("orderNumber") : m.orderId;
        m.status = doc.getString("status") != null ? doc.getString("status") : "dispatched";
        m.customerName = doc.getString("customerName") != null ? doc.getString("customerName") : "Customer";
        m.customerPhone = doc.getString("customerPhone") != null ? doc.getString("customerPhone") : "";
        m.deliveryAddress = doc.getString("deliveryAddress") != null ? doc.getString("deliveryAddress") : "Address not provided";
        m.paymentMethod = doc.getString("paymentMethod") != null ? doc.getString("paymentMethod") : "cod";
        m.codCollectionStatus = doc.getString("codCollectionStatus") != null ? doc.getString("codCollectionStatus") : "pending";
        Object tot = doc.get("totalPkr");
        m.totalPkr = tot instanceof Number ? ((Number) tot).doubleValue() : 0.0;

        StringBuilder sb = new StringBuilder();
        Object rawItems = doc.get("items");
        if (rawItems instanceof List<?>) {
            int idx = 0;
            for (Object entry : (List<?>) rawItems) {
                if (entry instanceof Map<?, ?>) {
                    Map<?, ?> map = (Map<?, ?>) entry;
                    if (idx > 0) sb.append(", ");
                    Object q = map.get("quantity");
                    Object name = map.get("name");
                    sb.append(q != null ? q : 1).append("x ").append(name != null ? name : "Item");
                    idx++;
                }
            }
        }
        m.itemsSummary = sb.length() > 0 ? sb.toString() : "Delivery Order";
        return m;
    }

    public boolean isActive() {
        return "ready".equals(status) || "dispatched".equals(status)
                || ("delivered".equals(status) && !"received_at_counter".equals(codCollectionStatus));
    }
}
