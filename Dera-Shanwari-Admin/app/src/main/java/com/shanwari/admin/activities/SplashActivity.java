package com.shanwari.admin.activities;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;

import androidx.appcompat.app.AppCompatActivity;

import com.shanwari.admin.R;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.utils.AnimationUtilsHelper;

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
            logo.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(380).start();
            title.setAlpha(0f);
            title.animate().alpha(1f).setStartDelay(160).setDuration(300).start();
        }

        new Handler(Looper.getMainLooper()).postDelayed(this::routeNext, 650);
    }

    private void routeNext() {
        if (AuthSessionManager.getCurrentUser() == null) {
            openActivity(LoginActivity.class);
            return;
        }
        AuthSessionManager.verifyCurrentSession(this, new AuthSessionManager.AuthCheckCallback() {
            @Override
            public void onAuthorized(String uid, String email, String displayName, String role, boolean isOwner) {
                openActivity(MainActivity.class);
            }

            @Override
            public void onUnauthorized(String email, String reason) {
                openActivity(LoginActivity.class);
            }
        });
    }

    private void openActivity(Class<?> cls) {
        startActivity(new Intent(this, cls));
        overridePendingTransition(R.anim.fade_in, R.anim.fade_out);
        finish();
    }
}
