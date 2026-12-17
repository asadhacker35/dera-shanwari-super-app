package com.shanwari.rider.model;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.firestore.DocumentSnapshot;

public class RiderSosEvent {
    public String id = "";
    public String riderId = "";
    public String riderName = "";
    public String riderPhone = "";
    public String orderId = "";
    public String reason = "";
    public String message = "";
    @Nullable public Double lat;
    @Nullable public Double lng;
    public String status = "open"; // open | acknowledged | resolved
    public String resolvedBy = "";
    public String resolvedReason = "";
    public String createdAt = "";
    public String updatedAt = "";

    public RiderSosEvent() {}

    @NonNull
    public static RiderSosEvent fromSnapshot(@NonNull DocumentSnapshot doc) {
        RiderSosEvent s = new RiderSosEvent();
        s.id = SnapshotReaders.str(doc, "id", doc.getId());
        s.riderId = SnapshotReaders.str(doc, "riderId", "");
        s.riderName = SnapshotReaders.str(doc, "riderName", "");
        s.riderPhone = SnapshotReaders.str(doc, "riderPhone", "");
        s.orderId = SnapshotReaders.str(doc, "orderId", "");
        s.reason = SnapshotReaders.str(doc, "reason", "");
        s.message = SnapshotReaders.str(doc, "message", "");
        s.lat = SnapshotReaders.optDouble(doc, "lat");
        s.lng = SnapshotReaders.optDouble(doc, "lng");
        s.status = SnapshotReaders.str(doc, "status", "open");
        s.resolvedBy = SnapshotReaders.str(doc, "resolvedBy", "");
        s.resolvedReason = SnapshotReaders.str(doc, "resolvedReason", "");
        s.createdAt = SnapshotReaders.str(doc, "createdAt", "");
        s.updatedAt = SnapshotReaders.str(doc, "updatedAt", "");
        return s;
    }
}
