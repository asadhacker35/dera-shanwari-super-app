package com.derashanwari.waiter;

import com.derashanwari.waiter.network.ApiClient;
import com.derashanwari.waiter.utils.WaiterPermissions;

import org.junit.Test;

import static org.junit.Assert.*;

public class WaiterPermissionsAndSecurityTest {

    @Test
    public void primaryOwnerAndApprovedWaiterAllowed_revokedOrCustomerBlocked() {
        assertTrue(WaiterPermissions.hasWaiterPortalAccess(
                WaiterPermissions.PRIMARY_OWNER_EMAIL, false, "", "", false));
        assertTrue(WaiterPermissions.hasWaiterPortalAccess(
                "ali@derashanwari.com", true, "waiter", "", false));
        assertTrue(WaiterPermissions.hasWaiterPortalAccess(
                "bilal@derashanwari.com", true, "", "", true));

        // Revoked / inactive waiter MUST be rejected
        assertFalse(WaiterPermissions.hasWaiterPortalAccess(
                "revoked@derashanwari.com", false, "waiter", "waiter", true));
        // Rider or customer without waiter role MUST be rejected
        assertFalse(WaiterPermissions.hasWaiterPortalAccess(
                "rider@derashanwari.com", true, "rider", "rider", false));
        assertFalse(WaiterPermissions.hasWaiterPortalAccess(
                "customer@gmail.com", true, "customer", "", false));
    }

    @Test
    public void waiterCanNeverFreeOrReleaseAnyTable() {
        assertFalse(WaiterPermissions.canWaiterFreeOrReleaseTable());
        assertFalse(WaiterPermissions.isTableUpdatePermittedForWaiter("occupied", "free", ""));
        assertFalse(WaiterPermissions.isTableUpdatePermittedForWaiter("occupied", "available", ""));
        assertFalse(WaiterPermissions.isTableUpdatePermittedForWaiter("occupied", "cleaning", ""));
        assertFalse(WaiterPermissions.isTableUpdatePermittedForWaiter("occupied", "occupied", ""));
        assertFalse(WaiterPermissions.isTableUpdatePermittedForWaiter("free", "free", ""));

        // Occupying a table with an activeOrderId IS permitted
        assertTrue(WaiterPermissions.isTableUpdatePermittedForWaiter("free", "occupied", "dinein-123"));
        assertTrue(WaiterPermissions.isTableUpdatePermittedForWaiter("occupied", "occupied", "dinein-123"));
    }

    @Test
    public void waiterCannotDeleteOrderOrEditDeliveryOrAccessFinance() {
        assertFalse(WaiterPermissions.canWaiterDeleteOrder());
        assertFalse(WaiterPermissions.canWaiterAccessFinancialData());
        assertFalse(WaiterPermissions.canWaiterAssignRiders());
        assertFalse(WaiterPermissions.canWaiterChangeProductPrices());

        // Dine-in active order allowed; delivery, completed, cancelled blocked
        assertTrue(WaiterPermissions.canWaiterModifyOrder("dine_in", "table-1", "preparing"));
        assertFalse(WaiterPermissions.canWaiterModifyOrder("delivery", "", "preparing"));
        assertFalse(WaiterPermissions.canWaiterModifyOrder("takeaway", "", "pending"));
        assertFalse(WaiterPermissions.canWaiterModifyOrder("dine_in", "table-1", "completed"));
        assertFalse(WaiterPermissions.canWaiterModifyOrder("dine_in", "table-1", "cancelled"));
    }

    @Test
    public void itemRemovalAndTableBillPermissionsEnforced() {
        // Draft unsent items can always be removed before submission
        assertTrue(WaiterPermissions.canRemoveOrderItem(true, false));
        // Sent items require explicit permission
        assertFalse(WaiterPermissions.canRemoveOrderItem(false, false));
        assertTrue(WaiterPermissions.canRemoveOrderItem(false, true));

        // Zahid hukum 29 Dec: Print Bill sirf Counter/Admin, flag true ho tab bhi Waiter band
        assertTrue(WaiterPermissions.canPrintKitchenTicket(true));
        assertFalse(WaiterPermissions.canPrintKitchenTicket(false));
        assertFalse(WaiterPermissions.canPrintTableBill(true, false));
        assertFalse(WaiterPermissions.canPrintTableBill(true, true));
        assertFalse(WaiterPermissions.canPrintTableBill(false, true));
    }

    @Test
    public void resilientApiParserHandlesEnvelopesArraysAndHtmlGatewayPages() {
        ApiClient.ApiResult wrappedOrders = ApiClient.parseApiResponse(200, "{\"ok\":true,\"orders\":[{\"id\":\"o1\"}]}");
        assertTrue(wrappedOrders.ok);
        assertNotNull(wrappedOrders.jsonArray);
        assertEquals(1, wrappedOrders.jsonArray.length());

        ApiClient.ApiResult rawArray = ApiClient.parseApiResponse(200, "[{\"id\":\"o2\"}]");
        assertTrue(rawArray.ok);
        assertNotNull(rawArray.jsonArray);
        assertEquals(1, rawArray.jsonArray.length());

        ApiClient.ApiResult htmlGateway = ApiClient.parseApiResponse(503, "<!DOCTYPE html><html><body>Cloud Run warming up</body></html>");
        assertFalse(htmlGateway.ok);
        assertTrue(htmlGateway.transientHtmlOrGateway);
    }
}
