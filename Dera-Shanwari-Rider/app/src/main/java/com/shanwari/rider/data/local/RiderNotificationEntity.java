package com.shanwari.rider.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Local notification inbox for delivery assignment, reassignment, cancellation, and status alerts.
 * Strictly sanitized of financial or payment information before insert.
 */
@Entity(
        tableName = "rider_notifications",
        indices = {@Index(value = {"riderId"}), @Index(value = {"createdAtMs"})}
)
public class RiderNotificationEntity {
    @PrimaryKey
    @NonNull
    public String id = "";

    @NonNull
    public String riderId = "";
    public String title = "";
    public String body = "";
    /** assignment | reassignment | cancellation | status_update | system */
    public String type = "assignment";
    public String orderId = "";
    public String assignmentId = "";
    public boolean read = false;
    public long createdAtMs = 0L;
}
