package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Authorized Dine-In Table Order stored locally in Room.
 * Waiter app ONLY manages dine-in table orders — NEVER modifies online delivery orders,
 * NEVER deletes orders, and NEVER frees/closes tables.
 */
@Entity(
    tableName = "dine_in_orders",
    indices = {
        @Index(value = {"idempotencyKey"}, unique = true),
        @Index(value = {"tableId"}),
        @Index(value = {"status"}),
        @Index(value = {"syncState"})
    }
)
public class DineInOrderEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String serverOrderId;
    public String idempotencyKey;
    public String orderNumber;
    public String orderType;       // strictly "dine_in"
    public String channel;         // "waiter_app"
    public String tableId;
    public String tableLabel;
    public int guestCount;

    public String serverName;
    public String waiterEmail;

    public String status;          // pending | accepted | preparing | ready | delivered
    public boolean isServed;
    public long servedAtMs;

    public double subtotalPkr;
    public double totalPkr;
    public String itemsJson;       // JSONArray of full order items
    public String lastAddOnId;
    public String lastAddOnJson;   // JSONArray of most recently added round items for Add-On KOT
    public int orderRevision;
    public String spiceLevel;
    public String notes;

    public String syncState;       // SAVED_LOCAL | WAITING_SYNC | SYNCING | SYNCED | FAILED | CONFLICT
    public String lastSyncError;
    public boolean hasConflict;
    public String conflictDetails;

    public int kitchenPrintCount;
    public int billPrintCount;
    public int lastPrintedKitchenRev;

    public long createdAtMs;
    public long updatedAtMs;
}
