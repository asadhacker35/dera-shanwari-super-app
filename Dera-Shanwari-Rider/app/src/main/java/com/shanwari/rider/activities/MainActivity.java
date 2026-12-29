package com.shanwari.rider.activities;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.view.GravityCompat;
import androidx.drawerlayout.widget.DrawerLayout;
import androidx.fragment.app.Fragment;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.navigation.NavigationView;
import com.google.android.material.switchmaterial.SwitchMaterial;
import com.shanwari.rider.R;
import com.shanwari.rider.auth.RiderAuthManager;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.RiderProfileEntity;
import com.shanwari.rider.fragments.DashboardFragment;
import com.shanwari.rider.fragments.DeliveriesFragment;
import com.shanwari.rider.fragments.HistoryFragment;
import com.shanwari.rider.fragments.NotificationsFragment;
import com.shanwari.rider.fragments.ProfileFragment;
import com.shanwari.rider.fragments.SettingsFragment;
import com.shanwari.rider.location.RiderLocationService;
import com.shanwari.rider.network.NetworkMonitor;
import com.shanwari.rider.sync.SyncScheduler;
import com.shanwari.rider.utils.FormatUtils;

/**
 * Main authenticated Rider workspace hosting Drawer, BottomNavigation, reactive Online/Offline
 * availability switch, Offline/Pending-Sync banner, and runtime Location/Notification permissions.
 */
public class MainActivity extends AppCompatActivity {
    public static final String EXTRA_OPEN_TAB = "open_tab";
    public static final String TAB_DASHBOARD = "dashboard";
    public static final String TAB_DELIVERIES = "deliveries";
    public static final String TAB_HISTORY = "history";
    public static final String TAB_ALERTS = "alerts";
    public static final String TAB_PROFILE = "profile";
    public static final String TAB_SETTINGS = "settings";

    private DrawerLayout drawerLayout;
    private NavigationView navigationView;
    private BottomNavigationView bottomNav;
    private SwitchMaterial switchOnlineHeader;
    private TextView tvToolbarTitle;
    private TextView tvToolbarSubtitle;
    private View bannerSyncStatus;
    private TextView tvSyncBannerText;

    private RiderProfileEntity currentProfile;
    private boolean isOnlineNetwork = true;
    private int pendingOpsCount = 0;
    private boolean suppressOnlineSwitchEvent = false;
    private boolean pendingStartGpsAfterPermission = false;

    private ActivityResultLauncher<String[]> permissionLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        registerPermissionLauncher();
        bindViews();
        wireNavigation();
        observeState();

        if (savedInstanceState == null) {
            String initialTab = getIntent().getStringExtra(EXTRA_OPEN_TAB);
            openTab(initialTab != null ? initialTab : TAB_DASHBOARD, null);
        }

        requestNotificationPermissionIfNeeded();
        RiderRepository.getInstance(this).refreshFromServerAsync(null);
        SyncScheduler.enqueueImmediateSync(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String tab = intent.getStringExtra(EXTRA_OPEN_TAB);
        if (tab != null) {
            openTab(tab, null);
        }
    }

    private void registerPermissionLauncher() {
        permissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestMultiplePermissions(),
                result -> {
                    boolean granted = RiderLocationService.hasLocationPermission(this);
                    if (granted && pendingStartGpsAfterPermission) {
                        pendingStartGpsAfterPermission = false;
                        RiderLocationService.start(this);
                        Toast.makeText(this, R.string.java_live_gps_sharing_started, Toast.LENGTH_SHORT).show();
                    } else if (pendingStartGpsAfterPermission) {
                        pendingStartGpsAfterPermission = false;
                        Toast.makeText(this, R.string.java_location_permission_is_required_for_live_gps_sharing, Toast.LENGTH_LONG).show();
                    }
                }
        );
    }

    private void bindViews() {
        drawerLayout = findViewById(R.id.drawerLayout);
        navigationView = findViewById(R.id.navigationView);
        bottomNav = findViewById(R.id.bottomNavigation);
        switchOnlineHeader = findViewById(R.id.switchOnlineHeader);
        tvToolbarTitle = findViewById(R.id.tvToolbarTitle);
        tvToolbarSubtitle = findViewById(R.id.tvToolbarSubtitle);
        bannerSyncStatus = findViewById(R.id.bannerSyncStatus);
        tvSyncBannerText = findViewById(R.id.tvSyncBannerText);

        findViewById(R.id.btnOpenDrawer).setOnClickListener(v -> drawerLayout.openDrawer(GravityCompat.START));
        findViewById(R.id.btnBannerSyncNow).setOnClickListener(v -> {
            SyncScheduler.enqueueImmediateSync(this);
            RiderRepository.getInstance(this).refreshFromServerAsync((ok, msg) ->
                    Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
        });

        switchOnlineHeader.setOnCheckedChangeListener((btn, isChecked) -> {
            if (suppressOnlineSwitchEvent || currentProfile == null) return;
            switchOnlineHeader.setText(isChecked ? R.string.status_online : R.string.status_offline);
            RiderRepository.getInstance(this).queueOnlineStatusToggle(
                    currentProfile.riderId, isChecked, currentProfile.lastLat, currentProfile.lastLng,
                    (ok, msg) -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            );
            if (!isChecked) {
                RiderLocationService.stop(this);
            }
        });
    }

    private void wireNavigation() {
        bottomNav.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_dashboard) {
                showFragment(new DashboardFragment(), "Rider Dashboard");
                return true;
            } else if (id == R.id.nav_deliveries) {
                showFragment(DeliveriesFragment.newInstance(DeliveriesFragment.FILTER_ALL_ACTIVE), "Assigned Deliveries");
                return true;
            } else if (id == R.id.nav_history) {
                showFragment(new HistoryFragment(), "Delivery History");
                return true;
            } else if (id == R.id.nav_alerts) {
                showFragment(new NotificationsFragment(), "Delivery Alerts");
                return true;
            } else if (id == R.id.nav_profile) {
                showFragment(new ProfileFragment(), "Rider Profile");
                return true;
            }
            return false;
        });

        navigationView.setNavigationItemSelectedListener(item -> {
            drawerLayout.closeDrawer(GravityCompat.START);
            int id = item.getItemId();
            if (id == R.id.drawer_dashboard) {
                openTab(TAB_DASHBOARD, null);
            } else if (id == R.id.drawer_new_assigned) {
                openTab(TAB_DELIVERIES, DeliveriesFragment.FILTER_ASSIGNED);
            } else if (id == R.id.drawer_active) {
                openTab(TAB_DELIVERIES, DeliveriesFragment.FILTER_ON_WAY);
            } else if (id == R.id.drawer_history) {
                openTab(TAB_HISTORY, null);
            } else if (id == R.id.drawer_alerts) {
                openTab(TAB_ALERTS, null);
            } else if (id == R.id.drawer_profile) {
                openTab(TAB_PROFILE, null);
            } else if (id == R.id.drawer_settings) {
                openTab(TAB_SETTINGS, null);
            } else if (id == R.id.drawer_sign_out) {
                confirmAndSignOut();
            }
            return true;
        });
    }

    private void observeState() {
        RiderRepository repo = RiderRepository.getInstance(this);

        NetworkMonitor.getInstance(this).observeOnline().observe(this, online -> {
            isOnlineNetwork = Boolean.TRUE.equals(online);
            updateSyncBanner();
        });

        repo.observeProfile().observe(this, profile -> {
            if (profile == null) return;
            currentProfile = profile;
            if ("suspended".equalsIgnoreCase(profile.status)) {
                redirectToLogin(RiderAuthManager.SessionState.SUSPENDED,
                        "Your Rider account was suspended by Admin.");
                return;
            }

            suppressOnlineSwitchEvent = true;
            switchOnlineHeader.setChecked(profile.isOnline);
            switchOnlineHeader.setText(profile.isOnline ? R.string.status_online : R.string.status_offline);
            suppressOnlineSwitchEvent = false;

            tvToolbarSubtitle.setText(tvToolbarSubtitle.getContext().getString(R.string.java_text, FormatUtils.safeText(profile.name, tvToolbarSubtitle.getContext().getString(R.string.java_dera_rider)), FormatUtils.safeText(profile.vehicleType, tvToolbarSubtitle.getContext().getString(R.string.ui_bike))));

            View header = navigationView.getHeaderView(0);
            if (header != null) {
                TextView tvName = header.findViewById(R.id.tvDrawerRiderName);
                TextView tvMeta = header.findViewById(R.id.tvDrawerRiderMeta);
                tvName.setText(FormatUtils.safeText(profile.name, tvName.getContext().getString(R.string.app_name)));
                tvMeta.setText(FormatUtils.safeText(profile.email,
                        FormatUtils.safeText(profile.phone, tvMeta.getContext().getString(R.string.ui_delivery_portal))));
            }

            repo.observePendingCount(profile.riderId).observe(this, count -> {
                pendingOpsCount = count != null ? count : 0;
                updateSyncBanner();
            });
        });
    }

    private void updateSyncBanner() {
        if (!isOnlineNetwork && pendingOpsCount > 0) {
            bannerSyncStatus.setVisibility(View.VISIBLE);
            tvSyncBannerText.setText(tvSyncBannerText.getContext().getString(R.string.java_offline_update_s_pending_sync, pendingOpsCount));
        } else if (!isOnlineNetwork) {
            bannerSyncStatus.setVisibility(View.VISIBLE);
            tvSyncBannerText.setText(R.string.java_offline_mode_showing_cached_deliveries);
        } else if (pendingOpsCount > 0) {
            bannerSyncStatus.setVisibility(View.VISIBLE);
            tvSyncBannerText.setText(tvSyncBannerText.getContext().getString(R.string.java_syncing_pending_update_s, pendingOpsCount));
        } else {
            bannerSyncStatus.setVisibility(View.GONE);
        }
    }

    public void openTab(String tab, String deliveriesFilter) {
        if (TAB_DELIVERIES.equals(tab)) {
            bottomNav.setSelectedItemId(R.id.nav_deliveries);
            if (deliveriesFilter != null) {
                showFragment(DeliveriesFragment.newInstance(deliveriesFilter), "Assigned Deliveries");
            }
        } else if (TAB_HISTORY.equals(tab)) {
            bottomNav.setSelectedItemId(R.id.nav_history);
        } else if (TAB_ALERTS.equals(tab)) {
            bottomNav.setSelectedItemId(R.id.nav_alerts);
        } else if (TAB_PROFILE.equals(tab)) {
            bottomNav.setSelectedItemId(R.id.nav_profile);
        } else if (TAB_SETTINGS.equals(tab)) {
            showFragment(new SettingsFragment(), "Settings & Sync");
        } else {
            bottomNav.setSelectedItemId(R.id.nav_dashboard);
        }
    }

    private void showFragment(Fragment fragment, String title) {
        tvToolbarTitle.setText(title);
        getSupportFragmentManager()
                .beginTransaction()
                .replace(R.id.fragmentContainer, fragment)
                .commit();
    }

    public void ensureLocationPermissionAndStartGps() {
        if (RiderLocationService.hasLocationPermission(this)) {
            RiderLocationService.start(this);
            Toast.makeText(this, R.string.java_live_gps_sharing_started, Toast.LENGTH_SHORT).show();
            return;
        }
        pendingStartGpsAfterPermission = true;
        permissionLauncher.launch(new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
        });
    }

    public void ensureLocationPermissionForSinglePin(Runnable onGranted) {
        if (RiderLocationService.hasLocationPermission(this)) {
            onGranted.run();
            return;
        }
        permissionLauncher.launch(new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
        });
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            permissionLauncher.launch(new String[]{Manifest.permission.POST_NOTIFICATIONS});
        }
    }

    public void confirmAndSignOut() {
        new AlertDialog.Builder(this)
                .setTitle(R.string.dlg_sign_out)
                .setMessage(R.string.dlg_sign_out_rider_msg)
                .setPositiveButton(R.string.dlg_sign_out, (d, w) ->
                        RiderAuthManager.getInstance(this).signOutAsync(() ->
                                redirectToLogin(RiderAuthManager.SessionState.SIGNED_OUT, "")))
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    private void redirectToLogin(RiderAuthManager.SessionState state, String msg) {
        Intent i = new Intent(this, LoginActivity.class);
        i.putExtra(LoginActivity.EXTRA_INITIAL_STATE, state.name());
        i.putExtra(LoginActivity.EXTRA_INITIAL_MESSAGE, msg);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(i);
        finish();
    }
}
