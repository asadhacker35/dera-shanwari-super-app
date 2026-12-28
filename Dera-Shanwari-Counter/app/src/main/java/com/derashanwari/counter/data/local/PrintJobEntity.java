package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Persistent RawBT / thermal print job queue stored in Room.
 * duplicateKey prevents accidental duplicate prints during sync retries or double taps.
 * Explicit reprints generate a unique reprint suffix.
 */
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
    public String documentType;   // kitchen_ticket | kitchen_addon_ticket | customer_receipt | counter_pos_receipt | table_bill | duplicate_receipt
    public String paperWidth;     // 58mm | 80mm
    public String plainText;
    public String escPosBase64;
    public String status;         // PENDING | PRINTING | SUBMITTED_TO_RAWBT | COMPLETED | FAILED | NEEDS_MANUAL_RETRY
    public String channel;        // rawbt_intent | rawbt_ws | lan_tcp
    public boolean isReprint;
    public int retryCount;
    public String lastError;
    public long createdAtMs;
    public long updatedAtMs;
}
