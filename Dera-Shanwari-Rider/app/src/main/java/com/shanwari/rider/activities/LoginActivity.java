package com.shanwari.rider.activities;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.android.material.textfield.TextInputEditText;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.shanwari.rider.R;
import com.shanwari.rider.RiderApp;
import com.shanwari.rider.auth.RiderAuthManager;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.RiderPrefs;

/**
 * Native Rider Authentication, Registration, Waiting Approval, and Suspended Access screen.
 * Supports both Firebase Google Sign-In (authorizedEmails + riders/{uid}) and Counter Phone Access.
 */
public class LoginActivity extends AppCompatActivity {
    public static final String EXTRA_INITIAL_STATE = "initial_state";
    public static final String EXTRA_INITIAL_MESSAGE = "initial_message";

    private View cardSignIn;
    private View cardRegistration;
    private View cardApprovalStatus;
    private TextView tvLoginBanner;
    private TextView tvRegEmail;
    private TextView tvApprovalTitle;
    private TextView tvApprovalDesc;
    private ImageView imgApprovalIcon;
    private ProgressBar progressLogin;

    private TextInputEditText etPhoneName;
    private TextInputEditText etPhoneNumber;
    private TextInputEditText etPhoneEmail;
    private TextInputEditText etPhonePlate;

    private TextInputEditText etRegName;
    private TextInputEditText etRegPhone;
    private TextInputEditText etRegVehicle;
    private TextInputEditText etRegPlate;

    private GoogleSignInClient googleSignInClient;
    private ActivityResultLauncher<Intent> googleSignInLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_login);

        bindViews();
        configureGoogleSignIn();
        wireActions();

        String revoked = RiderPrefs.getInstance(this).getAuthRevokedReason();
        String initialMsg = getIntent().getStringExtra(EXTRA_INITIAL_MESSAGE);
        String initialState = getIntent().getStringExtra(EXTRA_INITIAL_STATE);

        if (revoked != null && !revoked.isEmpty()) {
            showBanner(revoked);
        } else if (initialMsg != null && !initialMsg.isEmpty()
                && !RiderAuthManager.SessionState.SIGNED_OUT.name().equals(initialState)) {
            showBanner(initialMsg);
        }

        if (initialState != null) {
            try {
                RiderAuthManager.SessionState st = RiderAuthManager.SessionState.valueOf(initialState);
                applySessionState(st, initialMsg);
                return;
            } catch (Exception ignored) {
            }
        }
        applySessionState(RiderAuthManager.SessionState.SIGNED_OUT, "");
    }

    private void bindViews() {
        cardSignIn = findViewById(R.id.cardSignIn);
        cardRegistration = findViewById(R.id.cardRegistration);
        cardApprovalStatus = findViewById(R.id.cardApprovalStatus);
        tvLoginBanner = findViewById(R.id.tvLoginBanner);
        tvRegEmail = findViewById(R.id.tvRegEmail);
        tvApprovalTitle = findViewById(R.id.tvApprovalTitle);
        tvApprovalDesc = findViewById(R.id.tvApprovalDesc);
        imgApprovalIcon = findViewById(R.id.imgApprovalIcon);
        progressLogin = findViewById(R.id.progressLogin);

        etPhoneName = findViewById(R.id.etPhoneName);
        etPhoneNumber = findViewById(R.id.etPhoneNumber);
        etPhoneEmail = findViewById(R.id.etPhoneEmail);
        etPhonePlate = findViewById(R.id.etPhonePlate);

        etRegName = findViewById(R.id.etRegName);
        etRegPhone = findViewById(R.id.etRegPhone);
        etRegVehicle = findViewById(R.id.etRegVehicle);
        etRegPlate = findViewById(R.id.etRegPlate);
    }

    private void configureGoogleSignIn() {
        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(RiderApp.WEB_OAUTH_CLIENT_ID)
                .requestEmail()
                .build();
        googleSignInClient = GoogleSignIn.getClient(this, gso);

        googleSignInLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                    try {
                        GoogleSignInAccount acct = task.getResult(ApiException.class);
                        if (acct != null && acct.getIdToken() != null) {
                            setLoading(true);
                            RiderAuthManager.getInstance(this).signInWithGoogleIdToken(acct.getIdToken(), this::onAuthResolved);
                        } else {
                            setLoading(false);
                            showBanner("Google Sign-In did not return an ID token. Check SHA-1 in Firebase Console.");
                        }
                    } catch (ApiException e) {
                        setLoading(false);
                        showBanner("Google Sign-In failed (code " + e.getStatusCode() + "). Verify SHA-1 fingerprint.");
                    }
                }
        );
    }

    private void wireActions() {
        findViewById(R.id.btnGoogleSignIn).setOnClickListener(v -> {
            hideBanner();
            googleSignInClient.signOut().addOnCompleteListener(t ->
                    googleSignInLauncher.launch(googleSignInClient.getSignInIntent()));
        });

        findViewById(R.id.btnPhoneRequest).setOnClickListener(v -> {
            hideBanner();
            String name = readText(etPhoneName);
            String phone = readText(etPhoneNumber);
            String email = readText(etPhoneEmail);
            String plate = readText(etPhonePlate);
            if (name.length() < 2 || phone.length() < 10) {
                showBanner("Enter Rider full name and a valid mobile number.");
                return;
            }
            setLoading(true);
            RiderAuthManager.getInstance(this).requestPhoneLogin(name, phone, email, "Bike", plate, this::onAuthResolved);
        });

        findViewById(R.id.btnSubmitRegistration).setOnClickListener(v -> {
            hideBanner();
            String name = readText(etRegName);
            String phone = readText(etRegPhone);
            String vehicle = FormatUtils.safeText(readText(etRegVehicle), "Bike");
            String plate = readText(etRegPlate);
            if (name.length() < 2 || phone.length() < 10) {
                showBanner("Please enter your full name and valid phone number.");
                return;
            }
            setLoading(true);
            RiderAuthManager.getInstance(this).submitRiderRegistration(name, phone, vehicle, plate, this::onAuthResolved);
        });

        findViewById(R.id.btnRefreshApproval).setOnClickListener(v -> {
            hideBanner();
            setLoading(true);
            RiderAuthManager.getInstance(this).resolveCurrentSessionAsync(this::onAuthResolved);
        });

        View.OnClickListener signOutClick = v -> {
            setLoading(true);
            RiderAuthManager.getInstance(this).signOutAsync(() -> {
                setLoading(false);
                googleSignInClient.signOut();
                applySessionState(RiderAuthManager.SessionState.SIGNED_OUT, "");
            });
        };
        findViewById(R.id.btnRegSignOut).setOnClickListener(signOutClick);
        findViewById(R.id.btnApprovalSignOut).setOnClickListener(signOutClick);
    }

    private void onAuthResolved(RiderAuthManager.AuthResolution res) {
        setLoading(false);
        if (res.state == RiderAuthManager.SessionState.APPROVED && res.profile != null) {
            Toast.makeText(this, this.getString(R.string.java_welcome, FormatUtils.safeText(res.profile.name, this.getString(R.string.java_rider))), Toast.LENGTH_SHORT).show();
            Intent i = new Intent(this, MainActivity.class);
            i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            startActivity(i);
            finish();
            return;
        }
        applySessionState(res.state, res.message);
    }

    private void applySessionState(RiderAuthManager.SessionState state, String message) {
        cardSignIn.setVisibility(View.GONE);
        cardRegistration.setVisibility(View.GONE);
        cardApprovalStatus.setVisibility(View.GONE);

        if (state == RiderAuthManager.SessionState.NEEDS_REGISTRATION) {
            cardRegistration.setVisibility(View.VISIBLE);
            FirebaseUser u = FirebaseAuth.getInstance().getCurrentUser();
            if (u != null) {
                tvRegEmail.setText(FormatUtils.safeText(u.getEmail(), ""));
                if (readText(etRegName).isEmpty() && u.getDisplayName() != null) {
                    etRegName.setText(u.getDisplayName());
                }
            }
        } else if (state == RiderAuthManager.SessionState.PENDING_APPROVAL) {
            cardApprovalStatus.setVisibility(View.VISIBLE);
            tvApprovalTitle.setText(R.string.waiting_approval_title);
            tvApprovalDesc.setText(FormatUtils.safeText(message, getString(R.string.waiting_approval_desc)));
            imgApprovalIcon.setColorFilter(ContextCompat.getColor(this, R.color.status_warning));
        } else if (state == RiderAuthManager.SessionState.SUSPENDED) {
            cardApprovalStatus.setVisibility(View.VISIBLE);
            tvApprovalTitle.setText(R.string.suspended_title);
            tvApprovalDesc.setText(FormatUtils.safeText(message, getString(R.string.suspended_desc)));
            imgApprovalIcon.setColorFilter(ContextCompat.getColor(this, R.color.status_danger));
        } else {
            cardSignIn.setVisibility(View.VISIBLE);
            if (message != null && !message.trim().isEmpty()) {
                showBanner(message);
            }
        }
    }

    private void setLoading(boolean loading) {
        progressLogin.setVisibility(loading ? View.VISIBLE : View.GONE);
    }

    private void showBanner(String msg) {
        tvLoginBanner.setText(msg);
        tvLoginBanner.setVisibility(View.VISIBLE);
    }

    private void hideBanner() {
        tvLoginBanner.setVisibility(View.GONE);
    }

    private static String readText(TextInputEditText et) {
        return et != null && et.getText() != null ? et.getText().toString().trim() : "";
    }
}
