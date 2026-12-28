package com.shanwari.rider.location;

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
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.shanwari.rider.R;
import com.shanwari.rider.RiderApp;
import com.shanwari.rider.activities.MainActivity;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.utils.LocationNavigationUtils;

/**
 * Foreground Location Service sharing real-time Rider GPS coordinates to the backend
 * (`/api/automation/riders/heartbeat` + Firestore `riders/{id}`) with an explicit ongoing
 * notification and Stop action button.
 */
public class RiderLocationService extends Service {
    public static final String ACTION_START = "com.shanwari.rider.location.ACTION_START";
    public static final String ACTION_STOP = "com.shanwari.rider.location.ACTION_STOP";
    private static final int NOTIFICATION_ID = 4102;

    private static final MutableLiveData<Boolean> trackingActiveLive = new MutableLiveData<>(false);
    private static final MutableLiveData<Location> lastLocationLive = new MutableLiveData<>(null);
    private static volatile boolean trackingActive = false;

    private FusedLocationProviderClient fusedClient;
    private LocationCallback locationCallback;

    public interface SinglePinCallback {
        void onPin(boolean ok, double lat, double lng, double accuracy, String error);
    }

    public static LiveData<Boolean> observeTrackingActive() {
        return trackingActiveLive;
    }

    public static LiveData<Location> observeLastLocation() {
        return lastLocationLive;
    }

    public static boolean isCurrentlyTracking() {
        return trackingActive;
    }

    public static boolean hasLocationPermission(Context context) {
        return ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
                || ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static void start(Context context) {
        if (!hasLocationPermission(context)) return;
        Intent intent = new Intent(context.getApplicationContext(), RiderLocationService.class);
        intent.setAction(ACTION_START);
        ContextCompat.startForegroundService(context.getApplicationContext(), intent);
    }

    public static void stop(Context context) {
        trackingActive = false;
        trackingActiveLive.postValue(false);
        try {
            Intent intent = new Intent(context.getApplicationContext(), RiderLocationService.class);
            intent.setAction(ACTION_STOP);
            context.getApplicationContext().stopService(intent);
        } catch (Exception ignored) {
        }
    }

    public static void requestSinglePin(Context context, SinglePinCallback cb) {
        if (!hasLocationPermission(context)) {
            if (cb != null) cb.onPin(false, Double.NaN, Double.NaN, -1, "Location permission required.");
            return;
        }
        FusedLocationProviderClient client = LocationServices.getFusedLocationProviderClient(context.getApplicationContext());
        try {
            client.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null)
                    .addOnSuccessListener(loc -> {
                        if (loc != null && LocationNavigationUtils.isValidLatLng(loc.getLatitude(), loc.getLongitude())) {
                            lastLocationLive.postValue(loc);
                            RiderRepository.getInstance(context)
                                    .sendLocationHeartbeatAsync(loc.getLatitude(), loc.getLongitude(), loc.getAccuracy());
                            if (cb != null) {
                                cb.onPin(true, loc.getLatitude(), loc.getLongitude(), loc.getAccuracy(), "");
                            }
                        } else {
                            if (cb != null) {
                                cb.onPin(false, Double.NaN, Double.NaN, -1, "GPS fix unavailable. Ensure Location is ON.");
                            }
                        }
                    })
                    .addOnFailureListener(e -> {
                        if (cb != null) {
                            cb.onPin(false, Double.NaN, Double.NaN, -1,
                                    e.getMessage() != null ? e.getMessage() : "Unable to read GPS");
                        }
                    });
        } catch (SecurityException se) {
            if (cb != null) cb.onPin(false, Double.NaN, Double.NaN, -1, "Location permission denied.");
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        fusedClient = LocationServices.getFusedLocationProviderClient(this);
        locationCallback = new LocationCallback() {
            @Override
            public void onLocationResult(@NonNull LocationResult result) {
                Location loc = result.getLastLocation();
                if (loc != null && LocationNavigationUtils.isValidLatLng(loc.getLatitude(), loc.getLongitude())) {
                    lastLocationLive.postValue(loc);
                    RiderRepository.getInstance(getApplicationContext())
                            .sendLocationHeartbeatAsync(loc.getLatitude(), loc.getLongitude(), loc.getAccuracy());
                }
            }
        };
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopTrackingAndSelf();
            return START_NOT_STICKY;
        }

        if (!hasLocationPermission(this)) {
            stopTrackingAndSelf();
            return START_NOT_STICKY;
        }

        Notification notification = buildOngoingNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        startLocationUpdates();
        trackingActive = true;
        trackingActiveLive.postValue(true);
        return START_STICKY;
    }

    private void startLocationUpdates() {
        try {
            LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 15_000L)
                    .setMinUpdateIntervalMillis(8_000L)
                    .setMinUpdateDistanceMeters(10f)
                    .build();
            fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper());
        } catch (SecurityException ignored) {
            stopTrackingAndSelf();
        }
    }

    private Notification buildOngoingNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
                this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, RiderLocationService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
                this, 1, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, RiderApp.CHANNEL_GPS)
                .setSmallIcon(R.drawable.ic_location)
                .setContentTitle(getString(R.string.gps_notif_title))
                .setContentText(getString(R.string.gps_notif_body))
                .setOngoing(true)
                .setContentIntent(openPending)
                .addAction(R.drawable.ic_power, getString(R.string.action_stop_gps), stopPending)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }

    private void stopTrackingAndSelf() {
        try {
            if (fusedClient != null && locationCallback != null) {
                fusedClient.removeLocationUpdates(locationCallback);
            }
        } catch (Exception ignored) {
        }
        trackingActive = false;
        trackingActiveLive.postValue(false);
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        try {
            if (fusedClient != null && locationCallback != null) {
                fusedClient.removeLocationUpdates(locationCallback);
            }
        } catch (Exception ignored) {
        }
        trackingActive = false;
        trackingActiveLive.postValue(false);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
