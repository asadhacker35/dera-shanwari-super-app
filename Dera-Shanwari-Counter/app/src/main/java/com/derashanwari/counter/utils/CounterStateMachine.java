package com.derashanwari.counter.utils;

import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure Java mirror of src/lib/counterOperations.ts:
 * - 5-stage Counter order pipeline: new | preparing | ready | on_way | cod_unpaid | completed
 * - Monotonic non-reversing status progression
 * - Counter Takeaway / Delivery direct-to-ready stage resolution
 * - Deterministic idempotency keys & duplicate prevention
 */
public final class CounterStateMachine {

    public static final String STAGE_NEW = "new";
    public static final String STAGE_PREPARING = "preparing";
    public static final String STAGE_READY = "ready";
    public static final String STAGE_ON_WAY = "on_way";
    public static final String STAGE_COD_UNPAID = "cod_unpaid";
    public static final String STAGE_COMPLETED = "completed";
    public static final String STAGE_CANCELLED = "cancelled";

    private static final Map<String, Integer> STATUS_RANK = new HashMap<>();

    static {
        STATUS_RANK.put("pending", 1);
        STATUS_RANK.put("new", 1);
        STATUS_RANK.put("accepted", 2);
        STATUS_RANK.put("confirmed", 2);
        STATUS_RANK.put("preparing", 3);
        STATUS_RANK.put("ready", 4);
        STATUS_RANK.put("assigned", 5);
        STATUS_RANK.put("out_for_delivery", 5);
        STATUS_RANK.put("on_the_way", 5);
        STATUS_RANK.put("delivered", 6);
        STATUS_RANK.put("completed", 7);
        STATUS_RANK.put("cancelled", 99);
    }

    private CounterStateMachine() {}

    public static String normalizeStatus(String status) {
        if (status == null || status.trim().isEmpty()) {
            return "pending";
        }
        String s = status.trim().toLowerCase(Locale.US);
        if ("new".equals(s)) return "pending";
        if ("confirmed".equals(s)) return "accepted";
        if ("out_for_delivery".equals(s) || "on_way".equals(s)) return "on_the_way";
        return s;
    }

    /**
     * Mirror of resolveCounterInitialOrderStage() in counterOperations.ts:
     * Counter Takeaway & Delivery orders go straight to READY for fast counter dispatch,
     * whereas Dine-In starts at PREPARING (or ACCEPTED).
     */
    public static String resolveCounterCreatedOrderStatus(String orderType) {
        String normalized = orderType == null ? "takeaway" : orderType.trim().toLowerCase(Locale.US);
        if ("takeaway".equals(normalized) || "delivery".equals(normalized)) {
            return "ready";
        }
        return "preparing";
    }

    public static String resolvePipelineStage(String status, String paymentMethod, String paymentStatus) {
        String s = normalizeStatus(status);
        if ("cancelled".equals(s)) {
            return STAGE_CANCELLED;
        }
        if ("completed".equals(s)) {
            return STAGE_COMPLETED;
        }
        if ("delivered".equals(s)) {
            boolean isCod = "cod".equalsIgnoreCase(paymentMethod) || "cash".equalsIgnoreCase(paymentMethod);
            boolean isPaid = "paid".equalsIgnoreCase(paymentStatus) || "verified".equalsIgnoreCase(paymentStatus);
            return (isCod && !isPaid) ? STAGE_COD_UNPAID : STAGE_COMPLETED;
        }
        if ("on_the_way".equals(s) || "assigned".equals(s)) {
            return STAGE_ON_WAY;
        }
        if ("ready".equals(s)) {
            return STAGE_READY;
        }
        if ("accepted".equals(s) || "preparing".equals(s)) {
            return STAGE_PREPARING;
        }
        return STAGE_NEW;
    }

    /**
     * Prevents stale offline patches from reversing an already advanced order status.
     */
    public static boolean isValidTransition(String currentStatus, String targetStatus) {
        String cur = normalizeStatus(currentStatus);
        String next = normalizeStatus(targetStatus);
        if (cur.equals(next)) return true;
        if ("cancelled".equals(cur) || "completed".equals(cur)) return false;
        if ("cancelled".equals(next)) return true;
        int curRank = STATUS_RANK.containsKey(cur) ? STATUS_RANK.get(cur) : 1;
        int nextRank = STATUS_RANK.containsKey(next) ? STATUS_RANK.get(next) : 1;
        return nextRank >= curRank;
    }

    public static List<String> getNextAllowedStatuses(String currentStatus, String orderType) {
        String cur = normalizeStatus(currentStatus);
        boolean isDelivery = "delivery".equalsIgnoreCase(orderType);
        switch (cur) {
            case "pending":
                return Arrays.asList("accepted", "preparing", "cancelled");
            case "accepted":
                return Arrays.asList("preparing", "ready", "cancelled");
            case "preparing":
                return Arrays.asList("ready", "cancelled");
            case "ready":
                return isDelivery ? Arrays.asList("on_the_way", "completed") : Arrays.asList("completed");
            case "on_the_way":
            case "assigned":
                return Arrays.asList("delivered", "completed");
            case "delivered":
                return Arrays.asList("completed");
            default:
                return Arrays.asList();
        }
    }

    public static String buildOrderIdempotencyKey(String localUuid) {
        return "counter-order-" + (localUuid == null ? "" : localUuid.trim());
    }

    public static String buildOperationIdempotencyKey(String opType, String entityId, int revision) {
        return "op-" + opType + "-" + entityId + "-rev" + revision;
    }

    public static String buildPrintDuplicateKey(String orderId, int revision, String documentType, boolean isReprint, long reprintNonce) {
        String base = (orderId == null ? "unknown" : orderId.trim())
                + ":rev" + Math.max(1, revision)
                + ":" + (documentType == null ? "receipt" : documentType.trim().toLowerCase(Locale.US));
        if (isReprint) {
            return base + ":reprint:" + reprintNonce;
        }
        return base;
    }

    public static boolean isTerminalOrderStatus(String status) {
        String s = normalizeStatus(status);
        return "completed".equals(s) || "delivered".equals(s) || "cancelled".equals(s);
    }
}
