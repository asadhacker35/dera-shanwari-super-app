package com.shanwari.rider.data;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;

public class RiderSessionStore {
    private static final String PREFS_CACHE = "dera_rider_secure_cache";
    private static final String KEY_LAST_SYNC = "last_sync_iso";
    private static final String KEY_CACHED_UID = "cached_uid";
    private static final String KEY_CACHED_RIDER_NAME = "cached_rider_name";
    private static final String KEY_CACHED_ACTIVE_ASSIGN_ID = "cached_active_assign_id";
    private static final String KEY_CACHED_ACTIVE_ORDER_ID = "cached_active_order_id";
    private static final String KEY_CACHED_ACTIVE_ORDER_NUM = "cached_active_order_num";
    private static final String KEY_CACHED_ACTIVE_STATUS = "cached_active_status";
    private static final String KEY_CACHED_RESTAURANT_PHONE = "cached_restaurant_phone";

    private final SharedPreferences prefs;

    public RiderSessionStore(@NonNull Context context) {
        this.prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_CACHE, Context.MODE_PRIVATE);
    }

    public void setLastSyncIso(@NonNull String iso) {
        prefs.edit().putString(KEY_LAST_SYNC, iso).apply();
    }

    @NonNull
    public String getLastSyncIso() {
        return prefs.getString(KEY_LAST_SYNC, "");
    }

    public void saveRiderSummary(@NonNull String uid, @NonNull String name) {
        prefs.edit()
                .putString(KEY_CACHED_UID, uid)
                .putString(KEY_CACHED_RIDER_NAME, name)
                .apply();
    }

    @NonNull
    public String getCachedRiderName() {
        return prefs.getString(KEY_CACHED_RIDER_NAME, "");
    }

    public void saveActiveAssignmentSummary(
            @NonNull String assignId,
            @NonNull String orderId,
            @NonNull String orderNum,
            @NonNull String status
    ) {
        prefs.edit()
                .putString(KEY_CACHED_ACTIVE_ASSIGN_ID, assignId)
                .putString(KEY_CACHED_ACTIVE_ORDER_ID, orderId)
                .putString(KEY_CACHED_ACTIVE_ORDER_NUM, orderNum)
                .putString(KEY_CACHED_ACTIVE_STATUS, status)
                .apply();
    }

    public void clearActiveAssignmentSummary() {
        prefs.edit()
                .remove(KEY_CACHED_ACTIVE_ASSIGN_ID)
                .remove(KEY_CACHED_ACTIVE_ORDER_ID)
                .remove(KEY_CACHED_ACTIVE_ORDER_NUM)
                .remove(KEY_CACHED_ACTIVE_STATUS)
                .apply();
    }

    public void saveRestaurantEmergencyPhone(@NonNull String phone) {
        prefs.edit().putString(KEY_CACHED_RESTAURANT_PHONE, phone).apply();
    }

    @NonNull
    public String getRestaurantEmergencyPhone() {
        return prefs.getString(KEY_CACHED_RESTAURANT_PHONE, "");
    }

    /** Clears all cached rider/order/customer data on sign-out per privacy policy. */
    public void clearAllOnSignOut() {
        prefs.edit().clear().apply();
    }
}
