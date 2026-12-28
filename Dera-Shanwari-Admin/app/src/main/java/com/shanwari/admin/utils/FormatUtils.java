package com.shanwari.admin.utils;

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
