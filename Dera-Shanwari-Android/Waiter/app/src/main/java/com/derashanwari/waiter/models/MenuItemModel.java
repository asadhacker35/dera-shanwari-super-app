package com.derashanwari.waiter.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class MenuItemModel {
    public String id;
    public String name;
    public String category;
    public double pricePkr;
    public boolean available;

    public static MenuItemModel fromSnapshot(DocumentSnapshot doc) {
        MenuItemModel m = new MenuItemModel();
        m.id = doc.getId();
        m.name = doc.getString("name") != null ? doc.getString("name") : "Dish";
        String pCat = doc.getString("primaryCategory");
        m.category = pCat != null && !pCat.isEmpty() ? pCat : "Pakistani Food";
        Object p = doc.get("pricePkr");
        m.pricePkr = p instanceof Number ? ((Number) p).doubleValue() : 0.0;
        Boolean av = doc.getBoolean("available");
        m.available = av == null || av;
        return m;
    }
}
