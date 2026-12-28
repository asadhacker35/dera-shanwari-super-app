package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "sync_history")
public class SyncHistoryEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String operationType;
    public String summary;
    public String status; // SYNCED | FAILED | CONFLICT | INFO
    public String detail;
    public long timestampMs;
}
