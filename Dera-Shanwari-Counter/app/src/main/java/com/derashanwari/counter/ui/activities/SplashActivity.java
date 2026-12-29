package com.derashanwari.counter.ui.activities;

import android.content.Intent;
import android.os.Bundle;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.auth.CounterAuthManager;
import com.derashanwari.counter.data.local.CounterSessionEntity;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;

/**
 * Offline-First Splash Launcher:
 * Immediately checks cached Room CounterSessionEntity.
 * If valid cached Counter staff session exists, launches MainActivity DIRECTLY
 * without waiting for internet connectivity, while triggering background online re-verification.
 */
public class SplashActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_splash);

        TextView tvStatus = findViewById(R.id.tvSplashStatus);
        CounterAuthManager authManager = new CounterAuthManager(this);

        authManager.checkOfflineSessionAsync(new CounterAuthManager.AuthCallback() {
            @Override
            public void onSuccess(CounterSessionEntity session, boolean verifiedOnline) {
                runOnUiThread(() -> {
                    tvStatus.setText(tvStatus.getContext().getString(R.string.java_welcome, session.displayName));
                    // Background re-verification when online; never blocks offline startup!
                    FirebaseUser fbUser = FirebaseAuth.getInstance().getCurrentUser();
                    if (fbUser != null && CounterApp.getInstance().getNetworkMonitor().isOnline()) {
                        authManager.verifyCounterRoleOnline(fbUser, new CounterAuthManager.AuthCallback() {
                            @Override
                            public void onSuccess(CounterSessionEntity updated, boolean online) {}
                            @Override
                            public void onDenied(String reason) {}
                        });
                    }
                    startActivity(new Intent(SplashActivity.this, MainActivity.class));
                    finish();
                });
            }

            @Override
            public void onDenied(String reason) {
                runOnUiThread(() -> {
                    startActivity(new Intent(SplashActivity.this, LoginActivity.class));
                    finish();
                });
            }
        });
    }
}
