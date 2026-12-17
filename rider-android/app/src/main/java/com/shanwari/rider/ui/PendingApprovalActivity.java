package com.shanwari.rider.ui;

import android.content.Intent;
import android.os.Bundle;
import android.widget.TextView;
import android.widget.Toast;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.R;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.model.RiderProfile;
import com.shanwari.rider.service.RiderLocationService;

import java.util.Locale;

public class PendingApprovalActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private ListenerRegistration profileListener;
    private TextView txtTitle;
    private TextView txtInfo;
    private TextView txtDesc;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_pending_approval);

        repository = new RiderRepository(this);
        txtTitle = findViewById(R.id.txtApprovalTitle);
        txtInfo = findViewById(R.id.txtApprovalRiderInfo);
        txtDesc = findViewById(R.id.txtApprovalDesc);

        MaterialButton btnRefresh = findViewById(R.id.btnRefreshStatus);
        MaterialButton btnSignOut = findViewById(R.id.btnPendingSignOut);

        RiderLocationService.stopService(this);

        btnRefresh.setOnClickListener(v -> checkOnce());
        btnSignOut.setOnClickListener(v -> {
            repository.signOut(this);
            try {
                GoogleSignIn.getClient(this, new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                        .requestIdToken(FirebaseContract.OAUTH_WEB_CLIENT_ID)
                        .build()).signOut();
            } catch (Throwable ignored) {
            }
            startActivity(new Intent(this, LoginActivity.class));
            finish();
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            startActivity(new Intent(this, LoginActivity.class));
            finish();
            return;
        }
        profileListener = repository.listenRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
            @Override
            public void onSuccess(RiderProfile profile) {
                if (isFinishing() || isDestroyed()) return;
                renderProfile(profile);
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(PendingApprovalActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (profileListener != null) {
            profileListener.remove();
            profileListener = null;
        }
    }

    private void checkOnce() {
        FirebaseUser user = repository.currentUser();
        if (user == null) return;
        repository.fetchRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
            @Override
            public void onSuccess(RiderProfile profile) {
                if (isFinishing() || isDestroyed()) return;
                if (profile != null) renderProfile(profile);
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(PendingApprovalActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void renderProfile(RiderProfile p) {
        if (p == null) return;
        String statusUpper = (p.status != null ? p.status : "pending").toUpperCase(Locale.US);
        txtInfo.setText(p.name + " · " + p.phone + " (" + statusUpper + ")");
        if (p.isApproved()) {
            startActivity(new Intent(this, DashboardActivity.class));
            finish();
        } else if (p.isSuspended()) {
            txtTitle.setText(getString(R.string.suspended_title));
            txtDesc.setText(getString(R.string.suspended_desc));
        } else {
            txtTitle.setText(getString(R.string.pending_title));
            txtDesc.setText(getString(R.string.pending_desc));
        }
    }
}
