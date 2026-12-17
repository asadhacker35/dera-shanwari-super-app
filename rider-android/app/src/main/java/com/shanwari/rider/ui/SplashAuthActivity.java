package com.shanwari.rider.ui;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.TextView;

import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.FirebaseUser;
import com.shanwari.rider.R;
import com.shanwari.rider.data.CrashShield;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.model.RiderProfile;

public class SplashAuthActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private ProgressBar progressBar;
    private TextView txtState;
    private MaterialButton btnRetry;
    private MaterialButton btnSignOut;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_splash_auth);

        progressBar = findViewById(R.id.progressSplash);
        txtState = findViewById(R.id.txtSplashState);
        btnRetry = findViewById(R.id.btnSplashRetry);
        btnSignOut = findViewById(R.id.btnSplashSignOut);

        try {
            repository = new RiderRepository(this);
        } catch (Throwable t) {
            showStartupError("Startup initialization failed: " + safeMsg(t));
            return;
        }

        // If the previous run encountered an uncaught crash, route to LoginActivity to surface diagnostics cleanly
        String lastCrash = CrashShield.getLastCrash(this);
        if (!lastCrash.isEmpty()) {
            progressBar.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                startActivity(new Intent(SplashAuthActivity.this, LoginActivity.class));
                finish();
            });
            return;
        }

        btnRetry.setOnClickListener(v -> routeSession());
        btnSignOut.setOnClickListener(v -> {
            try {
                repository.signOut(this);
            } catch (Throwable ignored) {}
            startActivity(new Intent(this, LoginActivity.class));
            finish();
        });

        progressBar.post(() -> {
            if (!isFinishing() && !isDestroyed()) {
                routeSession();
            }
        });
    }

    private void routeSession() {
        progressBar.setVisibility(View.VISIBLE);
        btnRetry.setVisibility(View.GONE);
        btnSignOut.setVisibility(View.GONE);
        txtState.setText(getString(R.string.loading));

        try {
            FirebaseUser user = repository.currentUser();
            if (user == null) {
                startActivity(new Intent(this, LoginActivity.class));
                finish();
                return;
            }

            repository.fetchRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
                @Override
                public void onSuccess(RiderProfile profile) {
                    if (isFinishing() || isDestroyed()) return;
                    if (profile == null) {
                        Intent i = new Intent(SplashAuthActivity.this, LoginActivity.class);
                        i.putExtra(LoginActivity.EXTRA_SHOW_ONBOARDING, true);
                        startActivity(i);
                        finish();
                    } else if (profile.isApproved()) {
                        startActivity(new Intent(SplashAuthActivity.this, DashboardActivity.class));
                        finish();
                    } else {
                        startActivity(new Intent(SplashAuthActivity.this, PendingApprovalActivity.class));
                        finish();
                    }
                }

                @Override
                public void onError(String message) {
                    if (isFinishing() || isDestroyed()) return;
                    showStartupError("Unable to load profile: " + message);
                }
            });
        } catch (Throwable t) {
            showStartupError("Session routing error: " + safeMsg(t));
        }
    }

    private void showStartupError(String message) {
        progressBar.setVisibility(View.GONE);
        txtState.setText(message);
        btnRetry.setVisibility(View.VISIBLE);
        btnSignOut.setVisibility(View.VISIBLE);
    }

    private static String safeMsg(Throwable t) {
        String m = t.getMessage();
        return (m != null && !m.trim().isEmpty()) ? m : t.getClass().getSimpleName();
    }
}
