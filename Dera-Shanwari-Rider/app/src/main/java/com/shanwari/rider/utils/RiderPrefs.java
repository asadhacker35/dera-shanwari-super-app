package com.shanwari.rider.utils;

import android.content.Context;
import android.content.SharedPreferences;

import com.shanwari.rider.RiderApp;

import java.util.UUID;

/**
 * Local preferences for theme, HTTPS API base URL, notification preferences, device ID,
 * and active phone-rider session token (cleared cleanly on logout or revocation).
 */
public final class RiderPrefs {
    private static final String PREF_NAME = "dera_shanwari_rider_prefs";

    public static final String THEME_SYSTEM = "system";
    public static final String THEME_LIGHT = "light";
    public static final String THEME_DARK = "dark";

    private static final String KEY_THEME = "theme_mode";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_NOTIFICATIONS_ENABLED = "notifications_enabled";
    private static final String KEY_SOUND_ENABLED = "sound_enabled";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String KEY_LAST_SYNC_MS = "last_sync_ms";
    private static final String KEY_AUTH_REVOKED_REASON = "auth_revoked_reason";

    // Phone-rider session keys (used only when Rider logs in via Counter-approved Phone Mode)
    private static final String KEY_PHONE_AUTH_TOKEN = "phone_auth_token";
    private static final String KEY_PHONE_RIDER_ID = "phone_rider_id";
    private static final String KEY_PHONE_RIDER_NAME = "phone_rider_name";
    private static final String KEY_PHONE_RIDER_NUMBER = "phone_rider_number";

    private static volatile RiderPrefs instance;
    private final SharedPreferences prefs;

    private RiderPrefs(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static RiderPrefs getInstance(Context context) {
        if (instance == null) {
            synchronized (RiderPrefs.class) {
                if (instance == null) {
                    instance = new RiderPrefs(context);
                }
            }
        }
        return instance;
    }

    public String getThemeMode() {
        return prefs.getString(KEY_THEME, THEME_SYSTEM);
    }

    public void setThemeMode(String mode) {
        String safe = (THEME_LIGHT.equals(mode) || THEME_DARK.equals(mode)) ? mode : THEME_SYSTEM;
        prefs.edit().putString(KEY_THEME, safe).apply();
    }

    public String getApiBaseUrl() {
        String saved = prefs.getString(KEY_API_BASE_URL, RiderApp.DEFAULT_API_BASE_URL);
        if (!FormatUtils.isSafeHttpsUrl(saved)) {
            return RiderApp.DEFAULT_API_BASE_URL;
        }
        return saved.endsWith("/") ? saved.substring(0, saved.length() - 1) : saved;
    }

    public boolean setApiBaseUrl(String url) {
        if (!FormatUtils.isSafeHttpsUrl(url)) return false;
        String clean = url.trim();
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        prefs.edit().putString(KEY_API_BASE_URL, clean).apply();
        return true;
    }

    public boolean isNotificationsEnabled() {
        return prefs.getBoolean(KEY_NOTIFICATIONS_ENABLED, true);
    }

    public void setNotificationsEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_NOTIFICATIONS_ENABLED, enabled).apply();
    }

    public boolean isSoundEnabled() {
        return prefs.getBoolean(KEY_SOUND_ENABLED, true);
    }

    public void setSoundEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_SOUND_ENABLED, enabled).apply();
    }

    public String getOrCreateDeviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, "");
        if (id == null || id.trim().isEmpty()) {
            id = "android_rider_" + UUID.randomUUID().toString();
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public String getFcmToken() {
        return prefs.getString(KEY_FCM_TOKEN, "");
    }

    public void setFcmToken(String token) {
        prefs.edit().putString(KEY_FCM_TOKEN, token == null ? "" : token.trim()).apply();
    }

    public long getLastSyncMs() {
        return prefs.getLong(KEY_LAST_SYNC_MS, 0L);
    }

    public void setLastSyncMs(long ms) {
        prefs.edit().putLong(KEY_LAST_SYNC_MS, ms).apply();
    }

    public String getAuthRevokedReason() {
        return prefs.getString(KEY_AUTH_REVOKED_REASON, "");
    }

    public void setAuthRevokedReason(String reason) {
        prefs.edit().putString(KEY_AUTH_REVOKED_REASON, reason == null ? "" : reason.trim()).apply();
    }

    public void savePhoneSession(String token, String riderId, String name, String phone) {
        prefs.edit()
                .putString(KEY_PHONE_AUTH_TOKEN, token == null ? "" : token.trim())
                .putString(KEY_PHONE_RIDER_ID, riderId == null ? "" : riderId.trim())
                .putString(KEY_PHONE_RIDER_NAME, name == null ? "" : name.trim())
                .putString(KEY_PHONE_RIDER_NUMBER, phone == null ? "" : phone.trim())
                .remove(KEY_AUTH_REVOKED_REASON)
                .apply();
    }

    public String getPhoneAuthToken() {
        return prefs.getString(KEY_PHONE_AUTH_TOKEN, "");
    }

    public String getPhoneRiderId() {
        return prefs.getString(KEY_PHONE_RIDER_ID, "");
    }

    public String getPhoneRiderName() {
        return prefs.getString(KEY_PHONE_RIDER_NAME, "");
    }

    public String getPhoneRiderNumber() {
        return prefs.getString(KEY_PHONE_RIDER_NUMBER, "");
    }

    public boolean hasPhoneSession() {
        return !getPhoneAuthToken().isEmpty() && !getPhoneRiderId().isEmpty();
    }

    public void clearPhoneSession() {
        prefs.edit()
                .remove(KEY_PHONE_AUTH_TOKEN)
                .remove(KEY_PHONE_RIDER_ID)
                .remove(KEY_PHONE_RIDER_NAME)
                .remove(KEY_PHONE_RIDER_NUMBER)
                .apply();
    }
}
