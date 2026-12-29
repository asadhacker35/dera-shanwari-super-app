package com.shanwari.rider.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.material.switchmaterial.SwitchMaterial;
import com.shanwari.rider.R;
import com.shanwari.rider.RiderApp;
import com.shanwari.rider.activities.MainActivity;
import com.shanwari.rider.adapters.SyncRecordAdapter;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.RiderDatabase;
import com.shanwari.rider.network.ApiClient;
import com.shanwari.rider.sync.SyncScheduler;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.RiderPrefs;

/**
 * Settings, Notification Controls, Theme Switcher, Offline Sync Queue Inspector,
 * Backend Health Check, and Sign Out screen.
 */
public class SettingsFragment extends Fragment {
    private TextView tvSyncSummary;
    private SyncRecordAdapter syncAdapter;
    private String observedRiderId = "";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_settings, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        RiderPrefs prefs = RiderPrefs.getInstance(requireContext());

        RadioGroup rgTheme = view.findViewById(R.id.rgTheme);
        String theme = prefs.getThemeMode();
        if (RiderPrefs.THEME_LIGHT.equals(theme)) rgTheme.check(R.id.rbThemeLight);
        else if (RiderPrefs.THEME_DARK.equals(theme)) rgTheme.check(R.id.rbThemeDark);
        else rgTheme.check(R.id.rbThemeSystem);

        rgTheme.setOnCheckedChangeListener((group, checkedId) -> {
            if (checkedId == R.id.rbThemeLight) prefs.setThemeMode(RiderPrefs.THEME_LIGHT);
            else if (checkedId == R.id.rbThemeDark) prefs.setThemeMode(RiderPrefs.THEME_DARK);
            else prefs.setThemeMode(RiderPrefs.THEME_SYSTEM);
            RiderApp.getInstance().applySavedTheme();
        });

        SwitchMaterial swNotif = view.findViewById(R.id.switchNotifications);
        SwitchMaterial swSound = view.findViewById(R.id.switchAlertSound);
        swNotif.setChecked(prefs.isNotificationsEnabled());
        swSound.setChecked(prefs.isSoundEnabled());
        swNotif.setOnCheckedChangeListener((b, checked) -> prefs.setNotificationsEnabled(checked));
        swSound.setOnCheckedChangeListener((b, checked) -> prefs.setSoundEnabled(checked));

        tvSyncSummary = view.findViewById(R.id.tvSyncSummary);
        RecyclerView rvSync = view.findViewById(R.id.rvSyncHistory);
        rvSync.setLayoutManager(new LinearLayoutManager(requireContext()));
        syncAdapter = new SyncRecordAdapter();
        rvSync.setAdapter(syncAdapter);

        view.findViewById(R.id.btnRetrySync).setOnClickListener(v -> {
            SyncScheduler.enqueueImmediateSync(requireContext());
            RiderRepository.getInstance(requireContext()).refreshFromServerAsync((ok, msg) -> {
                if (isAdded()) Toast.makeText(requireContext(), msg, Toast.LENGTH_SHORT).show();
            });
        });

        view.findViewById(R.id.btnCheckHealth).setOnClickListener(v -> {
            Toast.makeText(requireContext(), R.string.java_checking_backend_connection, Toast.LENGTH_SHORT).show();
            RiderDatabase.IO_EXECUTOR.execute(() -> {
                ApiClient.ApiResponse resp = ApiClient.getInstance(requireContext()).getJson("/health", false, false);
                if (!isAdded()) return;
                requireActivity().runOnUiThread(() -> {
                    if (resp.ok) {
                        Toast.makeText(requireContext(), requireContext().getString(R.string.java_backend_online_http, resp.statusCode), Toast.LENGTH_SHORT).show();
                    } else {
                        Toast.makeText(requireContext(), requireContext().getString(R.string.java_backend_unreachable, resp.error), Toast.LENGTH_LONG).show();
                    }
                });
            });
        });

        view.findViewById(R.id.btnSettingsSignOut).setOnClickListener(v -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).confirmAndSignOut();
            }
        });

        RiderRepository repo = RiderRepository.getInstance(requireContext());
        repo.observeProfile().observe(getViewLifecycleOwner(), profile -> {
            if (profile == null || profile.riderId.equals(observedRiderId)) return;
            observedRiderId = profile.riderId;
            repo.observePendingCount(profile.riderId).observe(getViewLifecycleOwner(), count -> {
                int pending = count != null ? count : 0;
                long lastSync = prefs.getLastSyncMs();
                String lastSyncText = lastSync > 0 ? FormatUtils.formatTimestampMs(lastSync) : "Not synced yet";
                tvSyncSummary.setText((pending == 0 ? tvSyncSummary.getContext().getString(R.string.java_all_synced_last_server_sync, lastSyncText) : tvSyncSummary.getContext().getString(R.string.java_pending_offline_operation_s_queued_last_sync, pending, lastSyncText)));
            });
            repo.observeSyncHistory(profile.riderId).observe(getViewLifecycleOwner(), syncAdapter::submitList);
        });
    }
}
