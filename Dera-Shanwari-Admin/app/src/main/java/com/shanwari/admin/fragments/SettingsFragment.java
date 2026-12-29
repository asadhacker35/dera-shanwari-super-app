package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;

import com.google.android.material.button.MaterialButton;
import com.google.android.material.switchmaterial.SwitchMaterial;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.repositories.SettingsRepository;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.utils.FormatUtils;
import com.shanwari.admin.utils.PreferencesManager;
import com.shanwari.admin.utils.ThemePrefs;

import java.util.Locale;

/**
 * Admin profile, appearance mode, push toggle, live backend/SQL health check, and sign-out screen.
 */
public class SettingsFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final SettingsRepository settingsRepo = new SettingsRepository();
    private TextView txtHealthStatus;
    private MaterialButton btnLight, btnDark, btnSystem;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_settings, container, false);

        TextView txtEmail = v.findViewById(R.id.txtSettingsEmail);
        TextView txtRole = v.findViewById(R.id.txtSettingsRole);
        txtHealthStatus = v.findViewById(R.id.txtHealthStatus);

        txtEmail.setText(FormatUtils.safeText(AuthSessionManager.getVerifiedEmail(), txtEmail.getContext().getString(R.string.java_signed_in_admin)));
        txtRole.setText((AuthSessionManager.isVerifiedOwner() ? txtRole.getContext().getString(R.string.java_super_admin_owner) : FormatUtils.safeText(AuthSessionManager.getVerifiedRole(), txtRole.getContext().getString(R.string.java_staff)).toUpperCase(Locale.US)));

        btnLight = v.findViewById(R.id.btnThemeLight);
        btnDark = v.findViewById(R.id.btnThemeDark);
        btnSystem = v.findViewById(R.id.btnThemeSystem);

        btnLight.setOnClickListener(view -> applyTheme(ThemePrefs.MODE_LIGHT));
        btnDark.setOnClickListener(view -> applyTheme(ThemePrefs.MODE_DARK));
        btnSystem.setOnClickListener(view -> applyTheme(ThemePrefs.MODE_SYSTEM));
        highlightSelectedTheme(ThemePrefs.getSavedTheme(requireContext()));

        SwitchMaterial switchNotif = v.findViewById(R.id.switchNotif);
        switchNotif.setChecked(PreferencesManager.isNotificationsEnabled(requireContext()));
        switchNotif.setOnCheckedChangeListener((buttonView, isChecked) ->
                PreferencesManager.setNotificationsEnabled(requireContext(), isChecked));

        MaterialButton btnCheckHealth = v.findViewById(R.id.btnCheckHealth);
        btnCheckHealth.setOnClickListener(view -> runHealthCheck());

        MaterialButton btnLogout = v.findViewById(R.id.btnLogout);
        btnLogout.setOnClickListener(view -> confirmLogout());

        return v;
    }

    @Override
    public void onRefreshRequested() {
        runHealthCheck();
    }

    private void applyTheme(int mode) {
        if (!isAdded()) return;
        ThemePrefs.saveAndApplyTheme(requireContext(), mode);
        highlightSelectedTheme(mode);
    }

    private void highlightSelectedTheme(int mode) {
        btnLight.setStrokeWidth(mode == ThemePrefs.MODE_LIGHT ? 4 : 1);
        btnDark.setStrokeWidth(mode == ThemePrefs.MODE_DARK ? 4 : 1);
        btnSystem.setStrokeWidth(mode == ThemePrefs.MODE_SYSTEM ? 4 : 1);
    }

    private void runHealthCheck() {
        if (!isAdded()) return;
        String baseUrl = PreferencesManager.getApiBaseUrl(requireContext());
        txtHealthStatus.setText(txtHealthStatus.getContext().getString(R.string.java_checking, baseUrl));

        final StringBuilder report = new StringBuilder("Endpoint: ").append(baseUrl);
        settingsRepo.checkBackendHealth(requireContext(), new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                if (!isAdded()) return;
                report.append("\nBackend /health: OK (HTTP ").append(code).append(")");
                txtHealthStatus.setText(report.toString());
                checkSql(report);
            }

            @Override
            public void onError(int code, String errorMessage) {
                if (!isAdded()) return;
                report.append("\nBackend /health: FAIL (")
                        .append(code > 0 ? "HTTP " + code : FormatUtils.safeText(errorMessage, "network error"))
                        .append(")");
                txtHealthStatus.setText(report.toString());
                checkSql(report);
            }
        });
    }

    private void checkSql(StringBuilder report) {
        settingsRepo.checkSqlHealth(requireContext(), new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                if (!isAdded()) return;
                report.append("\nSQL /api/sql/health: OK (HTTP ").append(code).append(")");
                txtHealthStatus.setText(report.toString());
            }

            @Override
            public void onError(int code, String errorMessage) {
                if (!isAdded()) return;
                report.append("\nSQL /api/sql/health: FAIL (")
                        .append(code > 0 ? "HTTP " + code : FormatUtils.safeText(errorMessage, "network error"))
                        .append(")");
                txtHealthStatus.setText(report.toString());
            }
        });
    }

    private void confirmLogout() {
        if (!isAdded()) return;
        new AlertDialog.Builder(requireContext())
                .setTitle(R.string.dlg_sign_out)
                .setMessage(R.string.dlg_sign_out_admin_msg)
                .setNegativeButton(R.string.dlg_cancel, null)
                .setPositiveButton(R.string.dlg_sign_out, (d, w) -> {
                    if (getActivity() instanceof MainActivity) {
                        ((MainActivity) getActivity()).performLogout();
                    }
                })
                .show();
    }
}
