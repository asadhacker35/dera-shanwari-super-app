package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Persistent background sync queue for WorkManager.
 * Survives app restarts, phone reboots, and long internet outages without losing orders.
 */
@Entity(
    tableName = "pending_operations",
    indices = {
        @Index(value = {"idempotencyKey"}, unique = true),
        @Index(value = {"syncState"}),
        @Index(value = {"createdAtMs"})
    }
)
public class PendingOperationEntity {

    @PrimaryKey
    @NonNull
    public String operationId = "";

    @NonNull
    public String idempotencyKey = "";

    public String opType;        // CREATE_ORDER | UPDATE_ORDER | UPDATE_STATUS | UPDATE_TABLE | ASSIGN_RIDER | SETTLE_TABLE
    public String localOrderId;
    public String tableId;
    public String summaryLabel;
    public String payloadJson;

    public String syncState;     // SAVED_LOCAL | WAITING_SYNC | SYNCING | SYNCED | FAILED | CONFLICT
    public int retryCount;
    public String lastError;
    public long nextRetryAtMs;
    public long createdAtMs;
    public long updatedAtMs;
}
