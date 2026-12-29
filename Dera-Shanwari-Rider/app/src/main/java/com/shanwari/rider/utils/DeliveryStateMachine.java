package com.shanwari.rider.utils;

import android.content.Context;

import com.shanwari.rider.R;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Exact Rider delivery assignment workflow rules matching existing `RiderApp.tsx`,
 * `riderDeliveryFlow.ts`, `orderStateMachine.ts`, and `server.ts`.
 */
public final class DeliveryStateMachine {
    public static final String STATUS_ASSIGNED = "assigned";
    public static final String STATUS_ACCEPTED = "accepted";
    public static final String STATUS_ARRIVED_RESTAURANT = "arrived_restaurant";
    public static final String STATUS_PICKED_UP = "picked_up";
    public static final String STATUS_ARRIVED_CUSTOMER = "arrived_customer";
    public static final String STATUS_DELIVERED = "delivered";
    public static final String STATUS_FAILED = "failed";
    public static final String STATUS_DECLINED = "declined";
    public static final String STATUS_CANCELLED = "cancelled";

    private static final Set<String> TERMINAL_STATUSES = new HashSet<>(Arrays.asList(
            STATUS_DELIVERED, STATUS_FAILED, STATUS_DECLINED, STATUS_CANCELLED
    ));

    private static final Set<String> CUSTOMER_UNLOCKED_STATUSES = new HashSet<>(Arrays.asList(
            STATUS_ACCEPTED, STATUS_ARRIVED_RESTAURANT, STATUS_PICKED_UP, STATUS_ARRIVED_CUSTOMER, STATUS_DELIVERED
    ));

    private DeliveryStateMachine() {}

    public static String normalizeStatus(String raw) {
        if (raw == null || raw.trim().isEmpty()) return STATUS_ASSIGNED;
        String s = raw.trim().toLowerCase(Locale.US);
        if ("delivery_failed".equals(s)) return STATUS_FAILED;
        if ("on_way".equals(s) || "on_the_way".equals(s) || "out_for_delivery".equals(s) || "dispatched".equals(s)) {
            return STATUS_PICKED_UP;
        }
        if ("completed".equals(s)) return STATUS_DELIVERED;
        return s;
    }

    public static boolean isTerminal(String status) {
        return TERMINAL_STATUSES.contains(normalizeStatus(status));
    }

    /**
     * Mirrors `isRiderAuthorizedForCustomerDetails`: Customer phone, address, and GPS pin
     * remain masked until the Rider accepts the assignment.
     */
    public static boolean isAuthorizedForCustomerDetails(String status) {
        return CUSTOMER_UNLOCKED_STATUSES.contains(normalizeStatus(status));
    }

    /**
     * Enforces monotonic backend transition rules and rejects mutations on already terminal
     * (delivered / cancelled / declined / failed) assignments.
     */
    public static boolean canTransition(String currentStatus, String targetStatus) {
        String from = normalizeStatus(currentStatus);
        String to = normalizeStatus(targetStatus);
        if (from.equals(to)) return false;
        if (isTerminal(from)) return false;

        switch (from) {
            case STATUS_ASSIGNED:
                return to.equals(STATUS_ACCEPTED)
                        || to.equals(STATUS_ARRIVED_RESTAURANT)
                        || to.equals(STATUS_PICKED_UP)
                        || to.equals(STATUS_DECLINED)
                        || to.equals(STATUS_FAILED);
            case STATUS_ACCEPTED:
                return to.equals(STATUS_ARRIVED_RESTAURANT)
                        || to.equals(STATUS_PICKED_UP)
                        || to.equals(STATUS_FAILED);
            case STATUS_ARRIVED_RESTAURANT:
                return to.equals(STATUS_PICKED_UP) || to.equals(STATUS_FAILED);
            case STATUS_PICKED_UP:
                return to.equals(STATUS_ARRIVED_CUSTOMER)
                        || to.equals(STATUS_DELIVERED)
                        || to.equals(STATUS_FAILED);
            case STATUS_ARRIVED_CUSTOMER:
                return to.equals(STATUS_DELIVERED) || to.equals(STATUS_FAILED);
            default:
                return false;
        }
    }

    /**
     * Maps Rider assignment milestone to the corresponding Supabase order status patch
     * (without touching financial/payment columns).
     */
    public static String mapToOrderStatus(String assignmentStatus) {
        String s = normalizeStatus(assignmentStatus);
        if (STATUS_PICKED_UP.equals(s) || STATUS_ARRIVED_CUSTOMER.equals(s)) return "dispatched";
        if (STATUS_DELIVERED.equals(s)) return "delivered";
        if (STATUS_FAILED.equals(s) || STATUS_DECLINED.equals(s)) return "ready";
        return null;
    }

    /**
     * Deterministic idempotency key per assignment + targetStatus to prevent duplicate queued writes.
     */
    public static String buildIdempotencyKey(String riderId, String assignmentId, String targetStatus) {
        return "rider_op:" + safeSegment(riderId) + ":" + safeSegment(assignmentId) + ":" + normalizeStatus(targetStatus);
    }

    private static String safeSegment(String s) {
        return s == null ? "" : s.trim().replaceAll("[^a-zA-Z0-9_-]", "_");
    }

    public static int timelineStepIndex(String status) {
        String s = normalizeStatus(status);
        if (STATUS_DELIVERED.equals(s)) return 3;
        if (STATUS_PICKED_UP.equals(s) || STATUS_ARRIVED_CUSTOMER.equals(s)) return 2;
        if (STATUS_ACCEPTED.equals(s) || STATUS_ARRIVED_RESTAURANT.equals(s)) return 1;
        return 0;
    }

    public static String humanLabel(Context context, String status) {
        if (context == null) return humanLabel(status);
        String s = normalizeStatus(status);
        switch (s) {
            case STATUS_ASSIGNED: return context.getString(R.string.status_new_assigned);
            case STATUS_ACCEPTED: return context.getString(R.string.status_accepted);
            case STATUS_ARRIVED_RESTAURANT: return context.getString(R.string.status_at_restaurant);
            case STATUS_PICKED_UP: return context.getString(R.string.status_on_the_way);
            case STATUS_ARRIVED_CUSTOMER: return context.getString(R.string.status_arrived_customer);
            case STATUS_DELIVERED: return context.getString(R.string.status_delivered);
            case STATUS_FAILED: return context.getString(R.string.status_delivery_issue);
            case STATUS_DECLINED: return context.getString(R.string.status_declined);
            case STATUS_CANCELLED: return context.getString(R.string.status_cancelled);
            default: return s.replace('_', ' ');
        }
    }

    public static String humanLabel(String status) {
        String s = normalizeStatus(status);
        switch (s) {
            case STATUS_ASSIGNED: return "New Assigned";
            case STATUS_ACCEPTED: return "Accepted";
            case STATUS_ARRIVED_RESTAURANT: return "At Restaurant";
            case STATUS_PICKED_UP: return "On The Way";
            case STATUS_ARRIVED_CUSTOMER: return "Arrived at Customer";
            case STATUS_DELIVERED: return "Delivered";
            case STATUS_FAILED: return "Delivery Issue";
            case STATUS_DECLINED: return "Declined";
            case STATUS_CANCELLED: return "Cancelled";
            default: return s.replace('_', ' ');
        }
    }
}
