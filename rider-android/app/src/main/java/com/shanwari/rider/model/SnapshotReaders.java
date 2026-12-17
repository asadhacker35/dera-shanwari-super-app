package com.shanwari.rider.model;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.Timestamp;
import com.google.firebase.firestore.DocumentSnapshot;

import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;

public final class SnapshotReaders {
    private SnapshotReaders() {}

    @NonNull
    public static String str(@NonNull DocumentSnapshot doc, @NonNull String key, @NonNull String fallback) {
        try {
            Object v = doc.get(key);
            if (v == null) return fallback;
            if (v instanceof String) return (String) v;
            if (v instanceof Timestamp) {
                SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
                return fmt.format(((Timestamp) v).toDate());
            }
            return String.valueOf(v);
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    @Nullable
    public static Double optDouble(@NonNull DocumentSnapshot doc, @NonNull String key) {
        try {
            Object v = doc.get(key);
            if (v instanceof Number) return ((Number) v).doubleValue();
            if (v instanceof String) {
                String s = ((String) v).trim();
                if (!s.isEmpty()) return Double.parseDouble(s);
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    public static double dbl(@NonNull DocumentSnapshot doc, @NonNull String key, double fallback) {
        Double v = optDouble(doc, key);
        return v != null ? v : fallback;
    }

    public static long lng(@NonNull DocumentSnapshot doc, @NonNull String key, long fallback) {
        try {
            Object v = doc.get(key);
            if (v instanceof Number) return ((Number) v).longValue();
            if (v instanceof String) {
                String s = ((String) v).trim();
                if (!s.isEmpty()) return Long.parseLong(s);
            }
        } catch (Throwable ignored) {
        }
        return fallback;
    }

    public static boolean bool(@NonNull DocumentSnapshot doc, @NonNull String key, boolean fallback) {
        try {
            Object v = doc.get(key);
            if (v instanceof Boolean) return (Boolean) v;
            if (v instanceof String) return Boolean.parseBoolean(((String) v).trim());
            if (v instanceof Number) return ((Number) v).intValue() != 0;
        } catch (Throwable ignored) {
        }
        return fallback;
    }
}
