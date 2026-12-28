package com.shanwari.admin.activities;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;

import androidx.appcompat.app.AppCompatActivity;

import com.shanwari.admin.AdminApp;
import com.shanwari.admin.R;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.utils.AnimationUtilsHelper;

/**
 * Offline-First Splash screen:
 * Launches MainActivity directly from cached verified Room session with zero blocking network wait,
 * while re-verifying permissions in the background when online.
 */
public class SplashActivity extends AppCompatActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_splash);

        View logo = findViewById(R.id.imgSplashLogo);
        View title = findViewById(R.id.txtSplashTitle);
        if (!AnimationUtilsHelper.isReduceMotionEnabled(this)) {
            logo.setAlpha(0f);
            logo.setScaleX(0.86f);
            logo.setScaleY(0.86f);
            logo.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(300).start();
            title.setAlpha(0f);
            title.animate().alpha(1f).setStartDelay(120).setDuration(240).start();
        }

        new Handler(Looper.getMainLooper()).postDelayed(this::routeNext, 350);
    }

    private void routeNext() {
        AuthSessionManager.checkCachedSessionAsync(this, new AuthSessionManager.AuthCheckCallback() {
            @Override
            public void onAuthorized(String uid, String email, String displayName, String role, boolean isOwner) {
                runOnUiThread(() -> {
                    openActivity(MainActivity.class);
                    if (AdminApp.getInstance() != null && AdminApp.getInstance().getNetworkMonitor() != null
                            && AdminApp.getInstance().getNetworkMonitor().isOnline()) {
                        AuthSessionManager.verifyCurrentSession(getApplicationContext(), new AuthSessionManager.AuthCheckCallback() {
                            @Override
                            public void onAuthorized(String u, String e, String d, String r, boolean o) {}
                            @Override
                            public void onUnauthorized(String e, String reason) {}
                        });
                    }
                });
            }

            @Override
            public void onUnauthorized(String email, String reason) {
                runOnUiThread(() -> openActivity(LoginActivity.class));
            }
        });
    }

    private void openActivity(Class<?> cls) {
        if (isFinishing() || isDestroyed()) return;
        startActivity(new Intent(this, cls));
        overridePendingTransition(R.anim.fade_in, R.anim.fade_out);
        finish();
    }
}
