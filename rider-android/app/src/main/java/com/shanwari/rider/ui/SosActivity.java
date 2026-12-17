package com.shanwari.rider.ui;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;

import com.google.android.gms.location.LocationServices;
import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.R;
import com.shanwari.rider.data.PhoneUtils;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.TimeUtils;
import com.shanwari.rider.model.RestaurantInfo;
import com.shanwari.rider.model.RiderProfile;
import com.shanwari.rider.model.RiderSosEvent;

import java.util.List;
import java.util.Locale;

public class SosActivity extends BaseRiderActivity {
    public static final String EXTRA_ACTIVE_ORDER_ID = "extra_active_order_id";

    private RiderRepository repository;
    private ListenerRegistration sosReg;

    private RiderProfile riderProfile;
    private RiderSosEvent currentOpenSos;
    private String activeOrderId = "";
    private String ownerPhone = "";
    private Double lastLat = null;
    private Double lastLng = null;

    private RadioGroup radioReasons;
    private EditText edtNote;
    private TextView txtResult, txtActiveSosStatus, txtActiveSosDetails;
    private LinearLayout cardActiveSos;
    private MaterialButton btnEmergencyCall;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_sos);

        repository = new RiderRepository(this);
        activeOrderId = getIntent() != null ? safe(getIntent().getStringExtra(EXTRA_ACTIVE_ORDER_ID)) : "";

        findViewById(R.id.btnSosBack).setOnClickListener(v -> finish());
        radioReasons = findViewById(R.id.radioSosReasons);
        edtNote = findViewById(R.id.edtSosNote);
        txtResult = findViewById(R.id.txtSosResult);
        cardActiveSos = findViewById(R.id.cardActiveSos);
        txtActiveSosStatus = findViewById(R.id.txtActiveSosStatus);
        txtActiveSosDetails = findViewById(R.id.txtActiveSosDetails);
        btnEmergencyCall = findViewById(R.id.btnEmergencyCallRestaurant);

        findViewById(R.id.btnSendSos).setOnClickListener(v -> confirmAndSendSos());
        findViewById(R.id.btnResolveSos).setOnClickListener(v -> showResolveDialog());
        btnEmergencyCall.setOnClickListener(v -> callRestaurant());

        ownerPhone = repository.getSessionStore().getRestaurantEmergencyPhone();
        updateCallButtonState();
        captureLastLocationIfPermitted();

        repository.fetchRestaurantInfo(new RiderRepository.Callback<RestaurantInfo>() {
            @Override
            public void onSuccess(RestaurantInfo info) {
                if (isFinishing() || isDestroyed()) return;
                if (info != null) {
                    ownerPhone = info.bestEmergencyNumber();
                    updateCallButtonState();
                }
            }

            @Override
            public void onError(String message) {}
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            finish();
            return;
        }
        repository.fetchRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
            @Override
            public void onSuccess(RiderProfile data) {
                if (isFinishing() || isDestroyed()) return;
                riderProfile = data;
            }

            @Override
            public void onError(String message) {}
        });

        sosReg = repository.listenOpenSos(user.getUid(), new RiderRepository.Callback<List<RiderSosEvent>>() {
            @Override
            public void onSuccess(List<RiderSosEvent> list) {
                if (isFinishing() || isDestroyed()) return;
                currentOpenSos = null;
                if (list != null) {
                    for (RiderSosEvent s : list) {
                        if (!"resolved".equals(s.status)) {
                            currentOpenSos = s;
                            break;
                        }
                    }
                }
                if (currentOpenSos != null) {
                    cardActiveSos.setVisibility(View.VISIBLE);
                    String statusUpper = (currentOpenSos.status != null ? currentOpenSos.status : "open").toUpperCase(Locale.US);
                    txtActiveSosStatus.setText("Active SOS · " + statusUpper);
                    txtActiveSosDetails.setText(
                            currentOpenSos.reason + " · " + TimeUtils.formatKarachiShort(currentOpenSos.createdAt)
                                    + (currentOpenSos.message.isEmpty() ? "" : "\n" + currentOpenSos.message)
                    );
                } else {
                    cardActiveSos.setVisibility(View.GONE);
                }
            }

            @Override
            public void onError(String message) {}
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (sosReg != null) {
            sosReg.remove();
            sosReg = null;
        }
    }

    private void confirmAndSendSos() {
        if (isFinishing() || isDestroyed()) return;
        final String reason = selectedReasonText();
        new AlertDialog.Builder(this)
                .setTitle("Confirm SOS Alert")
                .setMessage("Send emergency SOS alert (" + reason + ") to Dera Shanwari Admin?")
                .setPositiveButton(R.string.confirm, (d, w) -> sendSos(reason))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void sendSos(String reason) {
        if (riderProfile == null) {
            Toast.makeText(this, "Rider profile still loading…", Toast.LENGTH_SHORT).show();
            return;
        }
        String note = edtNote.getText().toString().trim();
        repository.sendSosAlert(riderProfile, activeOrderId, reason, note, lastLat, lastLng,
                new RiderRepository.VoidCallback() {
                    @Override
                    public void onSuccess(boolean committedOnline) {
                        if (isFinishing() || isDestroyed()) return;
                        txtResult.setVisibility(View.VISIBLE);
                        if (committedOnline) {
                            txtResult.setTextColor(ContextCompat.getColor(SosActivity.this, R.color.online_green));
                            txtResult.setText("SOS sent — received by Dera Shanwari Admin.");
                        } else {
                            txtResult.setTextColor(ContextCompat.getColor(SosActivity.this, R.color.sync_amber));
                            txtResult.setText("SOS queued — not yet received by Admin (device offline).");
                        }
                    }

                    @Override
                    public void onError(String message, boolean conflict) {
                        if (isFinishing() || isDestroyed()) return;
                        txtResult.setVisibility(View.VISIBLE);
                        txtResult.setTextColor(ContextCompat.getColor(SosActivity.this, R.color.sos_red_dark));
                        txtResult.setText("SOS failed: " + message);
                    }
                });
    }

    private void showResolveDialog() {
        if (currentOpenSos == null || isFinishing() || isDestroyed()) return;
        final EditText edt = new EditText(this);
        edt.setHint("Reason for resolving/cancelling SOS");
        new AlertDialog.Builder(this)
                .setTitle("Resolve SOS Alert")
                .setView(edt)
                .setPositiveButton(R.string.confirm, (d, w) -> {
                    String r = edt.getText().toString().trim();
                    if (r.isEmpty()) r = "Resolved by rider";
                    repository.resolveSosAlert(currentOpenSos.id, r, new RiderRepository.VoidCallback() {
                        @Override
                        public void onSuccess(boolean committedOnline) {
                            if (isFinishing() || isDestroyed()) return;
                            Toast.makeText(SosActivity.this, "SOS resolved (audit history kept).", Toast.LENGTH_SHORT).show();
                        }

                        @Override
                        public void onError(String message, boolean conflict) {
                            if (isFinishing() || isDestroyed()) return;
                            Toast.makeText(SosActivity.this, message, Toast.LENGTH_SHORT).show();
                        }
                    });
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void updateCallButtonState() {
        String clean = PhoneUtils.cleanDialNumber(ownerPhone);
        if (clean.isEmpty()) {
            btnEmergencyCall.setEnabled(false);
            btnEmergencyCall.setText("Emergency Phone Not Configured by Admin");
        } else {
            btnEmergencyCall.setEnabled(true);
            btnEmergencyCall.setText(getString(R.string.sos_call_restaurant) + " (" + clean + ")");
        }
    }

    private void callRestaurant() {
        try {
            String clean = PhoneUtils.cleanDialNumber(ownerPhone);
            if (clean.isEmpty()) return;
            startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + clean)));
        } catch (Throwable ignored) {
            Toast.makeText(this, "No phone dialer app available.", Toast.LENGTH_SHORT).show();
        }
    }

    private void captureLastLocationIfPermitted() {
        boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) return;
        try {
            LocationServices.getFusedLocationProviderClient(this).getLastLocation()
                    .addOnSuccessListener(loc -> {
                        if (loc != null) {
                            lastLat = loc.getLatitude();
                            lastLng = loc.getLongitude();
                        }
                    })
                    .addOnFailureListener(e -> {});
        } catch (Throwable ignored) {}
    }

    private String selectedReasonText() {
        int id = radioReasons.getCheckedRadioButtonId();
        if (id == R.id.rbAccident) return "Accident / road emergency";
        if (id == R.id.rbSafety) return "Personal safety issue";
        if (id == R.id.rbMedical) return "Medical emergency";
        if (id == R.id.rbOther) return "Other";
        return "Vehicle breakdown";
    }

    private static String safe(String s) {
        return s != null ? s : "";
    }
}
