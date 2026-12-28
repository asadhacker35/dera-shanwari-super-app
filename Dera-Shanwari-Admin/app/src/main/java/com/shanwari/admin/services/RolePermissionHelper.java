package com.shanwari.admin.services;

import com.shanwari.admin.BuildConfig;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Mirrors src/lib/staffRoles.ts permission keys and owner-only authorization rules.
 * Client checks improve UX only; real authorization is always enforced server-side.
 */
public final class RolePermissionHelper {
    public static final List<String> ALL_PERMISSION_KEYS = Collections.unmodifiableList(Arrays.asList(
            "readOrders",
            "acceptOrders",
            "updateOrderStatus",
            "updateOrderInfo",
            "kitchenAccess",
            "printReceipts",
            "managePos",
            "manageTables",
            "releaseTables",
            "forceFreeTable",
            "applyDiscount",
            "manageOffers",
            "manageMenu",
            "assignRiders",
            "confirmCod",
            "viewReports"
    ));

    private static final Map<String, String> PERMISSION_LABELS = new LinkedHashMap<>();

    static {
        PERMISSION_LABELS.put("readOrders", "Read Orders");
        PERMISSION_LABELS.put("acceptOrders", "Accept Orders");
        PERMISSION_LABELS.put("updateOrderStatus", "Update Order Status");
        PERMISSION_LABELS.put("updateOrderInfo", "Update Order Info");
        PERMISSION_LABELS.put("kitchenAccess", "Kitchen Display Access");
        PERMISSION_LABELS.put("printReceipts", "Print Receipts / KOT");
        PERMISSION_LABELS.put("managePos", "Manage POS");
        PERMISSION_LABELS.put("manageTables", "Manage Tables");
        PERMISSION_LABELS.put("releaseTables", "Release / Free Tables");
        PERMISSION_LABELS.put("forceFreeTable", "Force Free Table");
        PERMISSION_LABELS.put("applyDiscount", "Apply Discount");
        PERMISSION_LABELS.put("manageOffers", "Manage Offers");
        PERMISSION_LABELS.put("manageMenu", "Manage Menu");
        PERMISSION_LABELS.put("assignRiders", "Assign Riders");
        PERMISSION_LABELS.put("confirmCod", "Confirm Rider COD");
        PERMISSION_LABELS.put("viewReports", "View Financial Reports");
    }

    private RolePermissionHelper() {}

    public static String getPermissionLabel(String key) {
        String label = PERMISSION_LABELS.get(key);
        return label != null ? label : key;
    }

    public static boolean isOwnerEmail(String email) {
        if (email == null) return false;
        return email.trim().toLowerCase(Locale.US)
                .equals(BuildConfig.OWNER_EMAIL.trim().toLowerCase(Locale.US));
    }

    public static boolean canViewFinance(String role, boolean isOwner) {
        if (isOwner) return true;
        if (role == null) return false;
        String r = role.trim().toLowerCase(Locale.US);
        return r.equals("owner") || r.equals("super_admin") || r.equals("admin") || r.equals("accountant");
    }

    public static boolean canEditStaffPermissions(boolean isOwner) {
        return isOwner;
    }

    public static boolean canManageOrders(String role, boolean isOwner) {
        if (isOwner) return true;
        if (role == null) return false;
        String r = role.trim().toLowerCase(Locale.US);
        return r.equals("owner") || r.equals("super_admin") || r.equals("admin") || r.equals("manager") || r.equals("counter") || r.equals("cashier");
    }
}
