package com.shanwari.rider.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Delivery-only Room entity strictly scoped to the authenticated Rider.
 *
 * SECURITY INVARIANT: Total sale, bill, price, tax, discount, payment-proof
 * columns kabhi nahi. Sirf baqi COD (codDuePkr) hai jo rider ne customer se
 * lena hai (Zahid hukum 27/29 Dec, web riderNextStep jaisa).
 */
@Entity(
        tableName = "delivery_assignments",
        indices = {
                @Index(value = {"riderId"}),
                @Index(value = {"orderId"}),
                @Index(value = {"status"})
        }
)
public class DeliveryAssignmentEntity {
    @PrimaryKey
    @NonNull
    public String id = "";

    @NonNull
    public String orderId = "";
    public String orderNumber = "";
    @NonNull
    public String riderId = "";
    public String riderDocId = "";
    public String riderName = "";

    public String customerName = "";
    public String customerPhone = "";
    public String deliveryAddress = "";
    public String deliveryInstructions = "";
    public String itemsSummary = "";

    public double deliveryLat = Double.NaN;
    public double deliveryLng = Double.NaN;
    public String locationMapUrl = "";

    public double riderLat = Double.NaN;
    public double riderLng = Double.NaN;
    public String riderLocationUpdatedAt = "";

    /**
     * Exact backend assignment statuses:
     * assigned | accepted | arrived_restaurant | picked_up | arrived_customer |
     * delivered | failed | declined | cancelled
     */
    @NonNull
    public String status = "assigned";

    /**
     * If non-empty, indicates a local offline update is queued and NOT yet confirmed by server.
     * Never falsely presented as server-confirmed.
     */
    public String pendingLocalStatus = "";
    public boolean hasPendingSync = false;

    /** Sirf baqi paisa jo customer se lena hai. Paid online ho to 0. Total sale kabhi nahi. */
    public long codDuePkr = 0;

    public String declineReason = "";
    public String failureReason = "";

    public String assignedAt = "";
    public String acceptedAt = "";
    public String arrivedRestaurantAt = "";
    public String pickedUpAt = "";
    public String arrivedCustomerAt = "";
    public String deliveredAt = "";
    public String failedAt = "";
    public String updatedAt = "";
    public long lastSyncedMs = 0L;

    public String getEffectiveStatus() {
        return (hasPendingSync && pendingLocalStatus != null && !pendingLocalStatus.trim().isEmpty())
                ? pendingLocalStatus.trim()
                : status;
    }

    public boolean hasValidDeliveryCoords() {
        return !Double.isNaN(deliveryLat) && !Double.isNaN(deliveryLng)
                && !Double.isInfinite(deliveryLat) && !Double.isInfinite(deliveryLng)
                && deliveryLat >= -90.0 && deliveryLat <= 90.0
                && deliveryLng >= -180.0 && deliveryLng <= 180.0
                && (Math.abs(deliveryLat) > 0.0001 || Math.abs(deliveryLng) > 0.0001);
    }
}
