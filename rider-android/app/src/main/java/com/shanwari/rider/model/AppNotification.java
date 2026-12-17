package com.shanwari.rider.model;

import androidx.annotation.NonNull;

import com.google.firebase.firestore.DocumentSnapshot;

public class AppNotification {
    public String id = "";
    public String type = "";
    public String title = "";
    public String message = "";
    public String orderId = "";
    public String riderId = "";
    public boolean read = false;
    public String createdAt = "";

    public AppNotification() {}

    @NonNull
    public static AppNotification fromSnapshot(@NonNull DocumentSnapshot doc) {
        AppNotification n = new AppNotification();
        n.id = SnapshotReaders.str(doc, "id", doc.getId());
        n.type = SnapshotReaders.str(doc, "type", "");
        n.title = SnapshotReaders.str(doc, "title", "");
        n.message = SnapshotReaders.str(doc, "message", "");
        n.orderId = SnapshotReaders.str(doc, "orderId", "");
        n.riderId = SnapshotReaders.str(doc, "riderId", "");
        n.read = SnapshotReaders.bool(doc, "read", false);
        n.createdAt = SnapshotReaders.str(doc, "createdAt", "");
        return n;
    }
}
