package com.shanwari.rider.ui;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.tasks.Task;
import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.shanwari.rider.R;
import com.shanwari.rider.data.CrashShield;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.FirestoreClientProvider;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.model.RiderProfile;

public class LoginActivity extends BaseRiderActivity {
    public static final String EXTRA_SHOW_ONBOARDING = "extra_show_onboarding";

    private RiderRepository repository;
    private GoogleSignInClient googleSignInClient;

    private LinearLayout cardSignIn;
    private LinearLayout cardOnboarding;
    private LinearLayout cardPreviousCrash;
    private ProgressBar progressBar;
    private TextView txtError;
    private TextView txtCrashDetails;
    private TextView txtSignedInEmail;
    private EditText edtFullName;
    private EditText edtPhone;
    private EditText edtVehicleType;
    private EditText edtPlateNumber;

    private final ActivityResultLauncher<Intent> signInLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Intent data = result.getData();
                Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(data);
                try {
                    GoogleSignInAccount account = task.getResult(ApiException.class);
                    if (account != null && account.getIdToken() != null) {
                        firebaseAuthWithGoogle(account.getIdToken());
                    } else {
                        showError("Google Sign-In did not return an ID token.");
                    }
                } catch (ApiException e) {
                    if (e.getStatusCode() == CommonStatusCodes.DEVELOPER_ERROR) {
                        showError("Google Sign-In config mismatch (DEVELOPER_ERROR / 10). Add this build's SHA-1 fingerprint to com.shanwari.rider in Firebase Console.");
                    } else if (e.getStatusCode() == CommonStatusCodes.CANCELED) {
                        setLoading(false);
                    } else {
                        showError("Google Sign-In failed (code " + e.getStatusCode() + "). Check internet connection.");
                    }
                } catch (Throwable t) {
                    showError("Google Sign-In error: " + t.getMessage());
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_login);

        repository = new RiderRepository(this);
        cardSignIn = findViewById(R.id.cardSignIn);
        cardOnboarding = findViewById(R.id.cardOnboarding);
        cardPreviousCrash = findViewById(R.id.cardPreviousCrash);
        progressBar = findViewById(R.id.progressLogin);
        txtError = findViewById(R.id.txtLoginError);
        txtCrashDetails = findViewById(R.id.txtCrashDetails);
        txtSignedInEmail = findViewById(R.id.txtSignedInEmail);
        edtFullName = findViewById(R.id.edtFullName);
        edtPhone = findViewById(R.id.edtPhone);
        edtVehicleType = findViewById(R.id.edtVehicleType);
        edtPlateNumber = findViewById(R.id.edtPlateNumber);

        try {
            GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                    .requestIdToken(FirebaseContract.OAUTH_WEB_CLIENT_ID)
                    .requestEmail()
                    .build();
            googleSignInClient = GoogleSignIn.getClient(this, gso);
        } catch (Throwable t) {
            showError("Google Sign-In unavailable on this device: " + t.getMessage());
        }

        MaterialButton btnGoogleSignIn = findViewById(R.id.btnGoogleSignIn);
        MaterialButton btnSubmitReg = findViewById(R.id.btnSubmitRegistration);
        MaterialButton btnSwitch = findViewById(R.id.btnSwitchGoogleAccount);
        MaterialButton btnClearCrash = findViewById(R.id.btnClearCrashLog);

        btnGoogleSignIn.setOnClickListener(v -> {
            hideError();
            if (googleSignInClient == null) {
                showError("Google Sign-In client could not initialize. Check Google Play Services.");
                return;
            }
            setLoading(true);
            try {
                signInLauncher.launch(googleSignInClient.getSignInIntent());
            } catch (Throwable t) {
                showError("Unable to open Google Sign-In: " + t.getMessage());
            }
        });

        btnSubmitReg.setOnClickListener(v -> submitRegistration());

        btnSwitch.setOnClickListener(v -> {
            repository.signOut(this);
            if (googleSignInClient != null) {
                try {
                    googleSignInClient.signOut();
                } catch (Throwable ignored) {}
            }
            cardOnboarding.setVisibility(View.GONE);
            cardSignIn.setVisibility(View.VISIBLE);
        });

        btnClearCrash.setOnClickListener(v -> {
            CrashShield.clearLastCrash(this);
            cardPreviousCrash.setVisibility(View.GONE);
        });

        String crash = CrashShield.getLastCrash(this);
        if (!crash.isEmpty()) {
            cardPreviousCrash.setVisibility(View.VISIBLE);
            txtCrashDetails.setText(crash);
        }

        FirebaseUser existing = repository.currentUser();
        if (existing != null && getIntent() != null && getIntent().getBooleanExtra(EXTRA_SHOW_ONBOARDING, false)) {
            showOnboardingForUser(existing);
        }
    }

    private void firebaseAuthWithGoogle(String idToken) {
        setLoading(true);
        try {
            AuthCredential credential = GoogleAuthProvider.getCredential(idToken, null);
            FirestoreClientProvider.getAuth(this).signInWithCredential(credential)
                    .addOnSuccessListener(authResult -> {
                        if (isFinishing() || isDestroyed()) return;
                        FirebaseUser user = authResult.getUser();
                        if (user == null) {
                            showError("Firebase authentication returned empty user.");
                            return;
                        }
                        checkProfileAfterAuth(user);
                    })
                    .addOnFailureListener(e -> {
                        if (!isFinishing() && !isDestroyed()) {
                            showError("Firebase Auth error: " + e.getMessage());
                        }
                    });
        } catch (Throwable t) {
            showError("Firebase Auth failed: " + t.getMessage());
        }
    }

    private void checkProfileAfterAuth(FirebaseUser user) {
        repository.fetchRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
            @Override
            public void onSuccess(RiderProfile profile) {
                if (isFinishing() || isDestroyed()) return;
                setLoading(false);
                if (profile == null) {
                    showOnboardingForUser(user);
                } else if (profile.isApproved()) {
                    startActivity(new Intent(LoginActivity.this, DashboardActivity.class));
                    finish();
                } else {
                    startActivity(new Intent(LoginActivity.this, PendingApprovalActivity.class));
                    finish();
                }
            }

            @Override
            public void onError(String message) {
                if (!isFinishing() && !isDestroyed()) {
                    showError("Profile load failed: " + message);
                }
            }
        });
    }

    private void showOnboardingForUser(FirebaseUser user) {
        setLoading(false);
        cardSignIn.setVisibility(View.GONE);
        cardOnboarding.setVisibility(View.VISIBLE);
        txtSignedInEmail.setText(user.getEmail() != null ? user.getEmail() : user.getUid());
        if (user.getDisplayName() != null && edtFullName.getText().toString().trim().isEmpty()) {
            edtFullName.setText(user.getDisplayName());
        }
    }

    private void submitRegistration() {
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            showError("Session expired. Sign in with Google again.");
            return;
        }
        String name = edtFullName.getText().toString().trim();
        String phone = edtPhone.getText().toString().trim();
        String vehicle = edtVehicleType.getText().toString().trim();
        String plate = edtPlateNumber.getText().toString().trim();

        if (name.length() < 2) {
            edtFullName.setError("Enter full name");
            return;
        }
        if (phone.length() < 10) {
            edtPhone.setError("Enter valid phone (03XXXXXXXXX)");
            return;
        }

        hideError();
        setLoading(true);
        String email = user.getEmail() != null ? user.getEmail() : "";
        String photo = user.getPhotoUrl() != null ? user.getPhotoUrl().toString() : "";

        repository.registerPendingRider(
                user.getUid(), email, photo, name, phone, vehicle, plate,
                new RiderRepository.Callback<RiderProfile>() {
                    @Override
                    public void onSuccess(RiderProfile data) {
                        if (isFinishing() || isDestroyed()) return;
                        setLoading(false);
                        startActivity(new Intent(LoginActivity.this, PendingApprovalActivity.class));
                        finish();
                    }

                    @Override
                    public void onError(String message) {
                        if (!isFinishing() && !isDestroyed()) {
                            showError("Registration failed: " + message);
                        }
                    }
                }
        );
    }

    private void setLoading(boolean loading) {
        progressBar.setVisibility(loading ? View.VISIBLE : View.GONE);
    }

    private void showError(String msg) {
        setLoading(false);
        txtError.setText(msg);
        txtError.setVisibility(View.VISIBLE);
    }

    private void hideError() {
        txtError.setVisibility(View.GONE);
    }
}
