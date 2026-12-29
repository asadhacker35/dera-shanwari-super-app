package com.shanwari.rider.activities;

import android.content.Intent;
import android.os.Bundle;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

import com.shanwari.rider.R;
import com.shanwari.rider.auth.RiderAuthManager;

/**
 * Splash screen resolving cached offline or live Firebase/Phone Rider session.
 * Launches directly into MainActivity when Rider was previously approved (even offline).
 */
public class SplashActivity extends AppCompatActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_splash);

        TextView tvStatus = findViewById(R.id.tvSplashStatus);
        tvStatus.setText(R.string.java_verifying_rider_session);

        RiderAuthManager.getInstance(this).resolveCurrentSessionAsync(res -> {
            if (isFinishing() || isDestroyed()) return;
            if (res.state == RiderAuthManager.SessionState.APPROVED && res.profile != null) {
                Intent i = new Intent(this, MainActivity.class);
                i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                startActivity(i);
            } else {
                Intent i = new Intent(this, LoginActivity.class);
                i.putExtra(LoginActivity.EXTRA_INITIAL_STATE, res.state.name());
                i.putExtra(LoginActivity.EXTRA_INITIAL_MESSAGE, res.message);
                i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                startActivity(i);
            }
            finish();
        });
    }
}
