package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

@Entity(
    tableName = "print_jobs",
    indices = {
        @Index(value = {"duplicateKey"}, unique = true),
        @Index(value = {"status"}),
        @Index(value = {"createdAtMs"})
    }
)
public class PrintJobEntity {

    @PrimaryKey
    @NonNull
    public String printJobId = "";

    @NonNull
    public String duplicateKey = "";

    public String localOrderId;
    public String serverOrderId;
    public String orderNumber;
    public String documentType; // kitchen_ticket | kitchen_addon_ticket | updated_order_ticket | duplicate_ticket (table bill Waiter par hai hi nahi)
    public String paperWidth;   // 58mm | 80mm
    public String plainText;
    public String escPosBase64;
    public String status;       // PENDING | PRINTING | SUBMITTED_TO_RAWBT | COMPLETED | FAILED | NEEDS_MANUAL_RETRY
    public String channel;      // rawbt_intent | rawbt_ws | lan_tcp
    public boolean isReprint;
    public int retryCount;
    public String lastError;
    public long createdAtMs;
    public long updatedAtMs;
}
