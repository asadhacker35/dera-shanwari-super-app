package com.derashanwari.counter.utils;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.UUID;

public class CounterPrefs {

    private static final String PREF_NAME = "dera_shanwari_counter_prefs";

    private static final String KEY_THEME_MODE = "theme_mode"; // system | light | dark
    private static final String KEY_PAPER_WIDTH = "paper_width"; // 58mm | 80mm
    private static final String KEY_PRINTER_CHANNEL = "printer_channel"; // rawbt_intent | rawbt_ws | lan_tcp
    private static final String KEY_LAN_PRINTER_IP = "lan_printer_ip";
    private static final String KEY_LAN_PRINTER_PORT = "lan_printer_port";
    private static final String KEY_AUTO_PRINT_KOT = "auto_print_kot";
    private static final String KEY_NOTIFICATIONS_ENABLED = "notifications_enabled";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_LAST_SYNC_MS = "last_sync_ms";
    private static final String KEY_LAST_MENU_SYNC_MS = "last_menu_sync_ms";
    private static final String KEY_DEFAULT_DELIVERY_FEE = "default_delivery_fee";

    private final SharedPreferences prefs;

    public CounterPrefs(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public String getDeviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, null);
        if (id == null || id.trim().isEmpty()) {
            id = "counter-android-" + UUID.randomUUID().toString().substring(0, 8);
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public String getThemeMode() {
        return prefs.getString(KEY_THEME_MODE, "system");
    }

    public void setThemeMode(String mode) {
        prefs.edit().putString(KEY_THEME_MODE, mode).apply();
    }

    public String getPaperWidth() {
        return prefs.getString(KEY_PAPER_WIDTH, EscPosFormatter.WIDTH_58MM);
    }

    public void setPaperWidth(String width) {
        prefs.edit().putString(KEY_PAPER_WIDTH, width).apply();
    }

    public String getPrinterChannel() {
        return prefs.getString(KEY_PRINTER_CHANNEL, "rawbt_intent");
    }

    public void setPrinterChannel(String channel) {
        prefs.edit().putString(KEY_PRINTER_CHANNEL, channel).apply();
    }

    public String getLanPrinterIp() {
        return prefs.getString(KEY_LAN_PRINTER_IP, "");
    }

    public void setLanPrinterIp(String ip) {
        prefs.edit().putString(KEY_LAN_PRINTER_IP, ip == null ? "" : ip.trim()).apply();
    }

    public int getLanPrinterPort() {
        return prefs.getInt(KEY_LAN_PRINTER_PORT, 9100);
    }

    public void setLanPrinterPort(int port) {
        prefs.edit().putInt(KEY_LAN_PRINTER_PORT, port <= 0 ? 9100 : port).apply();
    }

    public boolean isAutoPrintKot() {
        return prefs.getBoolean(KEY_AUTO_PRINT_KOT, true);
    }

    public void setAutoPrintKot(boolean enabled) {
        prefs.edit().putBoolean(KEY_AUTO_PRINT_KOT, enabled).apply();
    }

    public boolean isNotificationsEnabled() {
        return prefs.getBoolean(KEY_NOTIFICATIONS_ENABLED, true);
    }

    public void setNotificationsEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_NOTIFICATIONS_ENABLED, enabled).apply();
    }

    public long getLastSyncAtMs() {
        return prefs.getLong(KEY_LAST_SYNC_MS, 0L);
    }

    public void setLastSyncAtMs(long ts) {
        prefs.edit().putLong(KEY_LAST_SYNC_MS, ts).apply();
    }

    public long getLastMenuSyncAtMs() {
        return prefs.getLong(KEY_LAST_MENU_SYNC_MS, 0L);
    }

    public void setLastMenuSyncAtMs(long ts) {
        prefs.edit().putLong(KEY_LAST_MENU_SYNC_MS, ts).apply();
    }

    public double getDefaultDeliveryFeePkr() {
        return prefs.getFloat(KEY_DEFAULT_DELIVERY_FEE, 150f);
    }

    public void setDefaultDeliveryFeePkr(double fee) {
        prefs.edit().putFloat(KEY_DEFAULT_DELIVERY_FEE, (float) Math.max(0, fee)).apply();
    }
}
