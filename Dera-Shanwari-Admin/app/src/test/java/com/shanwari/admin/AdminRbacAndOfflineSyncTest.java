package com.shanwari.admin;

import com.shanwari.admin.notifications.AdminMessagingService;
import com.shanwari.admin.services.OrderStateMachine;
import com.shanwari.admin.services.RolePermissionHelper;

import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class AdminRbacAndOfflineSyncTest {

    @Test
    public void ownerEmailCheckAndAdminRoleBoundariesHold() {
        assertTrue(RolePermissionHelper.isOwnerEmail("derashanwariresturantfastfood@gmail.com"));
        assertTrue(RolePermissionHelper.isOwnerEmail("DERASHANWARIRESTURANTFASTFOOD@GMAIL.COM"));
        assertFalse(RolePermissionHelper.isOwnerEmail("cashier@example.com"));
        assertFalse(RolePermissionHelper.isOwnerEmail("rider@example.com"));
        assertFalse(RolePermissionHelper.isOwnerEmail(""));
    }

    @Test
    public void fcmRegisterPayloadMatchesServerContract() {
        JSONObject payload = AdminMessagingService.buildRegisterPayload("fcm_abc_1234567890", "admin_dev_001");
        assertEquals("fcm_abc_1234567890", payload.optString("fcmToken"));
        assertEquals("admin_dev_001", payload.optString("deviceId"));
        assertEquals("admin", payload.optString("portal"));
        assertEquals("android_native", payload.optString("platform"));
        assertTrue(payload.optBoolean("enabled", false));
    }

    @Test
    public void adminOrderStateMachineAllowsValidTransitionsAndOwnerOnlyCancel() {
        assertTrue(OrderStateMachine.getNextAuthorizedStatuses("new", false).contains("accepted"));
        assertTrue(OrderStateMachine.getNextAuthorizedStatuses("accepted", false).contains("preparing"));
        assertTrue(OrderStateMachine.getNextAuthorizedStatuses("preparing", false).contains("ready"));
        assertFalse(OrderStateMachine.getNextAuthorizedStatuses("pending", false).contains("cancelled"));
        assertTrue(OrderStateMachine.getNextAuthorizedStatuses("pending", true).contains("cancelled"));
        assertTrue(OrderStateMachine.getNextAuthorizedStatuses("cancelled", true).isEmpty());
        assertEquals("dispatched", OrderStateMachine.normalizeStatus("on_the_way"));
    }
}
