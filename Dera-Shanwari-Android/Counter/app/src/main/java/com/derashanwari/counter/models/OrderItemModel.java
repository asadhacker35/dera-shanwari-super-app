package com.derashanwari.counter.models;

import java.util.HashMap;
import java.util.Map;

public class OrderItemModel {
    public String itemId;
    public String name;
    public int quantity;
    public double unitPricePkr;

    public OrderItemModel() {}

    public OrderItemModel(String itemId, String name, int quantity, double unitPricePkr) {
        this.itemId = itemId;
        this.name = name;
        this.quantity = quantity;
        this.unitPricePkr = unitPricePkr;
    }

    public double getLineTotal() {
        return unitPricePkr * quantity;
    }

    public Map<String, Object> toMap() {
        Map<String, Object> m = new HashMap<>();
        m.put("itemId", itemId);
        m.put("name", name);
        m.put("quantity", quantity);
        m.put("unitPricePkr", unitPricePkr);
        m.put("lineTotalPkr", getLineTotal());
        return m;
    }

    public static OrderItemModel fromMap(Map<String, Object> map) {
        OrderItemModel it = new OrderItemModel();
        it.itemId = map.get("itemId") != null ? String.valueOf(map.get("itemId")) : "";
        it.name = map.get("name") != null ? String.valueOf(map.get("name")) : "Item";
        Object q = map.get("quantity");
        it.quantity = q instanceof Number ? ((Number) q).intValue() : 1;
        Object p = map.get("unitPricePkr") != null ? map.get("unitPricePkr") : map.get("pricePkr");
        it.unitPricePkr = p instanceof Number ? ((Number) p).doubleValue() : 0.0;
        return it;
    }
}
