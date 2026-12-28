package com.shanwari.rider.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

/**
 * Audit trail of offline/online synchronization attempts, successes, conflicts, and errors.
 */
@Entity(tableName = "sync_history")
public class SyncHistoryEntity {
    @PrimaryKey(autoGenerate = true)
    public long id = 0L;

    public String operationId = "";
    @NonNull
    public String riderId = "";
    public String summary = "";
    /** SUCCESS | FAILED | CONFLICT | AUTH_REVOKED | INFO */
    @NonNull
    public String outcome = "INFO";
    public String details = "";
    public long timestampMs = 0L;
}
