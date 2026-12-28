package com.shanwari.admin.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

@Entity(
        tableName = "admin_notifications",
        indices = {@Index(value = "eventId", unique = true)}
)
public class AdminNotificationEntity {
    @PrimaryKey
    @NonNull
    public String id = "";
    public String eventId = "";
    public String title = "";
    public String body = "";
    public String orderId = "";
    public String type = "alert";
    public boolean read = false;
    public long createdAtMs = 0L;
}
