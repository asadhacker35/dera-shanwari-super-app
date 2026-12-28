package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "operational_settings")
public class OperationalSettingEntity {

    @PrimaryKey
    @NonNull
    public String key = "";

    public String value;
    public long updatedAtMs;
}
