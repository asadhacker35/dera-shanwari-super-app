package com.derashanwari.waiter.ui.activities;

import android.content.Intent;
import android.os.Bundle;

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
        // Zahid hukum: cached session ho to direct open, loading delay nahi.
        authManager.checkCachedSessionForInstantLaunch(new WaiterAuthManager.AuthCallback() {
            @Override
            public void onSuccess(WaiterSessionEntity session) {
                if (isFinishing() || isDestroyed()) return;
                startActivity(new Intent(SplashActivity.this, MainActivity.class));
                finish();
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                startActivity(new Intent(SplashActivity.this, LoginActivity.class));
                finish();
            }
        });
    }
}
