package com.derashanwari.counter.utils;

import java.util.Locale;

/**
 * Pure Java mirror of src/lib/tableOperations.ts:
 * - Resolves effective table state from active order & table record
 * - Detects multi-device offline concurrency conflicts without silently discarding data
 */
public final class TableStateResolver {

    public static final String TABLE_AVAILABLE = "available";
    public static final String TABLE_OCCUPIED = "occupied";
    public static final String TABLE_RESERVED = "reserved";
    public static final String TABLE_CLEANING = "cleaning";

    public static final class ConflictCheckResult {
        public final boolean hasConflict;
        public final String reason;

        public ConflictCheckResult(boolean hasConflict, String reason) {
            this.hasConflict = hasConflict;
            this.reason = reason;
        }
    }

    private TableStateResolver() {}

    public static String resolveEffectiveStatus(String rawTableStatus, String activeOrderId, String activeOrderStatus) {
        if (activeOrderId != null && !activeOrderId.trim().isEmpty()
                && !CounterStateMachine.isTerminalOrderStatus(activeOrderStatus)) {
            return TABLE_OCCUPIED;
        }
        if (rawTableStatus == null || rawTableStatus.trim().isEmpty()) {
            return TABLE_AVAILABLE;
        }
        String s = rawTableStatus.trim().toLowerCase(Locale.US);
        if (TABLE_OCCUPIED.equals(s) || TABLE_RESERVED.equals(s) || TABLE_CLEANING.equals(s)) {
            return s;
        }
        return TABLE_AVAILABLE;
    }

    /**
     * Detects when two Counter/Waiter devices simultaneously open or modify the same table offline.
     * Instead of silently dropping either order, surfaces an explicit conflict alert for Counter review.
     */
    public static ConflictCheckResult detectTableConflict(
            String localActiveOrderId,
            boolean hasLocalPendingChange,
            long localUpdatedAtMs,
            String remoteActiveOrderId,
            long remoteUpdatedAtMs
    ) {
        if (!hasLocalPendingChange) {
            return new ConflictCheckResult(false, null);
        }
        String localId = localActiveOrderId == null ? "" : localActiveOrderId.trim();
        String remoteId = remoteActiveOrderId == null ? "" : remoteActiveOrderId.trim();

        if (!localId.isEmpty() && !remoteId.isEmpty() && !localId.equals(remoteId)) {
            return new ConflictCheckResult(
                    true,
                    "Another device opened a different order (" + remoteId + ") on this table while offline. Both orders are preserved for Counter review."
            );
        }
        if (remoteUpdatedAtMs > localUpdatedAtMs && !remoteId.equals(localId)) {
            return new ConflictCheckResult(
                    true,
                    "Table status changed on the server while this device had unsynced local table updates."
            );
        }
        return new ConflictCheckResult(false, null);
    }

    public static String formatTableDisplayLabel(int tableNumber, String label) {
        if (label != null && !label.trim().isEmpty()) {
            return label.trim();
        }
        return "Table " + tableNumber;
    }
}
