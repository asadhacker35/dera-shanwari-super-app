package com.derashanwari.counter.network;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;

import androidx.annotation.NonNull;
import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;

public class NetworkMonitor {

    public interface OnReconnectListener {
        void onReconnected();
    }

    private final ConnectivityManager connectivityManager;
    private final MutableLiveData<Boolean> onlineLiveData = new MutableLiveData<>(false);
    private volatile boolean currentlyOnline = false;
    private OnReconnectListener reconnectListener;

    private final ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(@NonNull Network network) {
            boolean wasOffline = !currentlyOnline;
            currentlyOnline = true;
            onlineLiveData.postValue(true);
            if (wasOffline && reconnectListener != null) {
                reconnectListener.onReconnected();
            }
        }

        @Override
        public void onLost(@NonNull Network network) {
            boolean stillConnected = checkCurrentConnectivity();
            currentlyOnline = stillConnected;
            onlineLiveData.postValue(stillConnected);
        }

        @Override
        public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities caps) {
            boolean validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            boolean wasOffline = !currentlyOnline;
            currentlyOnline = validated;
            onlineLiveData.postValue(validated);
            if (wasOffline && validated && reconnectListener != null) {
                reconnectListener.onReconnected();
            }
        }
    };

    public NetworkMonitor(Context context) {
        this.connectivityManager = (ConnectivityManager) context.getApplicationContext()
                .getSystemService(Context.CONNECTIVITY_SERVICE);
        this.currentlyOnline = checkCurrentConnectivity();
        this.onlineLiveData.postValue(currentlyOnline);
    }

    public void setOnReconnectListener(OnReconnectListener listener) {
        this.reconnectListener = listener;
    }

    public void start() {
        if (connectivityManager == null) return;
        try {
            NetworkRequest request = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            connectivityManager.registerNetworkCallback(request, callback);
        } catch (Exception ignored) {
            // Fallback to polling via checkCurrentConnectivity()
        }
    }

    public boolean isOnline() {
        currentlyOnline = checkCurrentConnectivity();
        return currentlyOnline;
    }

    public LiveData<Boolean> observeOnline() {
        return onlineLiveData;
    }

    private boolean checkCurrentConnectivity() {
        if (connectivityManager == null) return false;
        try {
            Network active = connectivityManager.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return false;
        }
    }
}
