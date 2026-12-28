package com.shanwari.admin;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.util.Log;

import com.google.firebase.FirebaseApp;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.shanwari.admin.data.local.AdminDatabase;
import com.shanwari.admin.network.NetworkMonitor;
import com.shanwari.admin.sync.SyncScheduler;
import com.shanwari.admin.utils.ThemePrefs;

public class AdminApp extends Application {
    public static final String CHANNEL_ADMIN_OPS_HIGH = "dera_admin_ops_high";

    private static final String TAG = "DeraAdminApp";
    private static AdminApp instance;
    private FirebaseFirestore namedFirestore;
    private NetworkMonitor networkMonitor;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        ThemePrefs.applySavedTheme(this);
        createNotificationChannels();
        initFirebaseSafe();

        // Warm Room database and start reactive connectivity + background sync
        AdminDatabase.getInstance(this);
        networkMonitor = new NetworkMonitor(this);
        networkMonitor.setOnReconnectListener(() -> SyncScheduler.enqueueImmediateSync(this));
        networkMonitor.start();
        SyncScheduler.schedulePeriodicSync(this);
    }

    public static AdminApp getInstance() {
        return instance;
    }

    public NetworkMonitor getNetworkMonitor() {
        return networkMonitor;
    }

    private void initFirebaseSafe() {
        try {
            if (FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp.initializeApp(this);
            }
            if (!FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp app = FirebaseApp.getInstance();
                namedFirestore = FirebaseFirestore.getInstance(app, BuildConfig.FIRESTORE_DATABASE_ID);
                FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                        .setPersistenceEnabled(true)
                        .build();
                namedFirestore.setFirestoreSettings(settings);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Firebase initialization skipped or incomplete until google-services.json is configured: " + t.getMessage());
        }
    }

    public synchronized FirebaseFirestore getFirestore() {
        if (namedFirestore == null) {
            initFirebaseSafe();
        }
        return namedFirestore;
    }

    public boolean isFirebaseReady() {
        return !FirebaseApp.getApps(this).isEmpty();
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;

            NotificationChannel opsHigh = new NotificationChannel(
                    CHANNEL_ADMIN_OPS_HIGH,
                    "Admin Critical Alerts",
                    NotificationManager.IMPORTANCE_HIGH
            );
            opsHigh.setDescription("Unaccepted order escalations and critical operational alerts.");
            opsHigh.enableVibration(true);
            manager.createNotificationChannel(opsHigh);

            NotificationChannel legacy = new NotificationChannel(
                    getString(R.string.notif_channel_orders_id),
                    getString(R.string.notif_channel_orders_name),
                    NotificationManager.IMPORTANCE_HIGH
            );
            legacy.setDescription(getString(R.string.notif_channel_orders_desc));
            legacy.enableVibration(true);
            manager.createNotificationChannel(legacy);
        }
    }
}
