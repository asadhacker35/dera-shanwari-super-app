package com.derashanwari.counter.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class RiderModel {
    public String id;
    public String name;
    public String phone;
    public String availability;

    public static RiderModel fromSnapshot(DocumentSnapshot doc) {
        RiderModel r = new RiderModel();
        r.id = doc.getId();
        r.name = doc.getString("name") != null ? doc.getString("name") : "Rider";
        r.phone = doc.getString("phone") != null ? doc.getString("phone") : "";
        r.availability = doc.getString("availability") != null ? doc.getString("availability") : "available";
        return r;
    }
}
