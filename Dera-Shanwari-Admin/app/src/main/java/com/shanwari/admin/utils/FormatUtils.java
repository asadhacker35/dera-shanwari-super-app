package com.shanwari.admin.utils;

import android.content.Context;

import com.shanwari.admin.R;

import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public final class FormatUtils {
    private static final TimeZone KARACHI_TZ = TimeZone.getTimeZone("Asia/Karachi");

    private FormatUtils() {}

    public static String formatPkr(double amount) {
        NumberFormat nf = NumberFormat.getIntegerInstance(Locale.US);
        return "PKR " + nf.format(Math.round(amount));
    }

    public static String todayKarachiKey() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        sdf.setTimeZone(KARACHI_TZ);
        return sdf.format(new Date());
    }

    public static String formatIsoShort(String iso) {
        if (iso == null || iso.trim().isEmpty()) return "-";
        try {
            String trimmed = iso.trim();
            if (trimmed.length() >= 16) {
                return trimmed.substring(5, 10) + " " + trimmed.substring(11, 16);
            }
            return trimmed;
        } catch (Exception e) {
            return iso;
        }
    }

    public static String safeText(String value, String fallback) {
        if (value == null) return fallback;
        String t = value.trim();
        return t.isEmpty() ? fallback : t;
    }

    public static String humanStatus(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "New";
        String s = raw.trim().toLowerCase(Locale.US).replace('_', ' ');
        String[] parts = s.split("\\s+");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(Character.toUpperCase(p.charAt(0))).append(p.substring(1));
        }
        return sb.toString();
    }

    /** Urdu/English resource wala status naam. Na-maloom data purani title-case shakal mein rehta hai. */
    public static String humanStatus(Context context, String raw) {
        if (context == null) return humanStatus(raw);
        if (raw == null || raw.trim().isEmpty()) return context.getString(R.string.status_new);
        switch (raw.trim().toLowerCase(Locale.US)) {
            case "new": return context.getString(R.string.status_new);
            case "pending": return context.getString(R.string.status_pending);
            case "accepted": return context.getString(R.string.status_accepted);
            case "preparing": return context.getString(R.string.status_preparing);
            case "ready": return context.getString(R.string.status_ready);
            case "dispatched": return context.getString(R.string.status_dispatched);
            case "on_the_way": return context.getString(R.string.status_on_the_way);
            case "on_way": return context.getString(R.string.status_on_way);
            case "picked_up": return context.getString(R.string.status_picked_up);
            case "out_for_delivery": return context.getString(R.string.status_out_for_delivery);
            case "delivered": return context.getString(R.string.status_delivered);
            case "completed": return context.getString(R.string.status_completed);
            case "served": return context.getString(R.string.status_served);
            case "cancelled": return context.getString(R.string.status_cancelled);
            case "canceled": return context.getString(R.string.status_canceled);
            case "confirmed": return context.getString(R.string.status_confirmed);
            case "in_kitchen": return context.getString(R.string.status_in_kitchen);
            case "delivery": return context.getString(R.string.status_delivery);
            case "dine_in": return context.getString(R.string.status_dine_in);
            case "takeaway": return context.getString(R.string.status_takeaway);
            case "pickup": return context.getString(R.string.status_pickup);
            case "walk_in": return context.getString(R.string.status_walk_in);
            case "customer_web": return context.getString(R.string.status_customer_web);
            case "in_app": return context.getString(R.string.status_in_app);
            case "counter": return context.getString(R.string.status_counter);
            case "waiter": return context.getString(R.string.status_waiter);
            case "phone": return context.getString(R.string.status_phone);
            case "whatsapp": return context.getString(R.string.status_whatsapp);
            case "unpaid": return context.getString(R.string.status_unpaid);
            case "paid": return context.getString(R.string.status_paid);
            case "partial": return context.getString(R.string.status_partial);
            case "refunded": return context.getString(R.string.status_refunded);
            case "cash_on_delivery": return context.getString(R.string.status_cash_on_delivery);
            case "cod": return context.getString(R.string.status_cod);
            default: return humanStatus(raw);
        }
    }

    public static boolean isSafeHttpUrl(String url) {
        if (url == null) return false;
        String u = url.trim().toLowerCase(Locale.US);
        return u.startsWith("https://") || u.startsWith("http://");
    }

    public static String sanitizePhone(String phone) {
        if (phone == null) return "";
        return phone.replaceAll("[^0-9+]", "");
    }
}
