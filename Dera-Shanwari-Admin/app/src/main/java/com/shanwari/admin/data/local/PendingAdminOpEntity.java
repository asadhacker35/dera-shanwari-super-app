package com.shanwari.admin.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "pending_admin_ops")
public class PendingAdminOpEntity {
    @PrimaryKey
    @NonNull
    public String opId = "";
    public String idempotencyKey = "";
    public String opType = "";
    public String method = "PATCH";
    public String endpoint = "";
    public String payloadJson = "{}";
    public int baseRevision = 0;
    public String status = "PENDING"; // PENDING | SYNCED | CONFLICT | FAILED
    public int retryCount = 0;
    public String lastError = "";
    public long createdAtMs = 0L;
    public long updatedAtMs = 0L;
}
