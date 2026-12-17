package com.shanwari.rider.ui;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.app.NotificationManagerCompat;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.firebase.auth.FirebaseUser;
import com.shanwari.rider.BuildConfig;
import com.shanwari.rider.R;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.LocaleHelper;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.model.RiderProfile;
import com.shanwari.rider.service.RiderLocationService;

import java.util.Locale;

public class ProfileSettingsActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private TextView txtName, txtDetails, txtLocStatus, txtNotifStatus, txtVersion;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_profile_settings);

        repository = new RiderRepository(this);
        txtName = findViewById(R.id.txtProfName);
        txtDetails = findViewById(R.id.txtProfDetails);
        txtLocStatus = findViewById(R.id.txtProfLocationStatus);
        txtNotifStatus = findViewById(R.id.txtProfNotifStatus);
        txtVersion = findViewById(R.id.txtProfVersion);

        txtVersion.setText(getString(R.string.app_name) + " · v" + BuildConfig.VERSION_NAME
                + " (" + BuildConfig.APPLICATION_ID + ")");

        findViewById(R.id.btnLangEn).setOnClickListener(v -> applyLanguageAndRestart("en"));
        findViewById(R.id.btnLangUr).setOnClickListener(v -> applyLanguageAndRestart("ur"));

        findViewById(R.id.btnProfAppSettings).setOnClickListener(v -> {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getPackageName(), null));
                startActivity(intent);
            } catch (Throwable ignored) {
            }
        });

        findViewById(R.id.btnProfSignOut).setOnClickListener(v -> performSecureSignOut());

        BottomNavigationView nav = findViewById(R.id.bottomNav);
        bindBottomNav(nav, R.id.nav_profile);
    }

    private void applyLanguageAndRestart(String langCode) {
        LocaleHelper.setLanguage(this, langCode);
        Intent i = new Intent(this, SplashAuthActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(i);
        finish();
    }

    @Override
    protected void onStart() {
        super.onStart();
        refreshPermissions();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            finish();
            return;
        }
        repository.fetchRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
            @Override
            public void onSuccess(RiderProfile p) {
                if (isFinishing() || isDestroyed() || p == null) return;
                txtName.setText(p.name);
                txtDetails.setText(
                        "Phone: " + p.phone
                                + "\nEmail: " + (p.email.isEmpty() ? getString(R.string.unavailable) : p.email)
                                + "\nVehicle: " + p.vehicleType + " · Plate: " + (p.plateNumber.isEmpty() ? "--" : p.plateNumber)
                                + "\nApproval Status: " + (p.status != null ? p.status.toUpperCase(Locale.US) : "PENDING")
                                + "\nAvailability: " + (p.isOnline ? "Online" : "Offline")
                                + "\nRider ID: " + p.id
                );
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(ProfileSettingsActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void refreshPermissions() {
        boolean locOk = RiderLocationService.hasLocationPermission(this);
        txtLocStatus.setText(locOk
                ? "Location permission granted (shares live GPS only while Online)"
                : "Location permission denied — grant permission in Android Settings");

        boolean notifOk = true;
        try {
            notifOk = NotificationManagerCompat.from(this).areNotificationsEnabled();
        } catch (Throwable ignored) {
        }
        txtNotifStatus.setText(notifOk
                ? "Notifications enabled"
                : "Notifications disabled — enable in Android Settings");
    }

    private void performSecureSignOut() {
        RiderLocationService.stopService(this);
        repository.signOut(this);
        try {
            GoogleSignIn.getClient(this, new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                    .requestIdToken(FirebaseContract.OAUTH_WEB_CLIENT_ID)
                    .build()).signOut();
        } catch (Throwable ignored) {
        }
        Intent i = new Intent(this, LoginActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(i);
        finish();
    }
}
