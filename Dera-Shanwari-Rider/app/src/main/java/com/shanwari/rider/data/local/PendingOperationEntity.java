package com.shanwari.rider.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Persistent offline operation outbox with unique UUID operationId and unique idempotencyKey
 * to guarantee duplicate prevention across app restarts and network retries.
 */
@Entity(
        tableName = "pending_operations",
        indices = {
                @Index(value = {"idempotencyKey"}, unique = true),
                @Index(value = {"syncState"}),
                @Index(value = {"assignmentId"})
        }
)
public class PendingOperationEntity {
    public static final String STATE_PENDING = "PENDING";
    public static final String STATE_SYNCING = "SYNCING";
    public static final String STATE_SYNCED = "SYNCED";
    public static final String STATE_FAILED = "FAILED";
    public static final String STATE_CONFLICT = "CONFLICT";

    public static final String OP_STATUS_TRANSITION = "STATUS_TRANSITION";
    public static final String OP_DECLINE = "DECLINE";
    public static final String OP_TOGGLE_ONLINE = "TOGGLE_ONLINE";
    public static final String OP_PROFILE_UPDATE = "PROFILE_UPDATE";

    @PrimaryKey
    @NonNull
    public String operationId = "";

    @NonNull
    public String idempotencyKey = "";

    @NonNull
    public String riderId = "";

    public String assignmentId = "";
    public String orderId = "";
    public String orderNumber = "";

    @NonNull
    public String operationType = OP_STATUS_TRANSITION;
    public String targetStatus = "";
    public String reason = "";
    public String payloadJson = "{}";

    @NonNull
    public String syncState = STATE_PENDING;
    public int retryCount = 0;
    public String lastError = "";
    public long createdAtMs = 0L;
    public long updatedAtMs = 0L;
    public long nextRetryAtMs = 0L;
}
