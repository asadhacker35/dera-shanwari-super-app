package com.derashanwari.admin.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class SosAlertModel {
    public String id;
    public String riderId;
    public String riderName;
    public String message;
    public String status;
    public Double lat;
    public Double lng;

    public static SosAlertModel fromSnapshot(DocumentSnapshot doc) {
        SosAlertModel s = new SosAlertModel();
        s.id = doc.getId();
        s.riderId = doc.getString("riderId");
        s.riderName = doc.getString("riderName") != null ? doc.getString("riderName") : "Rider";
        s.message = doc.getString("message") != null ? doc.getString("message") : "Emergency SOS triggered";
        s.status = doc.getString("status") != null ? doc.getString("status") : "open";
        s.lat = doc.getDouble("lat");
        s.lng = doc.getDouble("lng");
        return s;
    }
}
