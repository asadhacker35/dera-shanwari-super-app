package com.derashanwari.admin;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

public class DeraAdminApp extends Application {

    public static final String CHANNEL_ADMIN_ALERTS = "dera_admin_alerts";

    @Override
    public void onCreate() {
        super.onCreate();
        FirebaseApp.initializeApp(this);
        initAppCheck();
        createNotificationChannels();
    }

    private void initAppCheck() {
        FirebaseAppCheck appCheck = FirebaseAppCheck.getInstance();
        if (BuildConfig.DEBUG) {
            try {
                Class<?> debugFactory = Class.forName("com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory");
                Object instance = debugFactory.getMethod("getInstance").invoke(null);
                if (instance instanceof com.google.firebase.appcheck.AppCheckProviderFactory) {
                    appCheck.installAppCheckProviderFactory(
                            (com.google.firebase.appcheck.AppCheckProviderFactory) instance);
                    return;
                }
            } catch (Exception ignored) {
                // Fall back to Play Integrity
            }
        }
        appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance());
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ADMIN_ALERTS,
                    "Dera Shanwari Admin Alerts",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Live order alerts, bumped exceptions, and rider SOS notifications");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
}
