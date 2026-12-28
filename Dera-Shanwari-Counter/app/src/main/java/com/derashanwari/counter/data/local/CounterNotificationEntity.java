package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "counter_notifications")
public class CounterNotificationEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String title;
    public String body;
    public String orderId;
    public String type;
    public boolean read;
    public long createdAtMs;
}
