package com.shanwari.rider.data;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;

import androidx.annotation.NonNull;

public class NetworkMonitor {
    public interface Listener {
        void onNetworkChanged(boolean isOnline);
    }

    private final ConnectivityManager cm;
    private ConnectivityManager.NetworkCallback callback;

    public NetworkMonitor(@NonNull Context context) {
        this.cm = (ConnectivityManager) context.getApplicationContext()
                .getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    public boolean isOnlineNow() {
        try {
            if (cm == null) return false;
            Network network = cm.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            return caps != null && (
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                            || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                            || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
            );
        } catch (Throwable ignored) {
            return false;
        }
    }

    public void start(@NonNull final Listener listener) {
        if (cm == null) {
            listener.onNetworkChanged(false);
            return;
        }
        listener.onNetworkChanged(isOnlineNow());
        callback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                listener.onNetworkChanged(true);
            }

            @Override
            public void onLost(@NonNull Network network) {
                listener.onNetworkChanged(isOnlineNow());
            }
        };
        try {
            cm.registerNetworkCallback(new NetworkRequest.Builder().build(), callback);
        } catch (Throwable ignored) {}
    }

    public void stop() {
        if (cm != null && callback != null) {
            try {
                cm.unregisterNetworkCallback(callback);
            } catch (Throwable ignored) {}
            callback = null;
        }
    }
}
