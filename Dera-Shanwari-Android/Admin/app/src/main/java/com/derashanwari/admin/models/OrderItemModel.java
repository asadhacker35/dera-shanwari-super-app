package com.derashanwari.admin.models;

import java.util.Map;

public class OrderItemModel {
    public String name;
    public int quantity;
    public double unitPricePkr;
    public double lineTotalPkr;

    public OrderItemModel() {}

    public static OrderItemModel fromMap(Map<String, Object> map) {
        OrderItemModel item = new OrderItemModel();
        item.name = map.get("name") != null ? String.valueOf(map.get("name")) : "Item";
        item.quantity = toInt(map.get("quantity"), 1);
        item.unitPricePkr = toDouble(map.get("unitPricePkr"), toDouble(map.get("pricePkr"), 0));
        item.lineTotalPkr = toDouble(map.get("lineTotalPkr"), item.unitPricePkr * item.quantity);
        return item;
    }

    private static int toInt(Object val, int def) {
        if (val instanceof Number) return ((Number) val).intValue();
        try { return val != null ? Integer.parseInt(String.valueOf(val)) : def; } catch (Exception e) { return def; }
    }

    private static double toDouble(Object val, double def) {
        if (val instanceof Number) return ((Number) val).doubleValue();
        try { return val != null ? Double.parseDouble(String.valueOf(val)) : def; } catch (Exception e) { return def; }
    }
}
