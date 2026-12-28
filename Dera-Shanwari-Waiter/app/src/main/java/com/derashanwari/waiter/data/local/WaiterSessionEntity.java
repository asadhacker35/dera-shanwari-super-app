package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

/**
 * Cached Waiter staff session persisted in Room for instant offline app launch.
 * Notice: canFreeTable is intentionally omitted / NEVER granted to Waiter app sessions.
 */
@Entity(tableName = "waiter_session")
public class WaiterSessionEntity {

    @PrimaryKey
    @NonNull
    public String id = "current_waiter_session";

    public String uid;
    public String email;
    public String displayName;
    public String phone;
    public String primaryRole;
    public String rolesCsv;
    public boolean active;
    public boolean canPrintBills;
    public boolean canRemoveSyncedItems;
    public long lastVerifiedAtMs;
    public long updatedAtMs;
}
