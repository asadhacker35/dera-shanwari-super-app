package com.shanwari.rider.model;

import androidx.annotation.NonNull;

import com.google.firebase.firestore.DocumentSnapshot;

public class RestaurantInfo {
    public String name = "Dera Shanwari";
    public String urduName = "";
    public String phone = "";
    public String officialWhatsApp = "";
    public String address = "";
    public boolean riderCanAcceptDecline = false;
    public String riderCommissionText = "";

    public RestaurantInfo() {}

    @NonNull
    public static RestaurantInfo fromSnapshot(@NonNull DocumentSnapshot doc) {
        RestaurantInfo info = new RestaurantInfo();
        info.name = SnapshotReaders.str(doc, "name", "Dera Shanwari");
        info.urduName = SnapshotReaders.str(doc, "urduName", "");
        info.phone = SnapshotReaders.str(doc, "phone", "");
        info.officialWhatsApp = SnapshotReaders.str(doc, "officialWhatsApp", "");
        info.address = SnapshotReaders.str(doc, "address", "");
        info.riderCanAcceptDecline = SnapshotReaders.bool(doc, "riderCanAcceptDecline", false);
        info.riderCommissionText = SnapshotReaders.str(doc, "riderCommissionText", "");
        return info;
    }

    @NonNull
    public String bestEmergencyNumber() {
        if (!phone.trim().isEmpty()) return phone.trim();
        if (!officialWhatsApp.trim().isEmpty()) return officialWhatsApp.trim();
        return "";
    }
}
