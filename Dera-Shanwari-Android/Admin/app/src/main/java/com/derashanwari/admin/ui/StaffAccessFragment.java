package com.derashanwari.admin.ui;

import android.app.AlertDialog;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.derashanwari.admin.adapters.DeviceApprovalAdapter;
import com.derashanwari.admin.adapters.StaffAccessAdapter;
import com.derashanwari.admin.databinding.DialogAuthorizeStaffBinding;
import com.derashanwari.admin.databinding.FragmentStaffBinding;
import com.derashanwari.admin.models.DeviceAuthModel;
import com.derashanwari.admin.models.StaffAccessModel;
import com.derashanwari.admin.repository.AdminRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.List;

public class StaffAccessFragment extends Fragment {

    private static final String[] ROLES = {"counter", "manager", "cashier", "waiter", "rider", "kitchen"};

    private FragmentStaffBinding binding;
    private AdminRepository repository;
    private StaffAccessAdapter staffAdapter;
    private DeviceApprovalAdapter deviceAdapter;
    private ListenerRegistration staffListener;
    private ListenerRegistration deviceListener;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        binding = FragmentStaffBinding.inflate(inflater, container, false);
        repository = new AdminRepository();

        staffAdapter = new StaffAccessAdapter(new StaffAccessAdapter.Listener() {
            @Override
            public void onToggleActive(StaffAccessModel staff) {
                boolean isActive = staff.active && "active".equalsIgnoreCase(staff.status);
                repository.updateStaffStatus(staff.email, isActive ? "suspended" : "active", !isActive)
                        .addOnSuccessListener(v -> Toast.makeText(requireContext(), "Updated " + staff.email, Toast.LENGTH_SHORT).show());
            }

            @Override
            public void onRevoke(StaffAccessModel staff) {
                repository.updateStaffStatus(staff.email, "revoked", false)
                        .addOnSuccessListener(v -> Toast.makeText(requireContext(), "Revoked " + staff.email, Toast.LENGTH_SHORT).show());
            }
        });

        deviceAdapter = new DeviceApprovalAdapter(new DeviceApprovalAdapter.Listener() {
            @Override
            public void onApprove(DeviceAuthModel device) {
                repository.updateDeviceAuthorization(device.deviceId, true)
                        .addOnSuccessListener(v -> Toast.makeText(requireContext(), "Approved device " + device.deviceId, Toast.LENGTH_SHORT).show());
            }

            @Override
            public void onRevoke(DeviceAuthModel device) {
                repository.updateDeviceAuthorization(device.deviceId, false)
                        .addOnSuccessListener(v -> Toast.makeText(requireContext(), "Revoked device " + device.deviceId, Toast.LENGTH_SHORT).show());
            }
        });

        binding.rvStaffList.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvStaffList.setAdapter(staffAdapter);

        binding.rvDevicesList.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvDevicesList.setAdapter(deviceAdapter);

        binding.btnAddStaff.setOnClickListener(v -> showAuthorizeDialog());

        staffListener = repository.listenAuthorizedStaff(new AdminRepository.DataCallback<StaffAccessModel>() {
            @Override
            public void onData(List<StaffAccessModel> items) {
                if (binding == null) return;
                staffAdapter.submitList(items);
                binding.tvStaffEmpty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onError(Exception e) {}
        });

        deviceListener = repository.listenDevices(new AdminRepository.DataCallback<DeviceAuthModel>() {
            @Override
            public void onData(List<DeviceAuthModel> items) {
                if (binding == null) return;
                deviceAdapter.submitList(items);
                binding.tvDevicesEmpty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onError(Exception e) {}
        });

        return binding.getRoot();
    }

    private void showAuthorizeDialog() {
        DialogAuthorizeStaffBinding db = DialogAuthorizeStaffBinding.inflate(getLayoutInflater());
        ArrayAdapter<String> roleAdapter = new ArrayAdapter<>(requireContext(), android.R.layout.simple_spinner_dropdown_item, ROLES);
        db.spinnerStaffRole.setAdapter(roleAdapter);

        new AlertDialog.Builder(requireContext())
                .setTitle("Authorize Staff Gmail")
                .setView(db.getRoot())
                .setPositiveButton("Save Authorization", (d, which) -> {
                    String email = db.etStaffGmail.getText().toString().trim();
                    String name = db.etStaffName.getText().toString().trim();
                    String role = ROLES[db.spinnerStaffRole.getSelectedItemPosition()];
                    if (!email.contains("@")) {
                        Toast.makeText(requireContext(), "Enter a valid Gmail address", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    repository.authorizeStaffEmail(email, name, role, db.cbReleaseTables.isChecked(), db.cbManageOffers.isChecked())
                            .addOnSuccessListener(v -> Toast.makeText(requireContext(), "Authorized " + email + " as " + role, Toast.LENGTH_SHORT).show())
                            .addOnFailureListener(e -> Toast.makeText(requireContext(), "Failed: " + e.getMessage(), Toast.LENGTH_LONG).show());
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    @Override
    public void onDestroyView() {
        super.onDestroyView();
        if (staffListener != null) staffListener.remove();
        if (deviceListener != null) deviceListener.remove();
        binding = null;
    }
}
