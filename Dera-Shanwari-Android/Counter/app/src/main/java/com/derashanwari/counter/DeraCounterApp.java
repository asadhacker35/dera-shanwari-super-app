package com.derashanwari.counter;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

public class DeraCounterApp extends Application {
    public static final String CHANNEL_COUNTER_ORDERS = "dera_counter_orders";

    @Override
    public void onCreate() {
        super.onCreate();
        FirebaseApp.initializeApp(this);
        initAppCheck();
        createChannels();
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
            }
        }
        appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance());
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_COUNTER_ORDERS,
                    "Counter Incoming Orders",
                    NotificationManager.IMPORTANCE_HIGH
            );
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }
}
