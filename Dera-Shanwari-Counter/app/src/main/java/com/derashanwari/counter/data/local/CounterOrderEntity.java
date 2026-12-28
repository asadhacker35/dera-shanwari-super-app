package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Operational order record stored locally in Room for instant POS, Dine-in Table billing,
 * Online Order Queue, WhatsApp Order Import, and Offline Sync.
 * Uses local UUID as primary key so offline orders never collide across devices.
 */
@Entity(
    tableName = "counter_orders",
    indices = {
        @Index(value = {"idempotencyKey"}, unique = true),
        @Index(value = {"status"}),
        @Index(value = {"tableId"}),
        @Index(value = {"syncState"}),
        @Index(value = {"createdAtMs"})
    }
)
public class CounterOrderEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String serverOrderId;
    public String idempotencyKey;
    public String orderNumber;
    public String orderType;            // dine_in | takeaway | delivery
    public String channel;              // counter_pos | online | whatsapp | waiter
    public String tableId;
    public String tableLabel;
    public int guestCount;

    public String customerName;
    public String customerPhone;
    public String deliveryAddress;
    public String deliveryInstructions;
    public String mapUrl;
    public Double customerLat;
    public Double customerLng;

    public String status;               // pending | accepted | preparing | ready | on_the_way | delivered | completed | cancelled
    public String kitchenStage;         // new | preparing | ready | on_way | cod_unpaid | completed
    public String paymentMethod;        // cash | cod | jazzcash | easypaisa | bank | card
    public String paymentStatus;        // unpaid | paid | pending_cod | verified

    public double subtotalPkr;
    public double discountPkr;
    public double taxPkr;
    public double deliveryFeePkr;
    public double totalPkr;
    public double paidPkr;

    public String itemsJson;            // JSONArray of order items
    public int orderRevision;
    public String notes;
    public String whatsappFingerprint;

    public String riderId;
    public String riderName;
    public String riderPhone;

    public String createdByEmail;
    public String createdByName;
    public String syncState;            // SAVED_LOCAL | WAITING_SYNC | SYNCING | SYNCED | FAILED | CONFLICT
    public String lastSyncError;
    public boolean hasConflict;
    public String conflictDetails;

    public int kitchenPrintCount;
    public int customerPrintCount;
    public int lastPrintedKitchenRev;
    public int lastPrintedCustomerRev;

    public long createdAtMs;
    public long updatedAtMs;
}
