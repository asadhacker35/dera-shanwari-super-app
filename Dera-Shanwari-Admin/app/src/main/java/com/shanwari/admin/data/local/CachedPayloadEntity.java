package com.shanwari.admin.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "cached_payloads")
public class CachedPayloadEntity {
    @PrimaryKey
    @NonNull
    public String cacheKey = "";
    public String jsonPayload = "[]";
    public long updatedAtMs = 0L;
}
