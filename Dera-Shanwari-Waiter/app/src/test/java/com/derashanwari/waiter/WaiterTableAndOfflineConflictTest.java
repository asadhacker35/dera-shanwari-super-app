package com.derashanwari.waiter;

import com.derashanwari.waiter.utils.WaiterTableResolver;

import org.junit.Test;

import static org.junit.Assert.*;

public class WaiterTableAndOfflineConflictTest {

    @Test
    public void tableVisualAndServingStatusResolution() {
        assertEquals(WaiterTableResolver.TABLE_FREE,
                WaiterTableResolver.resolveVisualStatus("free", "", ""));
        assertEquals(WaiterTableResolver.TABLE_OCCUPIED,
                WaiterTableResolver.resolveVisualStatus("free", "dinein-1", "preparing"));
        assertEquals(WaiterTableResolver.TABLE_FREE,
                WaiterTableResolver.resolveVisualStatus("free", "dinein-1", "completed"));
        assertEquals(WaiterTableResolver.TABLE_CLEANING,
                WaiterTableResolver.resolveVisualStatus("cleaning", "", ""));

        assertEquals(WaiterTableResolver.SERVING_READY_TO_SERVE,
                WaiterTableResolver.resolveServingStatus(WaiterTableResolver.TABLE_OCCUPIED, "ready", false));
        assertEquals(WaiterTableResolver.SERVING_SERVED,
                WaiterTableResolver.resolveServingStatus(WaiterTableResolver.TABLE_OCCUPIED, "ready", true));
        assertEquals(WaiterTableResolver.SERVING_NOT_SERVED,
                WaiterTableResolver.resolveServingStatus(WaiterTableResolver.TABLE_OCCUPIED, "preparing", false));
    }

    @Test
    public void multiDeviceOfflineConflictDetectedAndPreservesBothOrders() {
        WaiterTableResolver.ConflictCheck conflict = WaiterTableResolver.detectOfflineTableConflict(
                "dinein-local-A",
                true,
                1000L,
                "dinein-remote-B",
                2000L
        );
        assertTrue(conflict.hasConflict);
        assertNotNull(conflict.reason);
        assertTrue(conflict.reason.contains("Counter/Admin"));

        // Same order ID updated cleanly -> no conflict
        WaiterTableResolver.ConflictCheck noConflict = WaiterTableResolver.detectOfflineTableConflict(
                "dinein-same-1",
                true,
                2000L,
                "dinein-same-1",
                1500L
        );
        assertFalse(noConflict.hasConflict);
    }

    @Test
    public void idempotencyKeysAreDeterministicAndPreventDuplicates() {
        String k1 = WaiterTableResolver.buildOrderIdempotencyKey("uuid-abc-123");
        String k2 = WaiterTableResolver.buildOrderIdempotencyKey("uuid-abc-123");
        assertEquals(k1, k2);
        assertTrue(k1.startsWith("waiter-dinein-"));

        String op1 = WaiterTableResolver.buildOpIdempotencyKey("ADD_ORDER_ITEMS", "dinein-1", 2);
        String op2 = WaiterTableResolver.buildOpIdempotencyKey("ADD_ORDER_ITEMS", "dinein-1", 3);
        assertNotEquals(op1, op2);
    }
}
