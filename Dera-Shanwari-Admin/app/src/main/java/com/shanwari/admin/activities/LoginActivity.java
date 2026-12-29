package com.shanwari.admin.activities;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.GoogleAuthProvider;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.BuildConfig;
import com.shanwari.admin.R;
import com.shanwari.admin.auth.AuthSessionManager;

public class LoginActivity extends AppCompatActivity {
    private GoogleSignInClient googleSignInClient;
    private TextView txtError;
    private ProgressBar progress;
    private MaterialButton btnSignIn;
    private MaterialButton btnSwitch;
    private boolean pendingApproval = false;

    private final ActivityResultLauncher<Intent> signInLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                try {
                    GoogleSignInAccount account = task.getResult(ApiException.class);
                    if (account != null && account.getIdToken() != null) {
                        firebaseAuthWithGoogle(account.getIdToken());
                    } else {
                        showError("Google Sign-In did not return an ID token. Verify SHA-1 fingerprint & google-services.json.");
                    }
                } catch (ApiException e) {
                    showError("Google Sign-In failed (code " + e.getStatusCode() + "). Ensure debug/release SHA-1 is registered in Firebase Console for com.shanwari.admin.");
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_login);

        txtError = findViewById(R.id.txtLoginError);
        progress = findViewById(R.id.progressLogin);
        btnSignIn = findViewById(R.id.btnGoogleSignIn);
        btnSwitch = findViewById(R.id.btnSignOutWrong);

        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(BuildConfig.FIREBASE_WEB_CLIENT_ID)
                .requestEmail()
                .build();
        googleSignInClient = GoogleSignIn.getClient(this, gso);

        btnSignIn.setOnClickListener(v -> {
            if (pendingApproval) {
                setLoading(true);
                AuthSessionManager.verifyCurrentSession(this, authCallback());
            } else {
                launchGoogleSignIn();
            }
        });
        btnSwitch.setOnClickListener(v -> {
            pendingApproval = false;
            AuthSessionManager.signOut(this);
            googleSignInClient.signOut().addOnCompleteListener(t -> launchGoogleSignIn());
        });

        if (!AdminApp.getInstance().isFirebaseReady()) {
            showError("Place your Firebase-downloaded google-services.json inside Dera-Shanwari-Admin/app/ before signing in.");
        }
    }

    private void launchGoogleSignIn() {
        txtError.setVisibility(View.GONE);
        setLoading(true);
        if (!AdminApp.getInstance().isFirebaseReady()) {
            setLoading(false);
            showError("Firebase config missing: add app/google-services.json for com.shanwari.admin and rebuild.");
            return;
        }
        signInLauncher.launch(googleSignInClient.getSignInIntent());
    }

    private void firebaseAuthWithGoogle(String idToken) {
        AuthCredential credential = GoogleAuthProvider.getCredential(idToken, null);
        FirebaseAuth.getInstance().signInWithCredential(credential)
                .addOnSuccessListener(authResult -> AuthSessionManager.verifyCurrentSession(this, authCallback()))
                .addOnFailureListener(e -> {
                    setLoading(false);
                    showError("Firebase sign-in failed. Please retry.");
                });
    }

    private AuthSessionManager.AuthCheckCallback authCallback() {
        return new AuthSessionManager.AuthCheckCallback() {
            @Override
            public void onAuthorized(String uid, String email, String displayName, String role, boolean isOwner) {
                runOnUiThread(() -> {
                    setLoading(false);
                    startActivity(new Intent(LoginActivity.this, MainActivity.class));
                    overridePendingTransition(R.anim.fade_in, R.anim.fade_out);
                    finish();
                });
            }

            @Override
            public void onUnauthorized(String email, String reason) {
                runOnUiThread(() -> {
                    setLoading(false);
                    pendingApproval = false;
                    btnSwitch.setVisibility(View.VISIBLE);
                    showError(reason);
                });
            }

            @Override
            public void onPendingApproval(String email, String reason) {
                runOnUiThread(() -> {
                    setLoading(false);
                    pendingApproval = true;
                    btnSignIn.setText("Check Approval Again / منظوری دوبارہ چیک کریں");
                    btnSwitch.setVisibility(View.VISIBLE);
                    showError(reason);
                });
            }
        };
    }

    private void setLoading(boolean loading) {
        progress.setVisibility(loading ? View.VISIBLE : View.GONE);
        btnSignIn.setEnabled(!loading);
    }

    private void showError(String message) {
        setLoading(false);
        txtError.setText(message);
        txtError.setVisibility(View.VISIBLE);
    }
}
