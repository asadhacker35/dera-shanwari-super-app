package com.derashanwari.waiter.ui.activities;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.waiter.BuildConfig;
import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.auth.WaiterAuthManager;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.android.material.button.MaterialButton;

public class LoginActivity extends AppCompatActivity {

    private GoogleSignInClient googleSignInClient;
    private WaiterAuthManager authManager;
    private MaterialButton btnGoogleSignIn;
    private ProgressBar progressLogin;
    private TextView tvLoginError;
    private boolean pendingApproval = false;

    private final ActivityResultLauncher<Intent> signInLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                try {
                    GoogleSignInAccount acct = task.getResult(ApiException.class);
                    if (acct == null || acct.getIdToken() == null) {
                        showError("Google Sign-In failed to return an ID token. Verify SHA-1 fingerprint for com.derashanwari.waiter in Firebase Console.");
                        return;
                    }
                    setLoading(true);
                    authManager.signInWithGoogleIdToken(acct.getIdToken(), new WaiterAuthManager.AuthCallback() {
                        @Override
                        public void onSuccess(WaiterSessionEntity session) {
                            setLoading(false);
                            if (WaiterApp.getInstance() != null && WaiterApp.getInstance().getRepository() != null) {
                                WaiterApp.getInstance().getRepository().triggerSilentSync();
                            }
                            startActivity(new Intent(LoginActivity.this, MainActivity.class));
                            finish();
                        }

                        @Override
                        public void onError(String message) {
                            setLoading(false);
                            pendingApproval = false;
                            googleSignInClient.signOut();
                            showError(message);
                        }

                        @Override
                        public void onPendingApproval(String message) {
                            setLoading(false);
                            showPending(message);
                        }
                    });
                } catch (ApiException e) {
                    setLoading(false);
                    showError("Google Sign-In error (code " + e.getStatusCode() + "). Ensure SHA-1 is registered for com.derashanwari.waiter.");
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_login);

        btnGoogleSignIn = findViewById(R.id.btnGoogleSignIn);
        progressLogin = findViewById(R.id.progressLogin);
        tvLoginError = findViewById(R.id.tvLoginError);

        authManager = new WaiterAuthManager(this);

        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(BuildConfig.WEB_CLIENT_ID)
                .requestEmail()
                .build();
        googleSignInClient = GoogleSignIn.getClient(this, gso);

        btnGoogleSignIn.setOnClickListener(v -> {
            tvLoginError.setVisibility(View.GONE);
            setLoading(true);
            if (pendingApproval) {
                authManager.revalidateOnlineQuietly(new WaiterAuthManager.AuthCallback() {
                    @Override
                    public void onSuccess(WaiterSessionEntity session) {
                        setLoading(false);
                        startActivity(new Intent(LoginActivity.this, MainActivity.class));
                        finish();
                    }

                    @Override
                    public void onError(String message) {
                        setLoading(false);
                        pendingApproval = false;
                        googleSignInClient.signOut();
                        showError(message);
                    }

                    @Override
                    public void onPendingApproval(String message) {
                        setLoading(false);
                        showPending(message);
                    }
                });
                return;
            }
            googleSignInClient.signOut().addOnCompleteListener(task -> {
                Intent intent = googleSignInClient.getSignInIntent();
                signInLauncher.launch(intent);
            });
        });
    }

    private void setLoading(boolean loading) {
        progressLogin.setVisibility(loading ? View.VISIBLE : View.GONE);
        btnGoogleSignIn.setEnabled(!loading);
    }

    private void showPending(String msg) {
        pendingApproval = true;
        btnGoogleSignIn.setText("Check Approval Again / منظوری دوبارہ چیک کریں");
        tvLoginError.setVisibility(View.VISIBLE);
        tvLoginError.setText(msg);
    }

    private void showError(String msg) {
        tvLoginError.setVisibility(View.VISIBLE);
        tvLoginError.setText(msg);
    }
}
