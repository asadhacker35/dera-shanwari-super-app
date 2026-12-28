package com.derashanwari.counter;

import com.derashanwari.counter.network.ApiClient;
import com.derashanwari.counter.utils.CounterPermissions;
import com.derashanwari.counter.utils.CounterStateMachine;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class CounterWorkflowAndPermissionsTest {

    @Test
    public void counterRoleAuthorizationAndRevocation() {
        assertTrue(CounterPermissions.hasCounterPortalAccess(
                "derashanwariresturantfastfood@gmail.com", true, "owner", "owner"));
        assertTrue(CounterPermissions.hasCounterPortalAccess(
                "cashier1@derashanwari.com", true, "counter", "counter,cashier"));
        assertFalse("Inactive or revoked staff must be blocked",
                CounterPermissions.hasCounterPortalAccess("cashier1@derashanwari.com", false, "counter", "counter"));
        assertFalse("Rider-only staff must be blocked from Counter portal",
                CounterPermissions.hasCounterPortalAccess("rider1@derashanwari.com", true, "rider", "rider"));
        assertFalse("Admin-only financial dashboards must never be exposed in Counter app",
                CounterPermissions.isAdminFinancialFeatureAllowedInCounterApp());
    }

    @Test
    public void tableReleasePermissionEnforced() {
        assertTrue(CounterPermissions.canReleaseTable("mgr@dera.com", true, "manager", "manager", false));
        assertFalse(CounterPermissions.canReleaseTable("counter@dera.com", true, "counter", "counter", false));
        assertTrue(CounterPermissions.canReleaseTable("counter@dera.com", true, "counter", "counter", true));
    }

    @Test
    public void counterOrderPipelineAndMonotonicTransitions() {
        assertEquals("ready", CounterStateMachine.resolveCounterCreatedOrderStatus("takeaway"));
        assertEquals("ready", CounterStateMachine.resolveCounterCreatedOrderStatus("delivery"));
        assertEquals("preparing", CounterStateMachine.resolveCounterCreatedOrderStatus("dine_in"));

        assertTrue(CounterStateMachine.isValidTransition("pending", "accepted"));
        assertTrue(CounterStateMachine.isValidTransition("preparing", "ready"));
        assertFalse("Must never reverse order from ready back to pending",
                CounterStateMachine.isValidTransition("ready", "pending"));
        assertFalse("Must never modify completed order",
                CounterStateMachine.isValidTransition("completed", "preparing"));

        assertEquals(CounterStateMachine.STAGE_COD_UNPAID,
                CounterStateMachine.resolvePipelineStage("delivered", "cod", "unpaid"));
        assertEquals(CounterStateMachine.STAGE_COMPLETED,
                CounterStateMachine.resolvePipelineStage("delivered", "cod", "paid"));
    }

    @Test
    public void apiClientParsesEnvelopeRawArrayAndHtmlSafely() {
        ApiClient.ApiResult envelope = ApiClient.parseApiResponse(
                200, "application/json", "{\"ok\":true,\"orders\":[{\"id\":\"ord-1\"}]}");
        assertTrue(envelope.ok);
        assertNotNull(envelope.jsonArray);
        assertEquals(1, envelope.jsonArray.length());

        ApiClient.ApiResult rawArr = ApiClient.parseApiResponse(
                200, "application/json", "[{\"id\":\"ord-2\"},{\"id\":\"ord-3\"}]");
        assertTrue(rawArr.ok);
        assertNotNull(rawArr.jsonArray);
        assertEquals(2, rawArr.jsonArray.length());

        ApiClient.ApiResult html = ApiClient.parseApiResponse(
                200, "text/html", "<!DOCTYPE html><html><body>Login</body></html>");
        assertFalse(html.ok);
        assertTrue(html.isHtmlInterstitial);
    }
}
