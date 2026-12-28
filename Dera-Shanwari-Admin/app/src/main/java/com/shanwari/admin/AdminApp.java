package com.shanwari.admin;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.util.Log;

import com.google.firebase.FirebaseApp;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.shanwari.admin.utils.ThemePrefs;

public class AdminApp extends Application {
    private static final String TAG = "DeraAdminApp";
    private static AdminApp instance;
    private FirebaseFirestore namedFirestore;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        ThemePrefs.applySavedTheme(this);
        createNotificationChannels();
        initFirebaseSafe();
    }

    public static AdminApp getInstance() {
        return instance;
    }

    private void initFirebaseSafe() {
        try {
            if (FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp.initializeApp(this);
            }
            if (!FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp app = FirebaseApp.getInstance();
                // Always target the explicit named Firestore database from production config.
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
            NotificationChannel channel = new NotificationChannel(
                    getString(R.string.notif_channel_orders_id),
                    getString(R.string.notif_channel_orders_name),
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription(getString(R.string.notif_channel_orders_desc));
            channel.enableVibration(true);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
}
