package com.shanwari.rider;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.util.Log;

import androidx.appcompat.app.AppCompatDelegate;

import com.google.firebase.FirebaseApp;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.PersistentCacheSettings;
import com.shanwari.rider.network.NetworkMonitor;
import com.shanwari.rider.sync.SyncScheduler;
import com.shanwari.rider.utils.RiderPrefs;

/**
 * Application entry point for Dera Shanwari Rider.
 * Initializes Firebase + the production named Firestore database with offline persistence,
 * creates notification channels, applies saved theme, and starts network monitoring.
 */
public class RiderApp extends Application {
    private static final String TAG = "DeraShanwariRider";

    public static final String FIRESTORE_DATABASE_ID =
            "ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693";
    public static final String WEB_OAUTH_CLIENT_ID =
            "1062585678016-avs4bdtvu58q64rqnbor32jhaa3f8p3e.apps.googleusercontent.com";
    public static final String DEFAULT_API_BASE_URL =
            "https://ais-pre-rji3ftwmsp6rzor77h4rti-932750413110.asia-northeast1.run.app";

    public static final String CHANNEL_DELIVERIES = "dera_rider_orders_high";
    public static final String CHANNEL_DELIVERIES_LEGACY = "dera_rider_deliveries";
    public static final String CHANNEL_GPS = "dera_rider_gps";

    private static volatile RiderApp instance;
    private static volatile FirebaseFirestore namedFirestore;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

        applySavedTheme();
        createNotificationChannels();
        initFirebaseAndFirestore();
        NetworkMonitor.getInstance(this).start();
        SyncScheduler.schedulePeriodicSync(this);
    }

    public static RiderApp getInstance() {
        return instance;
    }

    public void applySavedTheme() {
        String mode = RiderPrefs.getInstance(this).getThemeMode();
        if (RiderPrefs.THEME_LIGHT.equals(mode)) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO);
        } else if (RiderPrefs.THEME_DARK.equals(mode)) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES);
        } else {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM);
        }
    }

    private void initFirebaseAndFirestore() {
        try {
            FirebaseApp app = FirebaseApp.initializeApp(this);
            if (app == null && !FirebaseApp.getApps(this).isEmpty()) {
                app = FirebaseApp.getInstance();
            }
            if (app != null) {
                FirebaseFirestore db = FirebaseFirestore.getInstance(app, FIRESTORE_DATABASE_ID);
                FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                        .setLocalCacheSettings(PersistentCacheSettings.newBuilder().build())
                        .build();
                db.setFirestoreSettings(settings);
                namedFirestore = db;
            }
        } catch (Throwable e) {
            Log.w(TAG, "Firebase initialization warning: " + e.getMessage());
        }
    }

    public static FirebaseFirestore getFirestore() {
        if (namedFirestore != null) return namedFirestore;
        try {
            FirebaseApp app = FirebaseApp.getInstance();
            namedFirestore = FirebaseFirestore.getInstance(app, FIRESTORE_DATABASE_ID);
            return namedFirestore;
        } catch (Exception e) {
            Log.w(TAG, "Named Firestore unavailable: " + e.getMessage());
            return null;
        }
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel deliveries = new NotificationChannel(
                CHANNEL_DELIVERIES,
                getString(R.string.notif_channel_deliveries_name),
                NotificationManager.IMPORTANCE_HIGH
        );
        deliveries.setDescription(getString(R.string.notif_channel_deliveries_desc));
        deliveries.enableVibration(true);
        nm.createNotificationChannel(deliveries);

        NotificationChannel legacy = new NotificationChannel(
                CHANNEL_DELIVERIES_LEGACY,
                "Rider Deliveries (Legacy)",
                NotificationManager.IMPORTANCE_HIGH
        );
        nm.createNotificationChannel(legacy);

        NotificationChannel gps = new NotificationChannel(
                CHANNEL_GPS,
                getString(R.string.notif_channel_gps_name),
                NotificationManager.IMPORTANCE_LOW
        );
        gps.setDescription(getString(R.string.notif_channel_gps_desc));
        gps.setShowBadge(false);
        nm.createNotificationChannel(gps);
    }
}
