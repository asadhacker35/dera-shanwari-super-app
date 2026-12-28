package com.derashanwari.counter.utils;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Pure Java mirror of src/lib/staffRoles.ts and src/lib/tableOperations.ts Counter role gating.
 * Enforces Counter operational scope and strictly blocks Admin-only financial dashboards.
 */
public final class CounterPermissions {

    public static final String PRIMARY_OWNER_EMAIL = "derashanwariresturantfastfood@gmail.com";

    private static final Set<String> COUNTER_ALLOWED_ROLES = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList("owner", "admin", "manager", "cashier", "counter", "kitchen"))
    );

    private CounterPermissions() {}

    public static boolean isPrimaryOwner(String email) {
        if (email == null) return false;
        return PRIMARY_OWNER_EMAIL.equalsIgnoreCase(email.trim());
    }

    public static Set<String> parseRolesCsv(String primaryRole, String rolesCsv) {
        Set<String> roles = new HashSet<>();
        if (primaryRole != null && !primaryRole.trim().isEmpty()) {
            roles.add(primaryRole.trim().toLowerCase(Locale.US));
        }
        if (rolesCsv != null && !rolesCsv.trim().isEmpty()) {
            String[] parts = rolesCsv.split(",");
            for (String p : parts) {
                String clean = p.trim().toLowerCase(Locale.US);
                if (!clean.isEmpty()) {
                    roles.add(clean);
                }
            }
        }
        return roles;
    }

    public static boolean hasCounterPortalAccess(String email, boolean active, String primaryRole, String rolesCsv) {
        if (isPrimaryOwner(email)) {
            return true;
        }
        if (!active) {
            return false;
        }
        Set<String> roles = parseRolesCsv(primaryRole, rolesCsv);
        for (String role : roles) {
            if (COUNTER_ALLOWED_ROLES.contains(role)) {
                return true;
            }
        }
        return false;
    }

    public static boolean canReleaseTable(String email, boolean active, String primaryRole, String rolesCsv, boolean explicitCanReleaseTables) {
        if (isPrimaryOwner(email)) return true;
        if (!active) return false;
        Set<String> roles = parseRolesCsv(primaryRole, rolesCsv);
        if (roles.contains("owner") || roles.contains("admin") || roles.contains("manager")) {
            return true;
        }
        return explicitCanReleaseTables && (roles.contains("counter") || roles.contains("cashier"));
    }

    public static boolean canForceFreeTable(String email, boolean active, String primaryRole, String rolesCsv, boolean explicitCanForceFree) {
        if (isPrimaryOwner(email)) return true;
        if (!active) return false;
        Set<String> roles = parseRolesCsv(primaryRole, rolesCsv);
        if (roles.contains("owner") || roles.contains("admin") || roles.contains("manager")) {
            return true;
        }
        return explicitCanForceFree;
    }

    public static boolean canApplyDiscount(String email, boolean active, String primaryRole, String rolesCsv, boolean explicitDiscountFlag) {
        if (isPrimaryOwner(email)) return true;
        if (!active) return false;
        Set<String> roles = parseRolesCsv(primaryRole, rolesCsv);
        if (roles.contains("owner") || roles.contains("admin") || roles.contains("manager")) {
            return true;
        }
        return explicitDiscountFlag && (roles.contains("counter") || roles.contains("cashier"));
    }

    public static boolean canAssignRiders(String email, boolean active, String primaryRole, String rolesCsv, boolean explicitAssignFlag) {
        if (isPrimaryOwner(email)) return true;
        if (!active) return false;
        Set<String> roles = parseRolesCsv(primaryRole, rolesCsv);
        if (roles.contains("owner") || roles.contains("admin") || roles.contains("manager")
                || roles.contains("counter") || roles.contains("cashier")) {
            return true;
        }
        return explicitAssignFlag;
    }

    public static boolean canPrintReceipts(String email, boolean active, String primaryRole, String rolesCsv) {
        return hasCounterPortalAccess(email, active, primaryRole, rolesCsv);
    }

    /**
     * Counter App NEVER exposes Admin-only revenue reports, profit calculations,
     * expenses, khata ledgers, or staff role management.
     */
    public static boolean isAdminFinancialFeatureAllowedInCounterApp() {
        return false;
    }
}
