package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

/**
 * Cached Counter staff session so the Counter app opens directly offline
 * on cached POS, menu, tables, and orders without waiting for internet.
 * Re-verified automatically when internet returns.
 */
@Entity(tableName = "counter_session")
public class CounterSessionEntity {

    @PrimaryKey
    @NonNull
    public String id = "current_session";

    public String uid;
    public String email;
    public String displayName;
    public String primaryRole;
    public String rolesCsv; // e.g. "counter,cashier" or "owner"
    public boolean active;
    public boolean canReleaseTables;
    public boolean canForceFreeTable;
    public boolean canApplyDiscount;
    public boolean canAssignRiders;
    public boolean canConfirmCod;
    public boolean canPrintReceipts;
    public long lastVerifiedAtMs;
    public long updatedAtMs;
}
