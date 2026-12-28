package com.shanwari.rider.utils;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public final class FormatUtils {
    private static final TimeZone KARACHI_TZ = TimeZone.getTimeZone("Asia/Karachi");

    private FormatUtils() {}

    public static String nowIsoUtc() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    public static String formatKarachiShort(String iso) {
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

    public static String formatTimestampMs(long ms) {
        if (ms <= 0L) return "-";
        SimpleDateFormat sdf = new SimpleDateFormat("dd MMM, hh:mm a", Locale.US);
        sdf.setTimeZone(KARACHI_TZ);
        return sdf.format(new Date(ms));
    }

    public static String safeText(String value, String fallback) {
        if (value == null) return fallback;
        String t = value.trim();
        return t.isEmpty() ? fallback : t;
    }

    public static boolean isSafeHttpsUrl(String url) {
        if (url == null) return false;
        return url.trim().toLowerCase(Locale.US).startsWith("https://");
    }
}
