package com.derashanwari.waiter.utils;

import android.content.Context;

import com.derashanwari.waiter.R;

import java.util.Locale;

/**
 * Pure Java mirror of src/lib/tableOperations.ts for Waiter table statuses,
 * serving states (not_served | ready_to_serve | served), and offline conflict detection.
 */
public final class WaiterTableResolver {

    public static final String TABLE_FREE = "free";
    public static final String TABLE_OCCUPIED = "occupied";
    public static final String TABLE_RESERVED = "reserved";
    public static final String TABLE_CLEANING = "cleaning";

    public static final String SERVING_NONE = "none";
    public static final String SERVING_NOT_SERVED = "not_served";
    public static final String SERVING_READY_TO_SERVE = "ready_to_serve";
    public static final String SERVING_SERVED = "served";

    public static final class ConflictCheck {
        public final boolean hasConflict;
        public final String reason;

        public ConflictCheck(boolean hasConflict, String reason) {
            this.hasConflict = hasConflict;
            this.reason = reason;
        }
    }

    private WaiterTableResolver() {}

    public static String resolveVisualStatus(String rawTableStatus, String activeOrderId, String activeOrderStatus) {
        if ("cleaning".equalsIgnoreCase(rawTableStatus)) {
            return TABLE_CLEANING;
        }
        boolean hasLiveOrder = activeOrderId != null && !activeOrderId.trim().isEmpty()
                && !"completed".equalsIgnoreCase(activeOrderStatus)
                && !"cancelled".equalsIgnoreCase(activeOrderStatus);
        if (hasLiveOrder || TABLE_OCCUPIED.equalsIgnoreCase(rawTableStatus)) {
            return TABLE_OCCUPIED;
        }
        if (TABLE_RESERVED.equalsIgnoreCase(rawTableStatus)) {
            return TABLE_RESERVED;
        }
        return TABLE_FREE;
    }

    public static String resolveServingStatus(String visualStatus, String orderStatus, boolean isServed) {
        if (!TABLE_OCCUPIED.equals(visualStatus) && (orderStatus == null || orderStatus.isEmpty())) {
            return SERVING_NONE;
        }
        if (isServed || "delivered".equalsIgnoreCase(orderStatus) || "completed".equalsIgnoreCase(orderStatus)) {
            return SERVING_SERVED;
        }
        if ("ready".equalsIgnoreCase(orderStatus)) {
            return SERVING_READY_TO_SERVE;
        }
        return SERVING_NOT_SERVED;
    }

    public static String humanizeServingStatus(Context context, String servingStatus) {
        if (context == null) return humanizeServingStatus(servingStatus);
        if (SERVING_SERVED.equals(servingStatus)) return context.getString(R.string.status_served);
        if (SERVING_READY_TO_SERVE.equals(servingStatus)) return context.getString(R.string.status_ready_serve_now);
        if (SERVING_NOT_SERVED.equals(servingStatus)) return context.getString(R.string.status_preparing_waiting);
        return context.getString(R.string.status_free);
    }

    public static String humanizeServingStatus(String servingStatus) {
        if (SERVING_SERVED.equals(servingStatus)) return "Served";
        if (SERVING_READY_TO_SERVE.equals(servingStatus)) return "Ready — Serve Now";
        if (SERVING_NOT_SERVED.equals(servingStatus)) return "Preparing / Waiting";
        return "Free";
    }

    /**
     * Detects multi-device offline conflicts when another Waiter or Counter modified
     * the same dining table while this Waiter device was offline.
     * Preserves both orders and flags for Counter/Admin intervention.
     */
    public static ConflictCheck detectOfflineTableConflict(
            String localActiveOrderId,
            boolean hasLocalPendingChange,
            long localUpdatedAtMs,
            String remoteActiveOrderId,
            long remoteUpdatedAtMs
    ) {
        if (!hasLocalPendingChange) {
            return new ConflictCheck(false, null);
        }
        String localId = localActiveOrderId == null ? "" : localActiveOrderId.trim();
        String remoteId = remoteActiveOrderId == null ? "" : remoteActiveOrderId.trim();

        if (!localId.isEmpty() && !remoteId.isEmpty() && !localId.equals(remoteId)) {
            return new ConflictCheck(
                    true,
                    "Another device created order " + remoteId + " on this table while you were offline. Both orders are preserved for Counter/Admin review."
            );
        }
        if (remoteUpdatedAtMs > localUpdatedAtMs && !localId.equals(remoteId)) {
            return new ConflictCheck(
                    true,
                    "Table state changed on server while this device had pending offline edits. Counter/Admin review required."
            );
        }
        return new ConflictCheck(false, null);
    }

    public static String formatTableLabel(Context context, int tableNumber, String label) {
        if (label != null && !label.trim().isEmpty()) {
            return label.trim();
        }
        if (context == null) return formatTableLabel(tableNumber, label);
        return context.getString(R.string.status_table_number, tableNumber);
    }

    public static String formatTableLabel(int tableNumber, String label) {
        if (label != null && !label.trim().isEmpty()) {
            return label.trim();
        }
        return "Table " + tableNumber;
    }

    public static String buildOrderIdempotencyKey(String localUuid) {
        return "waiter-dinein-" + (localUuid == null ? "" : localUuid.trim());
    }

    public static String buildOpIdempotencyKey(String opType, String orderId, int revision) {
        return "wop-" + opType + "-" + orderId + "-rev" + Math.max(1, revision);
    }

    public static String buildPrintDuplicateKey(String orderId, int revision, String documentType, boolean isReprint, long nonce) {
        String base = (orderId == null ? "unknown" : orderId.trim())
                + ":rev" + Math.max(1, revision)
                + ":" + (documentType == null ? "kot" : documentType.trim().toLowerCase(Locale.US));
        return isReprint ? (base + ":reprint:" + nonce) : base;
    }
}
