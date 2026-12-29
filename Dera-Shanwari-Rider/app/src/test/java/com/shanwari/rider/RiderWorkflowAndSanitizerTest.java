package com.shanwari.rider;

import com.shanwari.rider.utils.DeliveryStateMachine;
import com.shanwari.rider.utils.RiderDataSanitizer;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * JVM unit tests verifying Rider delivery workflow transitions, customer privacy gating,
 * deterministic idempotency keys, and strict financial/secret field stripping.
 */
public class RiderWorkflowAndSanitizerTest {

    @Test
    public void privacyGate_masksCustomerDetailsUntilAccepted() {
        assertFalse(DeliveryStateMachine.isAuthorizedForCustomerDetails("assigned"));
        assertFalse(DeliveryStateMachine.isAuthorizedForCustomerDetails("declined"));
        assertFalse(DeliveryStateMachine.isAuthorizedForCustomerDetails("cancelled"));

        assertTrue(DeliveryStateMachine.isAuthorizedForCustomerDetails("accepted"));
        assertTrue(DeliveryStateMachine.isAuthorizedForCustomerDetails("arrived_restaurant"));
        assertTrue(DeliveryStateMachine.isAuthorizedForCustomerDetails("picked_up"));
        assertTrue(DeliveryStateMachine.isAuthorizedForCustomerDetails("arrived_customer"));
        assertTrue(DeliveryStateMachine.isAuthorizedForCustomerDetails("delivered"));
    }

    @Test
    public void monotonicTransitions_rejectBackwardAndTerminalMutations() {
        assertTrue(DeliveryStateMachine.canTransition("assigned", "accepted"));
        assertTrue(DeliveryStateMachine.canTransition("assigned", "declined"));
        assertTrue(DeliveryStateMachine.canTransition("accepted", "arrived_restaurant"));
        assertTrue(DeliveryStateMachine.canTransition("accepted", "picked_up"));
        assertTrue(DeliveryStateMachine.canTransition("picked_up", "arrived_customer"));
        assertTrue(DeliveryStateMachine.canTransition("picked_up", "delivered"));
        assertTrue(DeliveryStateMachine.canTransition("arrived_customer", "delivered"));
        assertTrue(DeliveryStateMachine.canTransition("picked_up", "failed"));

        // Invalid backward or terminal transitions
        assertFalse(DeliveryStateMachine.canTransition("picked_up", "assigned"));
        assertFalse(DeliveryStateMachine.canTransition("delivered", "picked_up"));
        assertFalse(DeliveryStateMachine.canTransition("delivered", "failed"));
        assertFalse(DeliveryStateMachine.canTransition("cancelled", "accepted"));
        assertFalse(DeliveryStateMachine.canTransition("declined", "accepted"));
        assertFalse(DeliveryStateMachine.canTransition("assigned", "delivered"));
    }

    @Test
    public void orderStatusMapping_matchesBackendContract() {
        assertNull(DeliveryStateMachine.mapToOrderStatus("accepted"));
        assertEquals("dispatched", DeliveryStateMachine.mapToOrderStatus("picked_up"));
        assertEquals("dispatched", DeliveryStateMachine.mapToOrderStatus("arrived_customer"));
        assertEquals("delivered", DeliveryStateMachine.mapToOrderStatus("delivered"));
        assertEquals("ready", DeliveryStateMachine.mapToOrderStatus("declined"));
        assertEquals("ready", DeliveryStateMachine.mapToOrderStatus("failed"));
    }

    @Test
    public void idempotencyKey_isDeterministicPerRiderAssignmentAndTarget() {
        String k1 = DeliveryStateMachine.buildIdempotencyKey("rider_1", "asgn_42", "picked_up");
        String k2 = DeliveryStateMachine.buildIdempotencyKey("rider_1", "asgn_42", "out_for_delivery");
        assertEquals(k1, k2);
        assertTrue(k1.contains("rider_1"));
        assertTrue(k1.contains("asgn_42"));
    }

    @Test
    public void sanitizer_stripsAllFinancialAndSecretFieldsRecursively() throws Exception {
        JSONObject raw = new JSONObject();
        raw.put("id", "asgn_100");
        raw.put("order_number", "DS-1001");
        raw.put("customer_name", "Bilal Khan");
        raw.put("delivery_address", "House 12, Gulshan Block 5");
        raw.put("total_pkr", 2850);
        raw.put("subtotal_pkr", 2700);
        raw.put("delivery_fee", 150);
        raw.put("payment_method", "cod");
        raw.put("payment_status", "unpaid");
        raw.put("cod_expected", 2850);
        raw.put("payment_proof_url", "https://example.com/proof.jpg");
        raw.put("service_role", "secret_key_should_never_exist");

        JSONArray items = new JSONArray();
        JSONObject item = new JSONObject();
        item.put("name", "Chicken Shinwari Karahi");
        item.put("quantity", 2);
        item.put("unit_price", 1350);
        item.put("line_total", 2700);
        items.put(item);
        raw.put("items", items);

        JSONObject clean = RiderDataSanitizer.stripFinancialAndSecretFields(raw);

        assertEquals("asgn_100", clean.getString("id"));
        assertEquals("Bilal Khan", clean.getString("customer_name"));
        assertFalse(clean.has("total_pkr"));
        assertFalse(clean.has("subtotal_pkr"));
        assertFalse(clean.has("delivery_fee"));
        assertFalse(clean.has("payment_method"));
        assertFalse(clean.has("payment_status"));
        assertFalse(clean.has("cod_expected"));
        assertFalse(clean.has("payment_proof_url"));
        assertFalse(clean.has("service_role"));

        JSONObject cleanItem = clean.getJSONArray("items").getJSONObject(0);
        assertEquals("Chicken Shinwari Karahi", cleanItem.getString("name"));
        assertEquals(2, cleanItem.getInt("quantity"));
        assertFalse(cleanItem.has("unit_price"));
        assertFalse(cleanItem.has("line_total"));
    }

    @Test
    public void sanitizer_stripsCurrencyFromNotificationText() {
        String cleaned = RiderDataSanitizer.sanitizeNotificationText("Order #501 assigned — collect Rs. 2,450 COD");
        assertFalse(cleaned.contains("2,450"));
        assertTrue(cleaned.contains("Order #501"));
    }

    @Test
    public void sanitizer_keepsOnlyRemainingCodNeverTotalSale() throws Exception {
        JSONObject raw = new JSONObject();
        raw.put("id", "asgn_200");
        raw.put("codDuePkr", 800);
        raw.put("remainingBalancePkr", 800);
        raw.put("totalPkr", 2000);
        raw.put("paidPkr", 1200);
        raw.put("paymentStatus", "partial");

        JSONObject clean = RiderDataSanitizer.stripFinancialAndSecretFields(raw);

        // Sirf baqi COD guzarta hai, total sale aur paid kabhi nahi.
        assertEquals(800, clean.getInt("codDuePkr"));
        assertEquals(800, clean.getInt("remainingBalancePkr"));
        assertFalse(clean.has("totalPkr"));
        assertFalse(clean.has("paidPkr"));
        assertFalse(clean.has("paymentStatus"));
    }
}
