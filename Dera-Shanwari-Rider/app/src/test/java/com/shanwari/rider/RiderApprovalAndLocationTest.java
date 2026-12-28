package com.shanwari.rider;

import com.shanwari.rider.utils.LocationNavigationUtils;
import com.shanwari.rider.utils.RiderApprovalResolver;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * JVM unit tests verifying Rider approval resolution, GPS coordinate validation,
 * navigation URI fallback, Pakistani phone normalization, and auto-stop live tracking policy.
 */
public class RiderApprovalAndLocationTest {

    @Test
    public void approvalResolver_handlesOwnerPreAuthorizedApprovedSuspendedAndPending() {
        RiderApprovalResolver.Result owner = RiderApprovalResolver.resolve(
                true, "derashanwariresturantfastfood@gmail.com", "", false, "", "", null);
        assertTrue(owner.isEffectiveApproved);
        assertFalse(owner.isSuspended);

        RiderApprovalResolver.Result preAuth = RiderApprovalResolver.resolve(
                true, "rider1@gmail.com", "pending", true, "active", "rider", null);
        assertTrue(preAuth.isGmailPreAuthorizedRider);
        assertTrue(preAuth.isEffectiveApproved);

        RiderApprovalResolver.Result preAuthRolesList = RiderApprovalResolver.resolve(
                true, "rider2@gmail.com", "", true, "active", "", Arrays.asList("waiter", "rider"));
        assertTrue(preAuthRolesList.isEffectiveApproved);

        RiderApprovalResolver.Result suspended = RiderApprovalResolver.resolve(
                true, "blocked@gmail.com", "suspended", false, "", "", Collections.emptyList());
        assertFalse(suspended.isEffectiveApproved);
        assertTrue(suspended.isSuspended);
        assertFalse(suspended.isPending);

        RiderApprovalResolver.Result pending = RiderApprovalResolver.resolve(
                true, "newrider@gmail.com", "pending", false, "", "", Collections.emptyList());
        assertFalse(pending.isEffectiveApproved);
        assertFalse(pending.isSuspended);
        assertTrue(pending.isPending);
    }

    @Test
    public void locationValidation_rejectsNullIslandAndOutOfBounds() {
        assertFalse(LocationNavigationUtils.isValidLatLng(0.0, 0.0));
        assertFalse(LocationNavigationUtils.isValidLatLng(Double.NaN, 67.0));
        assertFalse(LocationNavigationUtils.isValidLatLng(95.0, 67.0));
        assertFalse(LocationNavigationUtils.isValidLatLng(24.86, 190.0));
        assertTrue(LocationNavigationUtils.isValidLatLng(24.8607, 67.0011));
    }

    @Test
    public void navigationUri_usesCoordsWhenValidAndAddressFallbackOtherwise() {
        String withCoords = LocationNavigationUtils.buildNavigationUri(24.8607, 67.0011, "Karachi");
        assertNotNull(withCoords);
        assertTrue(withCoords.startsWith("google.navigation:q=24.860700,67.001100"));

        String withAddressOnly = LocationNavigationUtils.buildNavigationUri(Double.NaN, Double.NaN, "Block 5 Gulshan");
        assertNotNull(withAddressOnly);
        assertTrue(withAddressOnly.startsWith("google.navigation:q="));

        assertNull(LocationNavigationUtils.buildNavigationUri(0.0, 0.0, ""));
    }

    @Test
    public void phoneNormalization_andWhatsAppUrl() {
        assertEquals("03001234567", LocationNavigationUtils.normalizePkPhone("+92 300-1234567"));
        assertEquals("923001234567", LocationNavigationUtils.toWhatsAppNumber("0300-1234567"));
        String wa = LocationNavigationUtils.buildWhatsAppDeliveryUrl("03001234567", "Ali", "Kashif", "DS-99");
        assertNotNull(wa);
        assertTrue(wa.startsWith("https://wa.me/923001234567?text="));
    }

    @Test
    public void autoStopLiveSharing_stopsWhenOfflineOrNoRemainingActiveDeliveries() {
        assertFalse(LocationNavigationUtils.shouldAutoStopLiveSharing(false, 0, "delivered", false));
        assertTrue(LocationNavigationUtils.shouldAutoStopLiveSharing(true, 1, null, false));
        assertTrue(LocationNavigationUtils.shouldAutoStopLiveSharing(true, 0, "delivered", true));
        assertFalse(LocationNavigationUtils.shouldAutoStopLiveSharing(true, 2, "delivered", true));
    }
}
