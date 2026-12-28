package com.derashanwari.waiter.network;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;

import androidx.annotation.NonNull;
import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;

public class NetworkMonitor {

    private final ConnectivityManager cm;
    private final MutableLiveData<Boolean> onlineLiveData = new MutableLiveData<>();

    public NetworkMonitor(Context context) {
        this.cm = (ConnectivityManager) context.getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        onlineLiveData.postValue(checkOnlineNow());
        registerCallback();
    }

    public boolean checkOnlineNow() {
        if (cm == null) return false;
        try {
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return false;
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return false;
        }
    }

    public LiveData<Boolean> observeOnline() {
        return onlineLiveData;
    }

    private void registerCallback() {
        if (cm == null) return;
        try {
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            cm.registerNetworkCallback(req, new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    onlineLiveData.postValue(true);
                }

                @Override
                public void onLost(@NonNull Network network) {
                    onlineLiveData.postValue(checkOnlineNow());
                }

                @Override
                public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities caps) {
                    boolean hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                    onlineLiveData.postValue(hasInternet);
                }
            });
        } catch (Exception ignored) {
        }
    }
}
