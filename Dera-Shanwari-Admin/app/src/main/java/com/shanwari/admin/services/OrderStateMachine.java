package com.shanwari.admin.services;

import android.content.Context;

import com.shanwari.admin.R;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Mirrors canonical lowercase order lifecycle enforced by backend /api/supabase/orders/:id/transition.
 */
public final class OrderStateMachine {
    private OrderStateMachine() {}

    public static String normalizeStatus(String raw) {
        if (raw == null) return "pending";
        String s = raw.trim().toLowerCase(Locale.US);
        switch (s) {
            case "new":
            case "pending":
                return "pending";
            case "accepted":
            case "confirmed":
                return "accepted";
            case "preparing":
            case "in_kitchen":
                return "preparing";
            case "ready":
                return "ready";
            case "dispatched":
            case "on_the_way":
            case "on_way":
            case "picked_up":
            case "out_for_delivery":
                return "dispatched";
            case "delivered":
                return "delivered";
            case "completed":
            case "served":
                return "completed";
            case "cancelled":
            case "canceled":
                return "cancelled";
            default:
                return "pending";
        }
    }

    public static List<String> getNextAuthorizedStatuses(String currentStatus, boolean isOwner) {
        String s = normalizeStatus(currentStatus);
        switch (s) {
            case "pending":
                return isOwner ? Arrays.asList("accepted", "preparing", "cancelled") : Arrays.asList("accepted", "preparing");
            case "accepted":
                return isOwner ? Arrays.asList("preparing", "ready", "cancelled") : Arrays.asList("preparing", "ready");
            case "preparing":
                return isOwner ? Arrays.asList("ready", "cancelled") : Collections.singletonList("ready");
            case "ready":
                return isOwner ? Arrays.asList("dispatched", "completed", "cancelled") : Arrays.asList("dispatched", "completed");
            case "dispatched":
                return isOwner ? Arrays.asList("delivered", "completed", "cancelled") : Arrays.asList("delivered", "completed");
            case "delivered":
                return Collections.singletonList("completed");
            default:
                return Collections.emptyList();
        }
    }

    public static String getActionLabel(Context context, String targetStatus) {
        if (context == null) return getActionLabel(targetStatus);
        switch (normalizeStatus(targetStatus)) {
            case "accepted": return context.getString(R.string.action_accept_order);
            case "preparing": return context.getString(R.string.action_start_preparing);
            case "ready": return context.getString(R.string.action_mark_ready);
            case "dispatched": return context.getString(R.string.action_dispatch_on_way);
            case "delivered": return context.getString(R.string.action_mark_delivered);
            case "completed": return context.getString(R.string.action_complete_order);
            case "cancelled": return context.getString(R.string.action_cancel_order);
            default: return targetStatus;
        }
    }

    public static String getActionLabel(String targetStatus) {
        switch (normalizeStatus(targetStatus)) {
            case "accepted": return "Accept Order";
            case "preparing": return "Start Preparing";
            case "ready": return "Mark Ready";
            case "dispatched": return "Dispatch / On Way";
            case "delivered": return "Mark Delivered";
            case "completed": return "Complete Order";
            case "cancelled": return "Cancel Order";
            default: return targetStatus;
        }
    }
}
