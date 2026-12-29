package com.shanwari.rider.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;

import com.google.android.material.textfield.TextInputEditText;
import com.shanwari.rider.R;
import com.shanwari.rider.activities.MainActivity;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.RiderProfileEntity;
import com.shanwari.rider.utils.FormatUtils;

/**
 * Rider Profile & Vehicle Details screen with offline-queued profile updates.
 */
public class ProfileFragment extends Fragment {
    private TextView tvHeaderName;
    private TextView tvAccountMeta;
    private TextView tvStats;
    private TextInputEditText etName;
    private TextInputEditText etPhone;
    private TextInputEditText etEmail;
    private TextInputEditText etVehicle;
    private TextInputEditText etPlate;

    private RiderProfileEntity currentProfile;
    private boolean fieldsInitialized = false;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_profile, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        tvHeaderName = view.findViewById(R.id.tvProfileHeaderName);
        tvAccountMeta = view.findViewById(R.id.tvProfileAccountMeta);
        tvStats = view.findViewById(R.id.tvProfileStats);
        etName = view.findViewById(R.id.etProfileName);
        etPhone = view.findViewById(R.id.etProfilePhone);
        etEmail = view.findViewById(R.id.etProfileEmail);
        etVehicle = view.findViewById(R.id.etProfileVehicle);
        etPlate = view.findViewById(R.id.etProfilePlate);

        RiderRepository.getInstance(requireContext()).observeProfile().observe(getViewLifecycleOwner(), profile -> {
            if (profile == null) return;
            currentProfile = profile;
            tvHeaderName.setText(FormatUtils.safeText(profile.name, tvHeaderName.getContext().getString(R.string.app_name)));
            String phoneLabel = FormatUtils.safeText(profile.phone, "No phone");
            String emailLabel = FormatUtils.safeText(profile.email, "No Gmail linked");
            tvAccountMeta.setText(phoneLabel + "  •  " + emailLabel);
            tvStats.setText(tvStats.getContext().getString(R.string.java_account_status_total_deliveries, profile.status.toUpperCase(), profile.totalDeliveries));

            if (!fieldsInitialized) {
                fieldsInitialized = true;
                etName.setText(profile.name);
                etPhone.setText(profile.phone);
                if (etEmail != null) {
                    etEmail.setText(emailLabel);
                }
                etVehicle.setText(FormatUtils.safeText(profile.vehicleType, "Bike"));
                etPlate.setText(profile.plateNumber);
            }
        });

        view.findViewById(R.id.btnSaveProfile).setOnClickListener(v -> {
            if (currentProfile == null) return;
            String name = read(etName);
            String phone = read(etPhone);
            String vehicle = FormatUtils.safeText(read(etVehicle), "Bike");
            String plate = read(etPlate);
            if (name.length() < 2) {
                Toast.makeText(requireContext(), R.string.java_enter_your_full_name, Toast.LENGTH_SHORT).show();
                return;
            }
            RiderRepository.getInstance(requireContext()).queueProfileUpdate(
                    currentProfile.riderId, name, phone, vehicle, plate,
                    (ok, msg) -> {
                        if (isAdded()) Toast.makeText(requireContext(), msg, Toast.LENGTH_SHORT).show();
                    }
            );
        });

        view.findViewById(R.id.btnOpenSettingsFromProfile).setOnClickListener(v -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).openTab(MainActivity.TAB_SETTINGS, null);
            }
        });
    }

    private static String read(TextInputEditText et) {
        return et != null && et.getText() != null ? et.getText().toString().trim() : "";
    }
}
