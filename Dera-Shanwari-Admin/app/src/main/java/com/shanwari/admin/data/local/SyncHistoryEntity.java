package com.shanwari.admin.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "sync_history")
public class SyncHistoryEntity {
    @PrimaryKey
    @NonNull
    public String id = "";
    public String action = "";
    public String status = "";
    public String detail = "";
    public long timestampMs = 0L;
}
