package com.shanwari.rider;

import com.shanwari.rider.data.DeliveryTransitionValidator;
import com.shanwari.rider.data.FirebaseContract;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class DeliveryTransitionValidatorTest {

    @Test
    public void fullWorkflowWithAcceptDeclineEnabled() {
        assertTrue(DeliveryTransitionValidator.canTransition("assigned", "accepted", true));
        assertTrue(DeliveryTransitionValidator.canTransition("assigned", "declined", true));
        assertTrue(DeliveryTransitionValidator.canTransition("accepted", "arrived_restaurant", true));
        assertTrue(DeliveryTransitionValidator.canTransition("arrived_restaurant", "picked_up", true));
        assertTrue(DeliveryTransitionValidator.canTransition("picked_up", "arrived_customer", true));
        assertTrue(DeliveryTransitionValidator.canTransition("arrived_customer", "delivered", true));
    }

    @Test
    public void preventsDuplicateAndTerminalTransitions() {
        assertFalse(DeliveryTransitionValidator.canTransition("picked_up", "picked_up", false));
        assertFalse(DeliveryTransitionValidator.canTransition("delivered", "picked_up", false));
        assertFalse(DeliveryTransitionValidator.canTransition("cancelled", "delivered", false));
        assertFalse(DeliveryTransitionValidator.canTransition("declined", "accepted", true));
    }

    @Test
    public void adminConflictDetectsCancelledOrDelivered() {
        assertTrue(DeliveryTransitionValidator.isAdminConflict(FirebaseContract.STATUS_CANCELLED));
        assertTrue(DeliveryTransitionValidator.isAdminConflict(FirebaseContract.STATUS_DELIVERED));
        assertFalse(DeliveryTransitionValidator.isAdminConflict(FirebaseContract.STATUS_PICKED_UP));
    }

    @Test
    public void nextPrimaryStatusProgressionRespectsPolicy() {
        assertEquals("accepted", DeliveryTransitionValidator.nextPrimaryStatus("assigned", true));
        assertEquals("arrived_restaurant", DeliveryTransitionValidator.nextPrimaryStatus("assigned", false));
        assertEquals("picked_up", DeliveryTransitionValidator.nextPrimaryStatus("arrived_restaurant", false));
        assertEquals("arrived_customer", DeliveryTransitionValidator.nextPrimaryStatus("picked_up", false));
        assertEquals("delivered", DeliveryTransitionValidator.nextPrimaryStatus("arrived_customer", false));
        assertEquals("", DeliveryTransitionValidator.nextPrimaryStatus("delivered", false));
    }
}
