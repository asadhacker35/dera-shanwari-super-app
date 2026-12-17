package com.shanwari.rider.model;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.firestore.DocumentSnapshot;

public class RiderProfile {
    public String id = "";
    public String uid = "";
    public String email = "";
    public String photoUrl = "";
    public String name = "";
    public String phone = "";
    public String vehicleType = "Bike";
    public String plateNumber = "";
    public String status = "pending"; // pending | approved | suspended
    public boolean isOnline = false;
    public String activeOrderId = "";
    @Nullable public Double lastLat;
    @Nullable public Double lastLng;
    @Nullable public Double locationAccuracyMeters;
    public String lastSeenAt = "";
    public String fcmToken = "";
    public long totalDeliveries = 0;
    public String createdAt = "";
    public String updatedAt = "";

    public RiderProfile() {}

    @NonNull
    public static RiderProfile fromSnapshot(@NonNull DocumentSnapshot doc) {
        RiderProfile p = new RiderProfile();
        p.id = SnapshotReaders.str(doc, "id", doc.getId());
        p.uid = SnapshotReaders.str(doc, "uid", p.id);
        p.email = SnapshotReaders.str(doc, "email", "");
        p.photoUrl = SnapshotReaders.str(doc, "photoUrl", "");
        p.name = SnapshotReaders.str(doc, "name", "");
        p.phone = SnapshotReaders.str(doc, "phone", "");
        p.vehicleType = SnapshotReaders.str(doc, "vehicleType", "Bike");
        p.plateNumber = SnapshotReaders.str(doc, "plateNumber", "");
        p.status = SnapshotReaders.str(doc, "status", "pending");
        p.isOnline = SnapshotReaders.bool(doc, "isOnline", false);
        p.activeOrderId = SnapshotReaders.str(doc, "activeOrderId", "");
        p.lastLat = SnapshotReaders.optDouble(doc, "lastLat");
        p.lastLng = SnapshotReaders.optDouble(doc, "lastLng");
        p.locationAccuracyMeters = SnapshotReaders.optDouble(doc, "locationAccuracyMeters");
        p.lastSeenAt = SnapshotReaders.str(doc, "lastSeenAt", "");
        p.fcmToken = SnapshotReaders.str(doc, "fcmToken", "");
        p.totalDeliveries = SnapshotReaders.lng(doc, "totalDeliveries", 0L);
        p.createdAt = SnapshotReaders.str(doc, "createdAt", "");
        p.updatedAt = SnapshotReaders.str(doc, "updatedAt", "");
        return p;
    }

    public boolean isApproved() {
        return "approved".equalsIgnoreCase(status);
    }

    public boolean isSuspended() {
        return "suspended".equalsIgnoreCase(status);
    }
}
