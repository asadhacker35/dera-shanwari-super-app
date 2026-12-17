package com.shanwari.rider.service;

import android.Manifest;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.firebase.auth.FirebaseUser;
import com.shanwari.rider.DeraRiderApp;
import com.shanwari.rider.R;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.ui.DashboardActivity;

public class RiderLocationService extends Service {
    private static final int NOTIFICATION_ID = 4102;
    private static final long UPDATE_INTERVAL_MS = 20_000L;
    private static final long MIN_INTERVAL_MS = 10_000L;

    private static volatile boolean isRunning = false;

    private FusedLocationProviderClient fusedClient;
    private LocationCallback locationCallback;
    private RiderRepository repository;

    public static void startIfPermitted(@NonNull Context context) {
        if (isRunning || !hasLocationPermission(context)) return;
        Intent intent = new Intent(context, RiderLocationService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(context, intent);
            } else {
                context.startService(intent);
            }
        } catch (Throwable ignored) {
            // Avoid crash if Android 12+/14 background start restriction applies
        }
    }

    public static void stopService(@NonNull Context context) {
        isRunning = false;
        try {
            context.stopService(new Intent(context, RiderLocationService.class));
        } catch (Throwable ignored) {}
    }

    public static boolean hasLocationPermission(@NonNull Context context) {
        try {
            return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            repository = new RiderRepository(this);
            fusedClient = LocationServices.getFusedLocationProviderClient(this);
            locationCallback = new LocationCallback() {
                @Override
                public void onLocationResult(@NonNull LocationResult result) {
                    try {
                        Location loc = result.getLastLocation();
                        FirebaseUser user = repository != null ? repository.currentUser() : null;
                        if (loc != null && user != null) {
                            repository.updatePresenceAndLocation(
                                    user.getUid(),
                                    loc.getLatitude(),
                                    loc.getLongitude(),
                                    loc.hasAccuracy() ? loc.getAccuracy() : 0f
                            );
                        }
                    } catch (Throwable ignored) {
                    }
                }
            };
        } catch (Throwable ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (repository == null || !hasLocationPermission(this) || repository.currentUser() == null) {
            isRunning = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            int fgType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                    : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), fgType);
            isRunning = true;
            requestLocationUpdates();
        } catch (Throwable t) {
            isRunning = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    private void requestLocationUpdates() {
        if (!hasLocationPermission(this) || fusedClient == null || locationCallback == null) return;
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, UPDATE_INTERVAL_MS)
                .setMinUpdateIntervalMillis(MIN_INTERVAL_MS)
                .setMinUpdateDistanceMeters(25f)
                .build();
        try {
            fusedClient.removeLocationUpdates(locationCallback);
            fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper());
        } catch (Throwable ignored) {
            isRunning = false;
            stopSelf();
        }
    }

    @NonNull
    private Notification buildNotification() {
        Intent openIntent = new Intent(this, DashboardActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        return new NotificationCompat.Builder(this, DeraRiderApp.CHANNEL_LOCATION)
                .setSmallIcon(R.drawable.ic_notif_rider)
                .setContentTitle(getString(R.string.app_name))
                .setContentText("Online shift active · Sharing delivery GPS with Admin")
                .setOngoing(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(pi)
                .build();
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        try {
            if (fusedClient != null && locationCallback != null) {
                fusedClient.removeLocationUpdates(locationCallback);
            }
        } catch (Throwable ignored) {
        }
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
