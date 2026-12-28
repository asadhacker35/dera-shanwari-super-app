package com.shanwari.admin.utils;

import android.content.Context;
import android.content.SharedPreferences;

import com.shanwari.admin.BuildConfig;

/**
 * Stores ONLY non-sensitive UI preferences (never passwords, tokens, or trusted role flags).
 */
public final class PreferencesManager {
    private static final String PREF_NAME = "dera_admin_prefs";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_NOTIF_ENABLED = "notif_enabled";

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
}
