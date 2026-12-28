package com.shanwari.rider.network;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;

import com.shanwari.rider.sync.SyncScheduler;

/**
 * Monitors device network connectivity and exposes reactive online/offline LiveData.
 * Automatically triggers WorkManager synchronization when connectivity is restored.
 */
public final class NetworkMonitor {
    private static volatile NetworkMonitor instance;
    private final Context appContext;
    private final MutableLiveData<Boolean> onlineLiveData = new MutableLiveData<>(false);
    private volatile boolean started = false;
    private volatile boolean lastKnownOnline = false;

    private NetworkMonitor(Context context) {
        this.appContext = context.getApplicationContext();
        boolean initial = computeIsCurrentlyOnline();
        this.lastKnownOnline = initial;
        this.onlineLiveData.postValue(initial);
    }

    public static NetworkMonitor getInstance(Context context) {
        if (instance == null) {
            synchronized (NetworkMonitor.class) {
                if (instance == null) {
                    instance = new NetworkMonitor(context);
                }
            }
        }
        return instance;
    }

    public LiveData<Boolean> observeOnline() {
        return onlineLiveData;
    }

    public boolean isOnlineNow() {
        boolean current = computeIsCurrentlyOnline();
        lastKnownOnline = current;
        return current;
    }

    public void start() {
        if (started) return;
        started = true;
        try {
            ConnectivityManager cm = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                    @Override
                    public void onAvailable(@NonNull Network network) {
                        handleConnectivityChanged(true);
                    }

                    @Override
                    public void onLost(@NonNull Network network) {
                        handleConnectivityChanged(computeIsCurrentlyOnline());
                    }

                    @Override
                    public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities caps) {
                        boolean validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                        handleConnectivityChanged(validated);
                    }
                });
            }
        } catch (Exception ignored) {
        }
    }

    private void handleConnectivityChanged(boolean nowOnline) {
        boolean wasOnline = lastKnownOnline;
        lastKnownOnline = nowOnline;
        onlineLiveData.postValue(nowOnline);
        if (nowOnline && !wasOnline) {
            SyncScheduler.enqueueImmediateSync(appContext);
        }
    }

    private boolean computeIsCurrentlyOnline() {
        try {
            ConnectivityManager cm = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return false;
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
        } catch (Exception e) {
            return false;
        }
    }
}
