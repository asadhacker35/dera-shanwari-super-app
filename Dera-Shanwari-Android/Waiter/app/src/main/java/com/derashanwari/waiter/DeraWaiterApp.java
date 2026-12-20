package com.derashanwari.waiter;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

public class DeraWaiterApp extends Application {
    public static final String CHANNEL_WAITER_UPDATES = "dera_waiter_updates";

    @Override
    public void onCreate() {
        super.onCreate();
        FirebaseApp.initializeApp(this);
        initAppCheck();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_WAITER_UPDATES, "Waiter Kitchen Ready Alerts", NotificationManager.IMPORTANCE_HIGH);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private void initAppCheck() {
        FirebaseAppCheck appCheck = FirebaseAppCheck.getInstance();
        if (BuildConfig.DEBUG) {
            try {
                Class<?> cls = Class.forName("com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory");
                Object inst = cls.getMethod("getInstance").invoke(null);
                if (inst instanceof com.google.firebase.appcheck.AppCheckProviderFactory) {
                    appCheck.installAppCheckProviderFactory((com.google.firebase.appcheck.AppCheckProviderFactory) inst);
                    return;
                }
            } catch (Exception ignored) {}
        }
        appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance());
    }
}
