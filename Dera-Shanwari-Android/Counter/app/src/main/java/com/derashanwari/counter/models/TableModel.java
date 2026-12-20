package com.derashanwari.counter.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class TableModel {
    public String id;
    public String label;
    public String floor;
    public String status;
    public String activeOrderId;

    public TableModel() {}

    public TableModel(String id, String label, String floor, String status, String activeOrderId) {
        this.id = id;
        this.label = label;
        this.floor = floor;
        this.status = status;
        this.activeOrderId = activeOrderId;
    }

    public static TableModel fromSnapshot(DocumentSnapshot doc) {
        TableModel t = new TableModel();
        t.id = doc.getId();
        t.label = doc.getString("label") != null ? doc.getString("label") : t.id;
        t.floor = doc.getString("floor") != null ? doc.getString("floor") : "Hall";
        t.status = doc.getString("status") != null ? doc.getString("status") : "available";
        t.activeOrderId = doc.getString("activeOrderId");
        return t;
    }

    public boolean isOccupied() {
        return "occupied".equalsIgnoreCase(status) || (activeOrderId != null && !activeOrderId.isEmpty());
    }
}
