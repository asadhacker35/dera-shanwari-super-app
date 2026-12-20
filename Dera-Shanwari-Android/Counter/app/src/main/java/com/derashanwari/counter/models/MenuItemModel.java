package com.derashanwari.counter.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class MenuItemModel {
    public String id;
    public String name;
    public String category;
    public double pricePkr;
    public boolean available;

    public MenuItemModel() {}

    public MenuItemModel(String id, String name, String category, double pricePkr, boolean available) {
        this.id = id;
        this.name = name;
        this.category = category;
        this.pricePkr = pricePkr;
        this.available = available;
    }

    public static MenuItemModel fromSnapshot(DocumentSnapshot doc) {
        MenuItemModel m = new MenuItemModel();
        m.id = doc.getId();
        m.name = doc.getString("name") != null ? doc.getString("name") : "Dish";
        String primary = doc.getString("primaryCategory");
        String catName = doc.getString("categoryName");
        m.category = primary != null && !primary.isEmpty() ? primary : (catName != null ? catName : "Pakistani Food");
        Object p = doc.get("pricePkr");
        m.pricePkr = p instanceof Number ? ((Number) p).doubleValue() : 0.0;
        Boolean av = doc.getBoolean("available");
        m.available = av == null || av;
        return m;
    }
}
