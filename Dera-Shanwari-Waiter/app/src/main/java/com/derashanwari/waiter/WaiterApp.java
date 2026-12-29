package com.derashanwari.waiter;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import androidx.appcompat.app.AppCompatDelegate;

import com.derashanwari.waiter.data.local.WaiterDatabase;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.network.NetworkMonitor;
import com.derashanwari.waiter.sync.SyncScheduler;
import com.derashanwari.waiter.utils.WaiterPrefs;
import com.google.firebase.FirebaseApp;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.PersistentCacheSettings;

public class WaiterApp extends Application {

    public static final String CHANNEL_WAITER_ALERTS = "dera_waiter_orders_high";
    public static final String CHANNEL_WAITER_LEGACY = "dera_waiter_alerts";

    private static WaiterApp instance;
    private FirebaseFirestore firestore;
    private WaiterDatabase database;
    private NetworkMonitor networkMonitor;
    private WaiterRepository repository;
    private WaiterPrefs prefs;

    public static WaiterApp getInstance() {
        return instance;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

        prefs = new WaiterPrefs(this);
        applySavedTheme(prefs.getThemeMode());

        try {
            FirebaseApp app = FirebaseApp.initializeApp(this);
            if (app != null) {
                firestore = FirebaseFirestore.getInstance(app, BuildConfig.FIRESTORE_DATABASE_ID);
            } else {
                firestore = FirebaseFirestore.getInstance(BuildConfig.FIRESTORE_DATABASE_ID);
            }
            FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                    .setLocalCacheSettings(PersistentCacheSettings.newBuilder()
                            .setSizeBytes(100L * 1024L * 1024L)
                            .build())
                    .build();
            firestore.setFirestoreSettings(settings);
        } catch (Throwable ignored) {
            try {
                firestore = FirebaseFirestore.getInstance(BuildConfig.FIRESTORE_DATABASE_ID);
            } catch (Throwable ignored2) {
                firestore = null;
            }
        }

        database = WaiterDatabase.getInstance(this);
        networkMonitor = new NetworkMonitor(this);
        repository = new WaiterRepository(this, database, firestore, networkMonitor, prefs);

        createNotificationChannel();

        networkMonitor.observeOnline().observeForever(isOnline -> {
            if (Boolean.TRUE.equals(isOnline)) {
                SyncScheduler.enqueueImmediateSync(this);
                repository.triggerSilentSync();
            }
        });

        SyncScheduler.schedulePeriodicSync(this);
    }

    public static void applySavedTheme(String mode) {
        if ("dark".equalsIgnoreCase(mode)) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES);
        } else if ("light".equalsIgnoreCase(mode)) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO);
        } else {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;

            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_WAITER_ALERTS,
                    "Waiter Kitchen & Table Alerts",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Real-time kitchen ready alerts and dine-in table updates for Waiter staff.");
            nm.createNotificationChannel(channel);

            NotificationChannel legacy = new NotificationChannel(
                    CHANNEL_WAITER_LEGACY,
                    "Waiter Alerts (Legacy)",
                    NotificationManager.IMPORTANCE_HIGH
            );
            nm.createNotificationChannel(legacy);
        }
    }

    public FirebaseFirestore getFirestore() {
        return firestore;
    }

    public WaiterDatabase getDatabase() {
        return database;
    }

    public NetworkMonitor getNetworkMonitor() {
        return networkMonitor;
    }

    public WaiterRepository getRepository() {
        return repository;
    }

    public WaiterPrefs getPrefs() {
        return prefs;
    }
}
