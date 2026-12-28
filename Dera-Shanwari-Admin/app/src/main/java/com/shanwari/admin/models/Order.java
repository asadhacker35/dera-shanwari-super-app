package com.shanwari.admin.models;

import java.io.Serializable;
import java.util.ArrayList;
import java.util.List;

public class Order implements Serializable {
    public String id = "";
    public String supabaseId = "";
    public String orderNumber = "";
    public String channel = "customer_web";
    public String orderType = "delivery";
    public String status = "new";
    public String customerName = "";
    public String customerPhone = "";
    public String deliveryAddress = "";
    public String tableId = "";
    public String tableLabel = "";
    public String riderId = "";
    public String riderName = "";
    public String riderPhone = "";
    public double subtotalPkr = 0;
    public double discountPkr = 0;
    public double taxPkr = 0;
    public double deliveryFeePkr = 0;
    public double totalPkr = 0;
    public double paidPkr = 0;
    public String paymentMethod = "Cash";
    public String paymentStatus = "unpaid";
    public String notes = "";
    public String createdAt = "";
    public String updatedAt = "";
    public List<OrderItem> items = new ArrayList<>();

    public boolean isActive() {
        String s = status == null ? "" : status.toLowerCase();
        return !s.equals("completed") && !s.equals("delivered") && !s.equals("cancelled");
    }
}
