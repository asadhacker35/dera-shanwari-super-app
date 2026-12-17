package com.shanwari.rider.data;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public final class TimeUtils {
    private static final TimeZone TZ_KARACHI = TimeZone.getTimeZone("Asia/Karachi");

    private TimeUtils() {}

    @NonNull
    public static String nowIsoUtc() {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date());
    }

    public static long parseIsoMillis(@Nullable String iso) {
        if (iso == null || iso.trim().isEmpty()) return -1L;
        String[] patterns = {
                "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "yyyy-MM-dd'T'HH:mm:ss"
        };
        for (String p : patterns) {
            try {
                SimpleDateFormat fmt = new SimpleDateFormat(p, Locale.US);
                fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
                Date d = fmt.parse(iso.trim());
                if (d != null) return d.getTime();
            } catch (ParseException ignored) {}
        }
        return -1L;
    }

    @NonNull
    public static String formatKarachiShort(@Nullable String iso) {
        long ms = parseIsoMillis(iso);
        if (ms <= 0) return "--";
        SimpleDateFormat fmt = new SimpleDateFormat("dd MMM, hh:mm a", Locale.US);
        fmt.setTimeZone(TZ_KARACHI);
        return fmt.format(new Date(ms));
    }

    @NonNull
    public static String formatDurationMinutes(@Nullable String startIso, @Nullable String endIso) {
        long s = parseIsoMillis(startIso);
        long e = parseIsoMillis(endIso);
        if (s <= 0 || e <= s) return "--";
        long mins = Math.max(1L, (e - s) / 60000L);
        return mins + " min";
    }

    public static boolean isWithinDaysKarachi(@Nullable String iso, int days) {
        long ms = parseIsoMillis(iso);
        if (ms <= 0) return false;
        Calendar cal = Calendar.getInstance(TZ_KARACHI);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (days > 1) {
            cal.add(Calendar.DAY_OF_YEAR, -(days - 1));
        }
        return ms >= cal.getTimeInMillis();
    }
}
