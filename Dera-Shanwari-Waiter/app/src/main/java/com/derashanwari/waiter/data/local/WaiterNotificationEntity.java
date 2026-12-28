package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "waiter_notifications")
public class WaiterNotificationEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String title;
    public String body;
    public String tableId;
    public String orderId;
    public String type;
    public boolean read;
    public long createdAtMs;
}
