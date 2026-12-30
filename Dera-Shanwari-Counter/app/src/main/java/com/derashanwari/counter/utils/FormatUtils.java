package com.derashanwari.counter.utils;

import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;

public final class FormatUtils {

    private static final TimeZone PKT_ZONE = TimeZone.getTimeZone("Asia/Karachi");

    private FormatUtils() {}

    public static String newUuid() {
        return UUID.randomUUID().toString();
    }

    public static String nowIso() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    public static String generateLocalOrderNumber(long timestampMs) {
        SimpleDateFormat sdf = new SimpleDateFormat("HHmmss", Locale.US);
        sdf.setTimeZone(PKT_ZONE);
        String suffix = sdf.format(new Date(timestampMs));
        return "DS-C" + suffix;
    }

    public static String formatPkr(double amount) {
        NumberFormat nf = NumberFormat.getIntegerInstance(Locale.US);
        return "Rs " + nf.format(Math.round(Math.max(0, amount)));
    }

    public static String formatShortTime(long timestampMs) {
        if (timestampMs <= 0) return "--";
        SimpleDateFormat sdf = new SimpleDateFormat("hh:mm a", Locale.US);
        sdf.setTimeZone(PKT_ZONE);
        return sdf.format(new Date(timestampMs));
    }

    public static String formatDateTime(long timestampMs) {
        if (timestampMs <= 0) return "--";
        SimpleDateFormat sdf = new SimpleDateFormat("dd MMM, hh:mm a", Locale.US);
        sdf.setTimeZone(PKT_ZONE);
        return sdf.format(new Date(timestampMs));
    }

    public static String humanizeStatus(String status) {
        if (status == null || status.trim().isEmpty()) return "Pending";
        switch (status.trim().toLowerCase(Locale.US)) {
            case "pending": return "New Order";
            case "accepted": return "Accepted";
            case "preparing": return "Preparing";
            case "ready": return "Ready";
            case "assigned":
            case "on_the_way":
            case "out_for_delivery": return "On the Way";
            case "delivered": return "Delivered";
            case "completed": return "Completed";
            case "cancelled": return "Cancelled";
            default: return status;
        }
    }

    public static String humanizeSyncState(String syncState) {
        if (syncState == null) return "Saved on device";
        switch (syncState.trim().toUpperCase(Locale.US)) {
            case "SAVED_LOCAL": return "Saved on device";
            case "WAITING_SYNC": return "Waiting for sync";
            case "SYNCING": return "Synchronizing";
            case "SYNCED": return "Synced";
            case "FAILED": return "Failed";
            case "CONFLICT": return "Conflict requires attention";
            default: return syncState;
        }
    }

    public static String humanizePrintStatus(String status) {
        if (status == null) return "Pending";
        switch (status.trim().toUpperCase(Locale.US)) {
            case "PENDING": return "Queued";
            case "PRINTING": return "Printing";
            case "SUBMITTED_TO_RAWBT": return "Submitted to RawBT";
            case "COMPLETED": return "Completed";
            case "FAILED": return "Failed";
            case "NEEDS_MANUAL_RETRY": return "Needs Manual Retry";
            default: return status;
        }
    }

    public static boolean isPrivateLanIpv4(String host) {
        if (host == null) return false;
        String clean = host.trim();
        if ("localhost".equalsIgnoreCase(clean) || "127.0.0.1".equals(clean)) return true;
        String[] parts = clean.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false;
            return a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
        } catch (NumberFormatException e) {
            return false;
        }
    }
}
