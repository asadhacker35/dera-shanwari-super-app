package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "riders_cache")
public class RiderSummaryEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String name;
    public String email;
    public String phone;
    public String vehicleType;
    public boolean active;
    public boolean online;
    public int activeDeliveryCount;
    public long updatedAtMs;
}
