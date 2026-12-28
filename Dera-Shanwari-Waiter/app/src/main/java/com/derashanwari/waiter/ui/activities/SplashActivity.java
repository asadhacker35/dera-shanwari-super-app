package com.derashanwari.waiter.ui.activities;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.auth.WaiterAuthManager;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;

/**
 * Instant offline-first entry screen.
 * Opens directly into MainActivity using cached Room WaiterSessionEntity without waiting for internet.
 */
public class SplashActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_splash);

        WaiterAuthManager authManager = new WaiterAuthManager(this);
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (isFinishing() || isDestroyed()) return;
            authManager.checkCachedSessionForInstantLaunch(new WaiterAuthManager.AuthCallback() {
                @Override
                public void onSuccess(WaiterSessionEntity session) {
                    startActivity(new Intent(SplashActivity.this, MainActivity.class));
                    finish();
                }

                @Override
                public void onError(String message) {
                    startActivity(new Intent(SplashActivity.this, LoginActivity.class));
                    finish();
                }
            });
        }, 350);
    }
}
