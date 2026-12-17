package com.shanwari.rider;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import com.shanwari.rider.data.CrashShield;
import com.shanwari.rider.data.FirestoreClientProvider;

public class DeraRiderApp extends Application {
    public static final String CHANNEL_ASSIGNMENTS = "dera_rider_orders_high";
    public static final String CHANNEL_LEGACY_ASSIGNMENTS = "dera_rider_assignments";
    public static final String CHANNEL_LOCATION = "dera_rider_location";

    @Override
    public void onCreate() {
        super.onCreate();
        CrashShield.install(this);
        try {
            FirestoreClientProvider.ensureApp(this);
            FirestoreClientProvider.getDb(this);
        } catch (Throwable ignored) {
            // Handled cleanly in SplashAuthActivity / LoginActivity without cold-start crash
        }
        createNotificationChannels();
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm == null) return;

                NotificationChannel highOrderCh = new NotificationChannel(
                        CHANNEL_ASSIGNMENTS,
                        "Urgent Delivery Assignments",
                        NotificationManager.IMPORTANCE_HIGH
                );
                highOrderCh.setDescription("Instant high-priority order assignment alerts for Dera Shanwari riders");
                highOrderCh.enableVibration(true);
                highOrderCh.setVibrationPattern(new long[]{0, 300, 120, 300, 120, 350});
                highOrderCh.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
                nm.createNotificationChannel(highOrderCh);

                NotificationChannel legacyCh = new NotificationChannel(
                        CHANNEL_LEGACY_ASSIGNMENTS,
                        "Delivery Updates",
                        NotificationManager.IMPORTANCE_HIGH
                );
                legacyCh.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
                nm.createNotificationChannel(legacyCh);

                NotificationChannel locCh = new NotificationChannel(
                        CHANNEL_LOCATION,
                        "Active Delivery Location Sharing",
                        NotificationManager.IMPORTANCE_LOW
                );
                locCh.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
                nm.createNotificationChannel(locCh);
            } catch (Throwable ignored) {
            }
        }
    }
}
