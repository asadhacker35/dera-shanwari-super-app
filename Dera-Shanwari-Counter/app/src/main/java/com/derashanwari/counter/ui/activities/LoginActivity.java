package com.derashanwari.counter.ui.activities;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.counter.BuildConfig;
import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.auth.CounterAuthManager;
import com.derashanwari.counter.data.local.CounterSessionEntity;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;

public class LoginActivity extends AppCompatActivity {

    private CounterAuthManager authManager;
    private GoogleSignInClient googleSignInClient;
    private MaterialButton btnSignIn;
    private ProgressBar progressBar;
    private TextView tvError;
    private boolean pendingApproval = false;

    private final ActivityResultLauncher<Intent> signInLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                try {
                    GoogleSignInAccount account = task.getResult(ApiException.class);
                    if (account == null || account.getIdToken() == null) {
                        showError("Google Sign-In did not return an ID token. Verify SHA-1 fingerprint is registered in Firebase for com.derashanwari.counter.");
                        return;
                    }
                    setLoading(true);
                    authManager.signInWithGoogleIdToken(account.getIdToken(), new CounterAuthManager.AuthCallback() {
                        @Override
                        public void onSuccess(CounterSessionEntity session, boolean verifiedOnline) {
                            runOnUiThread(() -> {
                                CounterApp.getInstance().getRepository().refreshAllFromServerAsync(null);
                                startActivity(new Intent(LoginActivity.this, MainActivity.class));
                                finish();
                            });
                        }

                        @Override
                        public void onDenied(String reason) {
                            runOnUiThread(() -> {
                                pendingApproval = false;
                                googleSignInClient.signOut();
                                showError(reason);
                            });
                        }

                        @Override
                        public void onPendingApproval(String reason) {
                            runOnUiThread(() -> showPending(reason));
                        }
                    });
                } catch (ApiException e) {
                    showError("Google Sign-In failed (code " + e.getStatusCode() + "). Ensure SHA-1 is added in Firebase Console for com.derashanwari.counter.");
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_login);

        authManager = new CounterAuthManager(this);
        btnSignIn = findViewById(R.id.btnGoogleSignIn);
        progressBar = findViewById(R.id.progressLogin);
        tvError = findViewById(R.id.tvLoginError);

        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(BuildConfig.WEB_CLIENT_ID)
                .requestEmail()
                .build();
        googleSignInClient = GoogleSignIn.getClient(this, gso);

        btnSignIn.setOnClickListener(v -> {
            tvError.setVisibility(View.GONE);
            setLoading(true);
            if (pendingApproval) {
                checkApprovalAgain();
            } else {
                signInLauncher.launch(googleSignInClient.getSignInIntent());
            }
        });
    }

    private void setLoading(boolean loading) {
        btnSignIn.setEnabled(!loading);
        progressBar.setVisibility(loading ? View.VISIBLE : View.GONE);
    }

    private void showPending(String msg) {
        pendingApproval = true;
        setLoading(false);
        btnSignIn.setText("Check Approval Again / منظوری دوبارہ چیک کریں");
        tvError.setText(msg);
        tvError.setVisibility(View.VISIBLE);
    }

    private void checkApprovalAgain() {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user == null) {
            pendingApproval = false;
            signInLauncher.launch(googleSignInClient.getSignInIntent());
            return;
        }
        authManager.verifyCounterRoleOnline(user, new CounterAuthManager.AuthCallback() {
            @Override
            public void onSuccess(CounterSessionEntity session, boolean verifiedOnline) {
                runOnUiThread(() -> {
                    CounterApp.getInstance().getRepository().refreshAllFromServerAsync(null);
                    startActivity(new Intent(LoginActivity.this, MainActivity.class));
                    finish();
                });
            }

            @Override
            public void onDenied(String reason) {
                runOnUiThread(() -> {
                    pendingApproval = false;
                    googleSignInClient.signOut();
                    showError(reason);
                });
            }

            @Override
            public void onPendingApproval(String reason) {
                runOnUiThread(() -> showPending(reason));
            }
        });
    }

    private void showError(String msg) {
        setLoading(false);
        tvError.setText(msg);
        tvError.setVisibility(View.VISIBLE);
    }
}
