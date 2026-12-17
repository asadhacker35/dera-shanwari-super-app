package com.shanwari.rider.model;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.firestore.DocumentSnapshot;

import java.util.Locale;

public class RiderAssignment {
    public String id = "";
    public String orderId = "";
    public String orderNumber = "";
    public String riderId = "";
    public String riderName = "";
    public String riderPhone = "";
    public String customerName = "";
    public String customerPhone = "";
    public String deliveryAddress = "";
    @Nullable public Double deliveryLat;
    @Nullable public Double deliveryLng;
    public String deliveryInstructions = "";
    public String itemsSummary = "";
    @Nullable public Double riderLat;
    @Nullable public Double riderLng;
    public String riderLocationUpdatedAt = "";
    public String paymentMethod = "";
    public String paymentStatus = "unpaid";
    public double totalPkr = 0;
    public String status = "assigned";
    public String assignedAt = "";
    public String acceptedAt = "";
    public String arrivedRestaurantAt = "";
    public String pickedUpAt = "";
    public String arrivedCustomerAt = "";
    public String deliveredAt = "";
    public String failedAt = "";
    public String declinedAt = "";
    public String failureReason = "";
    public String declineReason = "";
    @Nullable public Double collectedCashPkr;
    public String cashMismatchNote = "";
    public String cashHandoverStatus = "";
    public String cashCollectedAt = "";
    public String cashSubmittedAt = "";
    public String cashReceivedAtCounterAt = "";
    public String lastEventId = "";
    public String updatedAt = "";

    public RiderAssignment() {}

    @NonNull
    public static RiderAssignment fromSnapshot(@NonNull DocumentSnapshot doc) {
        RiderAssignment a = new RiderAssignment();
        a.id = SnapshotReaders.str(doc, "id", doc.getId());
        a.orderId = SnapshotReaders.str(doc, "orderId", "");
        a.orderNumber = SnapshotReaders.str(doc, "orderNumber", "");
        a.riderId = SnapshotReaders.str(doc, "riderId", "");
        a.riderName = SnapshotReaders.str(doc, "riderName", "");
        a.riderPhone = SnapshotReaders.str(doc, "riderPhone", "");
        a.customerName = SnapshotReaders.str(doc, "customerName", "");
        a.customerPhone = SnapshotReaders.str(doc, "customerPhone", "");
        a.deliveryAddress = SnapshotReaders.str(doc, "deliveryAddress", "");
        a.deliveryLat = SnapshotReaders.optDouble(doc, "deliveryLat");
        a.deliveryLng = SnapshotReaders.optDouble(doc, "deliveryLng");
        a.deliveryInstructions = SnapshotReaders.str(doc, "deliveryInstructions", "");
        a.itemsSummary = SnapshotReaders.str(doc, "itemsSummary", "");
        a.riderLat = SnapshotReaders.optDouble(doc, "riderLat");
        a.riderLng = SnapshotReaders.optDouble(doc, "riderLng");
        a.riderLocationUpdatedAt = SnapshotReaders.str(doc, "riderLocationUpdatedAt", "");
        a.paymentMethod = SnapshotReaders.str(doc, "paymentMethod", "");
        a.paymentStatus = SnapshotReaders.str(doc, "paymentStatus", "unpaid");
        a.totalPkr = SnapshotReaders.dbl(doc, "totalPkr", 0.0);
        a.status = SnapshotReaders.str(doc, "status", "assigned");
        a.assignedAt = SnapshotReaders.str(doc, "assignedAt", "");
        a.acceptedAt = SnapshotReaders.str(doc, "acceptedAt", "");
        a.arrivedRestaurantAt = SnapshotReaders.str(doc, "arrivedRestaurantAt", "");
        a.pickedUpAt = SnapshotReaders.str(doc, "pickedUpAt", "");
        a.arrivedCustomerAt = SnapshotReaders.str(doc, "arrivedCustomerAt", "");
        a.deliveredAt = SnapshotReaders.str(doc, "deliveredAt", "");
        a.failedAt = SnapshotReaders.str(doc, "failedAt", "");
        a.declinedAt = SnapshotReaders.str(doc, "declinedAt", "");
        a.failureReason = SnapshotReaders.str(doc, "failureReason", "");
        a.declineReason = SnapshotReaders.str(doc, "declineReason", "");
        a.collectedCashPkr = SnapshotReaders.optDouble(doc, "collectedCashPkr");
        a.cashMismatchNote = SnapshotReaders.str(doc, "cashMismatchNote", "");
        a.cashHandoverStatus = SnapshotReaders.str(doc, "cashHandoverStatus", "");
        a.cashCollectedAt = SnapshotReaders.str(doc, "cashCollectedAt", "");
        a.cashSubmittedAt = SnapshotReaders.str(doc, "cashSubmittedAt", "");
        a.cashReceivedAtCounterAt = SnapshotReaders.str(doc, "cashReceivedAtCounterAt", "");
        a.lastEventId = SnapshotReaders.str(doc, "lastEventId", "");
        a.updatedAt = SnapshotReaders.str(doc, "updatedAt", "");
        return a;
    }

    public boolean isTerminal() {
        return "delivered".equals(status)
                || "cancelled".equals(status)
                || "failed".equals(status)
                || "declined".equals(status);
    }

    public boolean isActive() {
        return !isTerminal();
    }

    public boolean requiresCashCollection() {
        return !"paid".equalsIgnoreCase(paymentStatus)
                && (paymentMethod.isEmpty() || paymentMethod.toLowerCase(Locale.US).contains("cash"));
    }
}
