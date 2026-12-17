package com.shanwari.rider.data;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.util.Locale;

public final class DeliveryTransitionValidator {
    private DeliveryTransitionValidator() {}

    public static boolean isTerminal(@Nullable String status) {
        if (status == null) return false;
        String s = status.trim().toLowerCase(Locale.US);
        return FirebaseContract.STATUS_DELIVERED.equals(s)
                || FirebaseContract.STATUS_CANCELLED.equals(s)
                || FirebaseContract.STATUS_FAILED.equals(s)
                || FirebaseContract.STATUS_DECLINED.equals(s);
    }

    public static boolean canTransition(
            @Nullable String currentStatus,
            @Nullable String targetStatus,
            boolean acceptDeclineEnabled
    ) {
        if (currentStatus == null || targetStatus == null) return false;
        String curr = currentStatus.trim().toLowerCase(Locale.US);
        String next = targetStatus.trim().toLowerCase(Locale.US);

        if (curr.equals(next) || isTerminal(curr)) {
            return false;
        }

        if (FirebaseContract.STATUS_FAILED.equals(next)) {
            return FirebaseContract.STATUS_PICKED_UP.equals(curr)
                    || FirebaseContract.STATUS_ARRIVED_CUSTOMER.equals(curr)
                    || FirebaseContract.STATUS_ARRIVED_RESTAURANT.equals(curr)
                    || FirebaseContract.STATUS_ACCEPTED.equals(curr)
                    || FirebaseContract.STATUS_ASSIGNED.equals(curr);
        }

        switch (curr) {
            case FirebaseContract.STATUS_ASSIGNED:
                if (acceptDeclineEnabled) {
                    return FirebaseContract.STATUS_ACCEPTED.equals(next)
                            || FirebaseContract.STATUS_DECLINED.equals(next);
                }
                return FirebaseContract.STATUS_ACCEPTED.equals(next)
                        || FirebaseContract.STATUS_ARRIVED_RESTAURANT.equals(next);
            case FirebaseContract.STATUS_ACCEPTED:
                return FirebaseContract.STATUS_ARRIVED_RESTAURANT.equals(next);
            case FirebaseContract.STATUS_ARRIVED_RESTAURANT:
                return FirebaseContract.STATUS_PICKED_UP.equals(next);
            case FirebaseContract.STATUS_PICKED_UP:
                return FirebaseContract.STATUS_ARRIVED_CUSTOMER.equals(next)
                        || FirebaseContract.STATUS_DELIVERED.equals(next);
            case FirebaseContract.STATUS_ARRIVED_CUSTOMER:
                return FirebaseContract.STATUS_DELIVERED.equals(next);
            default:
                return false;
        }
    }

    @NonNull
    public static String nextPrimaryStatus(
            @Nullable String currentStatus,
            boolean acceptDeclineEnabled
    ) {
        if (currentStatus == null) return "";
        switch (currentStatus.trim().toLowerCase(Locale.US)) {
            case FirebaseContract.STATUS_ASSIGNED:
                return acceptDeclineEnabled
                        ? FirebaseContract.STATUS_ACCEPTED
                        : FirebaseContract.STATUS_ARRIVED_RESTAURANT;
            case FirebaseContract.STATUS_ACCEPTED:
                return FirebaseContract.STATUS_ARRIVED_RESTAURANT;
            case FirebaseContract.STATUS_ARRIVED_RESTAURANT:
                return FirebaseContract.STATUS_PICKED_UP;
            case FirebaseContract.STATUS_PICKED_UP:
                return FirebaseContract.STATUS_ARRIVED_CUSTOMER;
            case FirebaseContract.STATUS_ARRIVED_CUSTOMER:
                return FirebaseContract.STATUS_DELIVERED;
            default:
                return "";
        }
    }

    public static boolean isAdminConflict(@Nullable String serverStatus) {
        return FirebaseContract.STATUS_CANCELLED.equals(serverStatus)
                || FirebaseContract.STATUS_DELIVERED.equals(serverStatus);
    }
}
