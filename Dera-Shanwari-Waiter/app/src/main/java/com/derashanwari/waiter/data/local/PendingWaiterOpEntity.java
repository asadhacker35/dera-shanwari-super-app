package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

@Entity(
    tableName = "pending_waiter_ops",
    indices = {
        @Index(value = {"idempotencyKey"}, unique = true),
        @Index(value = {"syncState"}),
        @Index(value = {"createdAtMs"})
    }
)
public class PendingWaiterOpEntity {

    @PrimaryKey
    @NonNull
    public String operationId = "";

    @NonNull
    public String idempotencyKey = "";

    // Allowed ops: CREATE_DINE_IN_ORDER | ADD_ORDER_ITEMS | UPDATE_ORDER_ITEMS | MARK_SERVED | BUMP_ORDER
    // FREE_TABLE / DELETE_ORDER are strictly prohibited!
    public String opType;
    public String localOrderId;
    public String tableId;
    public String summaryLabel;
    public String payloadJson;

    public String syncState; // SAVED_LOCAL | WAITING_SYNC | SYNCING | SYNCED | FAILED | CONFLICT
    public int retryCount;
    public String lastError;
    public long nextRetryAtMs;
    public long createdAtMs;
    public long updatedAtMs;
}
