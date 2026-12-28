package com.shanwari.admin.models;

import java.io.Serializable;

public class OrderItem implements Serializable {
    public String itemId;
    public String name;
    public String variantLabel;
    public double unitPricePkr;
    public int quantity;
    public double lineTotalPkr;

    public OrderItem() {}

    public OrderItem(String itemId, String name, String variantLabel, double unitPricePkr, int quantity) {
        this.itemId = itemId;
        this.name = name;
        this.variantLabel = variantLabel;
        this.unitPricePkr = unitPricePkr;
        this.quantity = Math.max(1, quantity);
        this.lineTotalPkr = unitPricePkr * this.quantity;
    }
}
