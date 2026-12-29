package com.derashanwari.waiter.utils;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Pure Java Waiter Role & Security Enforcement Matrix matching src/lib/staffRoles.ts and firestore.rules.
 *
 * CRITICAL INVARIANT:
 * The Waiter app MUST NEVER free, close, or release an occupied table.
 * Table release belongs exclusively to the Counter / Admin role and is enforced BOTH here
 * AND server-side in deployed firestore.rules.
 */
public final class WaiterPermissions {

    public static final String PRIMARY_OWNER_EMAIL = "derashanwariresturantfastfood@gmail.com";

    private static final Set<String> WAITER_PORTAL_ROLES = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList("owner", "admin", "manager", "waiter"))
    );

    private WaiterPermissions() {}

    public static boolean isPrimaryOwner(String email) {
        return email != null && PRIMARY_OWNER_EMAIL.equalsIgnoreCase(email.trim());
    }

    public static Set<String> parseRolesCsv(String primaryRole, String rolesCsv) {
        Set<String> set = new HashSet<>();
        if (primaryRole != null && !primaryRole.trim().isEmpty()) {
            set.add(primaryRole.trim().toLowerCase(Locale.US));
        }
        if (rolesCsv != null && !rolesCsv.trim().isEmpty()) {
            for (String p : rolesCsv.split(",")) {
                String clean = p.trim().toLowerCase(Locale.US);
                if (!clean.isEmpty()) set.add(clean);
            }
        }
        return set;
    }

    public static boolean hasWaiterPortalAccess(
            String email,
            boolean active,
            String primaryRole,
            String rolesCsv,
            boolean approvedInWaitersCollection
    ) {
        if (isPrimaryOwner(email)) {
            return true;
        }
        if (!active) {
            return false;
        }
        if (approvedInWaitersCollection) {
            return true;
        }
        Set<String> roles = parseRolesCsv(primaryRole, rolesCsv);
        for (String r : roles) {
            if (WAITER_PORTAL_ROLES.contains(r)) {
                return true;
            }
        }
        return false;
    }

    /**
     * STRICT RULE: Waiter app NEVER frees, closes, or releases tables — online or offline.
     */
    public static boolean canWaiterFreeOrReleaseTable() {
        return false;
    }

    /**
     * STRICT RULE: Waiter app NEVER deletes orders.
     */
    public static boolean canWaiterDeleteOrder() {
        return false;
    }

    /**
     * STRICT RULE: Waiter app NEVER modifies online delivery or takeaway orders.
     */
    public static boolean canWaiterModifyOrder(String orderType, String tableId, String status) {
        if (status != null && ("completed".equalsIgnoreCase(status) || "cancelled".equalsIgnoreCase(status))) {
            return false;
        }
        boolean isDineIn = "dine_in".equalsIgnoreCase(orderType) || "dine-in".equalsIgnoreCase(orderType);
        boolean hasTable = tableId != null && !tableId.trim().isEmpty();
        return isDineIn || hasTable;
    }

    /**
     * Draft (not yet sent to kitchen) items can always be removed before submission.
     * Already-submitted items can only be removed if explicitly permitted to preserve audit trail.
     */
    public static boolean canRemoveOrderItem(boolean isUnsentDraftItem, boolean explicitRemoveSyncedAllowed) {
        return isUnsentDraftItem || explicitRemoveSyncedAllowed;
    }

    public static boolean canPrintKitchenTicket(boolean sessionActive) {
        return sessionActive;
    }

    /**
     * STRICT RULE (Zahid hukum 29 Dec): Waiter ko Print Bill / View Bill kabhi nahi,
     * sirf Counter/Admin. Koi flag (canPrintBills), role ya owner session isay nahi khol sakta.
     * Parameter sirf purani call-site signature ke liye hain, dono ignore hote hain.
     */
    public static boolean canPrintTableBill(boolean sessionActive, boolean explicitCanPrintBills) {
        return false;
    }

    public static boolean canWaiterAccessFinancialData() {
        return false;
    }

    public static boolean canWaiterAssignRiders() {
        return false;
    }

    public static boolean canWaiterChangeProductPrices() {
        return false;
    }

    /**
     * Validates that an outbound table status update from the Waiter app NEVER transitions
     * an occupied table to free/available/cleaning or clears its activeOrderId.
     */
    public static boolean isTableUpdatePermittedForWaiter(String currentStatus, String requestedStatus, String requestedActiveOrderId) {
        if (requestedStatus == null) return false;
        String req = requestedStatus.trim().toLowerCase(Locale.US);
        if ("free".equals(req) || "available".equals(req) || "cleaning".equals(req)) {
            return false;
        }
        if ("occupied".equalsIgnoreCase(currentStatus)) {
            return "occupied".equals(req)
                    && requestedActiveOrderId != null
                    && !requestedActiveOrderId.trim().isEmpty();
        }
        return "occupied".equals(req) && requestedActiveOrderId != null && !requestedActiveOrderId.trim().isEmpty();
    }
}
