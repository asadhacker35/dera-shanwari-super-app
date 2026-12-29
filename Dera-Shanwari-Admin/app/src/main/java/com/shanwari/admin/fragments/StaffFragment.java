package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.switchmaterial.SwitchMaterial;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.adapters.GenericRowAdapter;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.models.StaffMember;
import com.shanwari.admin.repositories.StaffRepository;
import com.shanwari.admin.services.RolePermissionHelper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class StaffFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final StaffRepository staffRepo = new StaffRepository();
    private GenericRowAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_list_screen, container, false);
        swipe = v.findViewById(R.id.swipeList);
        txtEmpty = v.findViewById(R.id.txtEmptyState);
        TextView banner = v.findViewById(R.id.txtListBanner);
        if (!AuthSessionManager.isVerifiedOwner()) {
            banner.setVisibility(View.VISIBLE);
            banner.setText(R.string.java_view_only_mode_only_the_super_admin_owner);
        }
        RecyclerView rv = v.findViewById(R.id.recyclerList);
        adapter = new GenericRowAdapter(row -> {
            if (row.payload instanceof StaffMember) {
                openPermissionDialog((StaffMember) row.payload);
            }
        });
        View fab = v.findViewById(R.id.fabAdd);
        if (fab != null && AuthSessionManager.isVerifiedOwner()) {
            fab.setVisibility(View.VISIBLE);
            fab.setContentDescription(getString(R.string.dlg_grant_gmail_access));
            fab.setOnClickListener(btn -> openGrantAccessDialog());
        }
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setAdapter(adapter);
        swipe.setOnRefreshListener(this::loadStaff);
        loadStaff();
        return v;
    }

    private void openGrantAccessDialog() {
        if (!RolePermissionHelper.canEditStaffPermissions(AuthSessionManager.isVerifiedOwner())) {
            Toast.makeText(getContext(), R.string.java_owner_super_admin_access_required, Toast.LENGTH_SHORT).show();
            return;
        }
        ScrollView sv = new ScrollView(requireContext());
        LinearLayout box = new LinearLayout(requireContext());
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 24, 48, 12);
        sv.addView(box);

        final android.widget.EditText etName = new android.widget.EditText(requireContext());
        etName.setHint(R.string.dlg_full_name);
        box.addView(etName);

        final android.widget.EditText etPhone = new android.widget.EditText(requireContext());
        etPhone.setHint(R.string.dlg_phone_hint);
        etPhone.setInputType(android.text.InputType.TYPE_CLASS_PHONE);
        box.addView(etPhone);

        final android.widget.EditText etEmail = new android.widget.EditText(requireContext());
        etEmail.setHint(R.string.dlg_gmail_hint);
        etEmail.setInputType(android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        box.addView(etEmail);

        final String[] roles = new String[]{"counter", "waiter", "rider", "kitchen", "manager", "admin"};
        final android.widget.Spinner spRole = new android.widget.Spinner(requireContext());
        spRole.setAdapter(new android.widget.ArrayAdapter<>(requireContext(), android.R.layout.simple_spinner_dropdown_item, roles));
        box.addView(spRole);

        new AlertDialog.Builder(requireContext())
                .setTitle(R.string.dlg_grant_gmail_role)
                .setView(sv)
                .setPositiveButton(R.string.dlg_authorize, (d, w) -> {
                    String name = etName.getText().toString().trim();
                    String phone = etPhone.getText().toString().trim();
                    String email = etEmail.getText().toString().trim();
                    String role = roles[spRole.getSelectedItemPosition()];
                    staffRepo.grantEmailAccess(requireContext(), name, phone, email, role, true,
                            new StaffRepository.ActionCallback() {
                                @Override public void onSuccess(String message) {
                                    Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show();
                                    loadStaff();
                                }
                                @Override public void onError(String message) {
                                    Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show();
                                }
                            });
                })
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    @Override
    public void onRefreshRequested() { loadStaff(); }

    private void loadStaff() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        staffRepo.fetchAllStaff(new StaffRepository.StaffListCallback() {
            @Override
            public void onSuccess(List<StaffMember> members) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                List<GenericRowAdapter.Row> rows = new ArrayList<>();
                for (StaffMember m : members) {
                    rows.add(new GenericRowAdapter.Row(
                            m.name,
                            m.role.toUpperCase() + (m.phone.isEmpty() ? "" : " · " + m.phone) + (m.email.isEmpty() ? "" : "\n" + m.email),
                            m.active ? "ACTIVE" : "INACTIVE",
                            m.active ? R.color.status_success_bg : R.color.status_danger_bg,
                            m.active ? R.color.status_success : R.color.status_danger,
                            m
                    ));
                }
                adapter.submitList(rows);
                txtEmpty.setVisibility(rows.isEmpty() ? View.VISIBLE : View.GONE);
            }
            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void openPermissionDialog(StaffMember member) {
        if (!RolePermissionHelper.canEditStaffPermissions(AuthSessionManager.isVerifiedOwner())) {
            Toast.makeText(getContext(), R.string.java_owner_super_admin_access_required_to_edit_permissions, Toast.LENGTH_SHORT).show();
            return;
        }
        ScrollView sv = new ScrollView(requireContext());
        LinearLayout box = new LinearLayout(requireContext());
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 24, 48, 12);
        sv.addView(box);

        SwitchMaterial swActive = new SwitchMaterial(requireContext());
        swActive.setText(R.string.java_account_active);
        swActive.setChecked(member.active);
        box.addView(swActive);

        Map<String, SwitchMaterial> permSwitches = new LinkedHashMap<>();
        for (String key : RolePermissionHelper.ALL_PERMISSION_KEYS) {
            SwitchMaterial sw = new SwitchMaterial(requireContext());
            sw.setText(RolePermissionHelper.getPermissionLabel(key));
            sw.setChecked(Boolean.TRUE.equals(member.permissions.get(key)));
            permSwitches.put(key, sw);
            box.addView(sw);
        }

        new AlertDialog.Builder(requireContext())
                .setTitle(getString(R.string.dlg_permissions, member.name))
                .setView(sv)
                .setPositiveButton(R.string.dlg_save, (d, w) -> {
                    Map<String, Boolean> updated = new LinkedHashMap<>();
                    for (Map.Entry<String, SwitchMaterial> e : permSwitches.entrySet()) {
                        updated.put(e.getKey(), e.getValue().isChecked());
                    }
                    staffRepo.updateStaffPermissions(requireContext(), member, updated, swActive.isChecked(),
                            new StaffRepository.ActionCallback() {
                                @Override public void onSuccess(String message) {
                                    Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
                                    loadStaff();
                                }
                                @Override public void onError(String message) {
                                    Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show();
                                }
                            });
                })
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }
}
