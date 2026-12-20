package com.derashanwari.admin.ui;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.admin.auth.SuperAdminAuthManager;
import com.derashanwari.admin.databinding.ActivityLoginBinding;
import com.derashanwari.admin.firebase.Constants;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.firebase.auth.FirebaseUser;

public class LoginActivity extends AppCompatActivity {

    private ActivityLoginBinding binding;
    private SuperAdminAuthManager authManager;

    private final ActivityResultLauncher<Intent> signInLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                try {
                    GoogleSignInAccount account = task.getResult(ApiException.class);
                    if (account != null && account.getIdToken() != null) {
                        firebaseSignIn(account);
                    } else {
                        showStatus("Google Sign-In did not return an ID token. Verify google-services.json and SHA-1.");
                        setLoading(false);
                    }
                } catch (ApiException e) {
                    showStatus("Google Sign-In cancelled or failed (code " + e.getStatusCode() + ").");
                    setLoading(false);
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityLoginBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        authManager = new SuperAdminAuthManager(this);

        binding.btnGoogleSignIn.setOnClickListener(v -> {
            setLoading(true);
            binding.cardAccessDenied.setVisibility(View.GONE);
            signInLauncher.launch(authManager.getSignInIntent());
        });

        binding.btnSignOutSwitch.setOnClickListener(v -> {
            setLoading(true);
            authManager.signOut(() -> {
                binding.cardAccessDenied.setVisibility(View.GONE);
                showStatus("Signed out. Please sign in with the Master Super Admin account.");
                setLoading(false);
            });
        });

        evaluateCurrentSession();
    }

    private void evaluateCurrentSession() {
        FirebaseUser user = authManager.getCurrentUser();
        if (user == null) return;
        if (authManager.isAuthorizedSuperAdmin(user)) {
            openMainPortal();
        } else {
            showAccessDenied(user.getEmail());
        }
    }

    private void firebaseSignIn(GoogleSignInAccount account) {
        authManager.signInWithGoogleAccount(account)
                .addOnSuccessListener(authResult -> {
                    setLoading(false);
                    FirebaseUser user = authResult.getUser();
                    if (authManager.isAuthorizedSuperAdmin(user)) {
                        openMainPortal();
                    } else {
                        showAccessDenied(user != null ? user.getEmail() : account.getEmail());
                    }
                })
                .addOnFailureListener(e -> {
                    setLoading(false);
                    showStatus("Firebase authentication failed: " + e.getMessage());
                });
    }

    private void showAccessDenied(String signedEmail) {
        binding.cardAccessDenied.setVisibility(View.VISIBLE);
        binding.tvAccessDeniedDetail.setText(
                "Signed in as " + (signedEmail != null ? signedEmail : "unknown") +
                ". Only the Master Super Admin (" + Constants.MASTER_SUPER_ADMIN_EMAIL +
                ") can access the Admin Portal."
        );
    }

    private void openMainPortal() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(intent);
        finish();
    }

    private void setLoading(boolean loading) {
        binding.progressAuth.setVisibility(loading ? View.VISIBLE : View.GONE);
        binding.btnGoogleSignIn.setEnabled(!loading);
    }

    private void showStatus(String msg) {
        binding.tvAuthStatus.setVisibility(View.VISIBLE);
        binding.tvAuthStatus.setText(msg);
    }
}
