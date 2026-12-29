package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

/**
 * Cached Waiter staff session persisted in Room for instant offline app launch.
 * Notice: canFreeTable aur canPrintBills dono intentionally omitted hain.
 * Table release aur Print Bill sirf Counter/Admin ka hai (Zahid hukum 29 Dec),
 * koi flag Waiter session mein bill print nahi khol sakta.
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
    public boolean canRemoveSyncedItems;
    public long lastVerifiedAtMs;
    public long updatedAtMs;
}
