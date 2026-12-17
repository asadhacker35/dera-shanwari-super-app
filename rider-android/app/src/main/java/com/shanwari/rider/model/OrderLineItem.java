package com.shanwari.rider.model;

import androidx.annotation.NonNull;

import java.util.Map;

public class OrderLineItem {
    public String name = "";
    public long quantity = 1;
    public double lineTotalPkr = 0;
    public String note = "";

    public OrderLineItem() {}

    @NonNull
    public static OrderLineItem fromMap(@NonNull Map<String, Object> map) {
        OrderLineItem item = new OrderLineItem();
        try {
            Object n = map.get("name");
            item.name = n != null ? String.valueOf(n) : "";
            Object q = map.get("quantity");
            if (q instanceof Number) {
                item.quantity = ((Number) q).longValue();
            } else if (q instanceof String) {
                try {
                    item.quantity = Long.parseLong(((String) q).trim());
                } catch (NumberFormatException ignored) {}
            }
            Object lt = map.get("lineTotalPkr");
            if (lt instanceof Number) {
                item.lineTotalPkr = ((Number) lt).doubleValue();
            } else if (lt instanceof String) {
                try {
                    item.lineTotalPkr = Double.parseDouble(((String) lt).trim());
                } catch (NumberFormatException ignored) {}
            }
            Object nt = map.get("note");
            item.note = nt != null ? String.valueOf(nt) : "";
        } catch (Throwable ignored) {
        }
        return item;
    }
}
