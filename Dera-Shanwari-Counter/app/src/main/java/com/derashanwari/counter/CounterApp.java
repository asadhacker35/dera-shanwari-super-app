package com.derashanwari.counter;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import androidx.appcompat.app.AppCompatDelegate;

import com.derashanwari.counter.data.local.CounterDatabase;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.network.NetworkMonitor;
import com.derashanwari.counter.sync.SyncScheduler;
import com.derashanwari.counter.utils.CounterPrefs;
import com.google.firebase.FirebaseApp;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.PersistentCacheSettings;

public class CounterApp extends Application {

    public static final String CHANNEL_NEW_ORDERS = "dera_counter_orders_high";
    public static final String CHANNEL_SYNC_ALERTS = "counter_sync_alerts";

    private static CounterApp instance;
    private CounterPrefs prefs;
    private NetworkMonitor networkMonitor;
    private CounterRepository repository;
    private FirebaseFirestore firestore;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        prefs = new CounterPrefs(this);
        applyThemeMode(prefs.getThemeMode());

        try {
            FirebaseApp.initializeApp(this);
            firestore = initNamedFirestore();
        } catch (Throwable ignored) {
            firestore = null;
        }

        createNotificationChannels();
        CounterDatabase db = CounterDatabase.getInstance(this);
        networkMonitor = new NetworkMonitor(this);
        repository = new CounterRepository(this, db, firestore, prefs, networkMonitor);

        networkMonitor.setOnReconnectListener(() -> {
            SyncScheduler.enqueueImmediateSync(this);
            repository.refreshAllFromServerAsync(null);
        });
        networkMonitor.start();

        SyncScheduler.schedulePeriodicSync(this);
    }

    private FirebaseFirestore initNamedFirestore() {
        FirebaseFirestore fs = FirebaseFirestore.getInstance(BuildConfig.FIRESTORE_DATABASE_ID);
        try {
            FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                    .setLocalCacheSettings(PersistentCacheSettings.newBuilder().build())
                    .build();
            fs.setFirestoreSettings(settings);
        } catch (Exception ignored) {
            // Already configured
        }
        return fs;
    }

    public static void applyThemeMode(String mode) {
        if ("dark".equalsIgnoreCase(mode)) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES);
        } else if ("light".equalsIgnoreCase(mode)) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO);
        } else {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM);
        }
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;

            NotificationChannel orderChannel = new NotificationChannel(
                    CHANNEL_NEW_ORDERS,
                    "New Online & Counter Orders",
                    NotificationManager.IMPORTANCE_HIGH
            );
            orderChannel.setDescription("Alerts when new customer orders, WhatsApp orders, or table updates arrive.");
            nm.createNotificationChannel(orderChannel);

            NotificationChannel syncChannel = new NotificationChannel(
                    CHANNEL_SYNC_ALERTS,
                    "Offline Sync & Print Alerts",
                    NotificationManager.IMPORTANCE_DEFAULT
            );
            syncChannel.setDescription("Notifications for offline sync completion, table conflicts, or failed print jobs.");
            nm.createNotificationChannel(syncChannel);
        }
    }

    public static CounterApp getInstance() {
        return instance;
    }

    public CounterPrefs getPrefs() {
        return prefs;
    }

    public NetworkMonitor getNetworkMonitor() {
        return networkMonitor;
    }

    public CounterRepository getRepository() {
        return repository;
    }

    public FirebaseFirestore getFirestore() {
        return firestore;
    }
}
