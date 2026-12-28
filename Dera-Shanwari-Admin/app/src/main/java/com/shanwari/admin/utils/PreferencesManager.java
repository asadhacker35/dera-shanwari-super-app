package com.shanwari.admin.utils;

import android.content.Context;
import android.content.SharedPreferences;

import com.shanwari.admin.BuildConfig;

import java.util.UUID;

/**
 * Stores non-sensitive UI preferences, device ID, FCM dedupe cache, and menu sync timestamp.
 */
public final class PreferencesManager {
    private static final String PREF_NAME = "dera_admin_prefs";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_NOTIF_ENABLED = "notif_enabled";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_LAST_MENU_SYNC_MS = "last_menu_sync_ms";
    private static final String KEY_SEEN_EVENT_IDS = "seen_fcm_event_ids";

    private PreferencesManager() {}

    public static String getApiBaseUrl(Context context) {
        SharedPreferences sp = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        String saved = sp.getString(KEY_API_BASE_URL, "");
        if (saved != null && FormatUtils.isSafeHttpUrl(saved)) {
            return saved.replaceAll("/+$", "");
        }
        return BuildConfig.DEFAULT_API_BASE_URL.replaceAll("/+$", "");
    }

    public static void setApiBaseUrl(Context context, String url) {
        String clean = url == null ? "" : url.trim().replaceAll("/+$", "");
        if (!clean.isEmpty() && !clean.toLowerCase().startsWith("https://")) {
            return; // Enforce HTTPS-only backend endpoint
        }
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_API_BASE_URL, clean)
                .apply();
    }

    public static boolean isNotificationsEnabled(Context context) {
        return context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_NOTIF_ENABLED, true);
    }

    public static void setNotificationsEnabled(Context context, boolean enabled) {
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_NOTIF_ENABLED, enabled)
                .apply();
    }

    public static String getOrCreateDeviceId(Context context) {
        SharedPreferences sp = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        String id = sp.getString(KEY_DEVICE_ID, "");
        if (id == null || id.trim().length() < 8) {
            id = "admin_" + UUID.randomUUID().toString();
            sp.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public static long getLastMenuSyncMs(Context context) {
        return context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                .getLong(KEY_LAST_MENU_SYNC_MS, 0L);
    }

    public static void setLastMenuSyncMs(Context context, long ts) {
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                .edit()
                .putLong(KEY_LAST_MENU_SYNC_MS, ts)
                .apply();
    }

    /** Returns true if this eventId is new and records it; false if already seen (dedupe). */
    public static synchronized boolean markEventIdSeenIfNew(Context context, String eventId) {
        if (eventId == null || eventId.trim().isEmpty()) return true;
        String clean = eventId.trim();
        SharedPreferences sp = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        String raw = sp.getString(KEY_SEEN_EVENT_IDS, "");
        String[] parts = raw == null || raw.isEmpty() ? new String[0] : raw.split(",");
        for (String p : parts) {
            if (clean.equals(p)) return false;
        }
        StringBuilder sb = new StringBuilder(clean);
        int max = Math.min(parts.length, 49);
        for (int i = 0; i < max; i++) {
            sb.append(',').append(parts[i]);
        }
        sp.edit().putString(KEY_SEEN_EVENT_IDS, sb.toString()).apply();
        return true;
    }
}
