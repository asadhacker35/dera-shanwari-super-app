package com.derashanwari.admin.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class RiderModel {
    public String id;
    public String name;
    public String phone;
    public String status;
    public String availability;
    public double cashInHandPkr;

    public static RiderModel fromSnapshot(DocumentSnapshot doc) {
        RiderModel r = new RiderModel();
        r.id = doc.getId();
        r.name = doc.getString("name") != null ? doc.getString("name") : "Rider";
        r.phone = doc.getString("phone") != null ? doc.getString("phone") : "";
        r.status = doc.getString("status") != null ? doc.getString("status") : "pending";
        r.availability = doc.getString("availability") != null ? doc.getString("availability") : "offline";
        Object cash = doc.get("cashInHandPkr");
        r.cashInHandPkr = cash instanceof Number ? ((Number) cash).doubleValue() : 0.0;
        return r;
    }
}
