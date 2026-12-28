package com.shanwari.admin.network;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;

import androidx.annotation.NonNull;
import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;

public class NetworkMonitor {
    private final ConnectivityManager connectivityManager;
    private final MutableLiveData<Boolean> onlineLiveData = new MutableLiveData<>(false);
    private volatile boolean currentlyOnline = false;
    private Runnable onReconnectListener;
    private boolean registered = false;

    private final ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(@NonNull Network network) {
            boolean wasOffline = !currentlyOnline;
            currentlyOnline = true;
            onlineLiveData.postValue(true);
            if (wasOffline && onReconnectListener != null) {
                onReconnectListener.run();
            }
        }

        @Override
        public void onLost(@NonNull Network network) {
            boolean stillConnected = checkCurrentConnectivity();
            currentlyOnline = stillConnected;
            onlineLiveData.postValue(stillConnected);
        }
    };

    public NetworkMonitor(Context context) {
        this.connectivityManager = (ConnectivityManager) context.getApplicationContext()
                .getSystemService(Context.CONNECTIVITY_SERVICE);
        this.currentlyOnline = checkCurrentConnectivity();
        this.onlineLiveData.postValue(this.currentlyOnline);
    }

    public void setOnReconnectListener(Runnable listener) {
        this.onReconnectListener = listener;
    }

    public void start() {
        if (registered || connectivityManager == null) return;
        try {
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            connectivityManager.registerNetworkCallback(req, callback);
            registered = true;
        } catch (Throwable ignored) {}
    }

    public boolean isOnline() {
        return checkCurrentConnectivity();
    }

    public LiveData<Boolean> observeOnline() {
        return onlineLiveData;
    }

    private boolean checkCurrentConnectivity() {
        if (connectivityManager == null) return false;
        try {
            Network n = connectivityManager.getActiveNetwork();
            if (n == null) return false;
            NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(n);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Throwable t) {
            return false;
        }
    }
}
