package com.shanwari.rider.ui;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.materialswitch.MaterialSwitch;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.google.firebase.messaging.FirebaseMessaging;
import com.shanwari.rider.R;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.NetworkMonitor;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.TimeUtils;
import com.shanwari.rider.model.AppNotification;
import com.shanwari.rider.model.RestaurantInfo;
import com.shanwari.rider.model.RiderAssignment;
import com.shanwari.rider.model.RiderProfile;
import com.shanwari.rider.service.RiderLocationService;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

public class DashboardActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private NetworkMonitor networkMonitor;

    private ListenerRegistration profileReg;
    private ListenerRegistration assignReg;
    private ListenerRegistration notifReg;

    private RiderProfile currentProfile;
    private RiderAssignment currentActiveAssignment;
    private boolean updatingSwitchProgrammatically = false;
    private boolean permissionsAndTokenSynced = false;

    private SwipeRefreshLayout swipeRefresh;
    private TextView txtRiderName, txtDateTime, txtNotifBadge;
    private LinearLayout bannerNotifDisabled, cardAvailabilityStatus;
    private TextView txtConnStatus, txtLastSync;
    private TextView txtOnlineLabel, txtLastSeenLabel;
    private MaterialSwitch switchOnline;
    private TextView txtKpiNew, txtKpiActive, txtKpiPickup, txtKpiDelivered, txtKpiFailed;
    private TextView txtCommissionPolicyCard;
    private TextView txtNoActiveDelivery, txtActiveOrderNum, txtActiveOrderStatus, txtActiveOrderSummary, txtRecentActivity;
    private LinearLayout containerActiveDelivery;

    private final ActivityResultLauncher<String[]> permissionLauncher =
            registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), res -> {
                refreshNotificationBanner();
                if (currentProfile != null && currentProfile.isOnline
                        && RiderLocationService.hasLocationPermission(this)) {
                    RiderLocationService.startIfPermitted(this);
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_dashboard);

        repository = new RiderRepository(this);
        networkMonitor = new NetworkMonitor(this);

        bindViews();
        BottomNavigationView nav = findViewById(R.id.bottomNav);
        bindBottomNav(nav, R.id.nav_home);

        loadRestaurantSettings();
    }

    private void bindViews() {
        swipeRefresh = findViewById(R.id.swipeDashboard);
        txtRiderName = findViewById(R.id.txtDashRiderName);
        txtDateTime = findViewById(R.id.txtDashDateTime);
        txtNotifBadge = findViewById(R.id.txtNotifBadge);
        bannerNotifDisabled = findViewById(R.id.bannerNotifDisabled);
        cardAvailabilityStatus = findViewById(R.id.cardAvailabilityStatus);
        txtConnStatus = findViewById(R.id.txtConnStatus);
        txtLastSync = findViewById(R.id.txtLastSync);
        txtOnlineLabel = findViewById(R.id.txtOnlineLabel);
        txtLastSeenLabel = findViewById(R.id.txtLastSeenLabel);
        switchOnline = findViewById(R.id.switchOnline);

        txtKpiNew = findViewById(R.id.txtKpiNewCount);
        txtKpiActive = findViewById(R.id.txtKpiActiveCount);
        txtKpiPickup = findViewById(R.id.txtKpiPickupCount);
        txtKpiDelivered = findViewById(R.id.txtKpiDeliveredCount);
        txtKpiFailed = findViewById(R.id.txtKpiFailedCount);
        txtCommissionPolicyCard = findViewById(R.id.txtCommissionPolicyCard);

        txtNoActiveDelivery = findViewById(R.id.txtNoActiveDelivery);
        containerActiveDelivery = findViewById(R.id.containerActiveDelivery);
        txtActiveOrderNum = findViewById(R.id.txtActiveOrderNum);
        txtActiveOrderStatus = findViewById(R.id.txtActiveOrderStatus);
        txtActiveOrderSummary = findViewById(R.id.txtActiveOrderSummary);
        txtRecentActivity = findViewById(R.id.txtRecentActivity);

        String cachedName = repository.getSessionStore().getCachedRiderName();
        if (!cachedName.isEmpty()) txtRiderName.setText(cachedName);

        swipeRefresh.setOnRefreshListener(() -> {
            repository.flushOfflineQueue(currentProfile);
            loadRestaurantSettings();
            updateClockAndSync();
            swipeRefresh.setRefreshing(false);
        });

        findViewById(R.id.btnDashNotifications).setOnClickListener(v ->
                startActivity(new Intent(this, NotificationsActivity.class)));

        findViewById(R.id.btnEnableNotifSettings).setOnClickListener(v -> {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getPackageName(), null));
                startActivity(intent);
            } catch (Throwable ignored) {
            }
        });

        findViewById(R.id.btnDashHistoryShortcut).setOnClickListener(v ->
                startActivity(new Intent(this, HistoryActivity.class)));

        View.OnClickListener openSos = v -> {
            Intent i = new Intent(this, SosActivity.class);
            if (currentActiveAssignment != null) {
                i.putExtra(SosActivity.EXTRA_ACTIVE_ORDER_ID, currentActiveAssignment.orderId);
            }
            startActivity(i);
        };
        findViewById(R.id.btnDashSosShortcut).setOnClickListener(openSos);

        MaterialButton btnActive = findViewById(R.id.btnOpenActiveOrder);
        btnActive.setOnClickListener(v -> openActiveOrder());

        findViewById(R.id.cardKpiNew).setOnClickListener(v -> openAssignmentsList());
        findViewById(R.id.cardKpiActive).setOnClickListener(v -> openAssignmentsList());
        findViewById(R.id.cardKpiPickup).setOnClickListener(v -> openAssignmentsList());
        findViewById(R.id.cardKpiDelivered).setOnClickListener(v ->
                startActivity(new Intent(this, HistoryActivity.class)));
        findViewById(R.id.cardKpiFailed).setOnClickListener(v ->
                startActivity(new Intent(this, HistoryActivity.class)));

        switchOnline.setOnCheckedChangeListener((btn, isChecked) -> {
            if (updatingSwitchProgrammatically) return;
            FirebaseUser u = repository.currentUser();
            if (u == null || currentProfile == null || !currentProfile.isApproved()) {
                updatingSwitchProgrammatically = true;
                switchOnline.setChecked(false);
                updatingSwitchProgrammatically = false;
                return;
            }
            switchOnline.setEnabled(false);
            txtOnlineLabel.setText(isChecked ? "Going Online…" : "Going Offline…");
            repository.setAvailability(u.getUid(), isChecked, new RiderRepository.Callback<Boolean>() {
                @Override
                public void onSuccess(Boolean online) {
                    if (isFinishing() || isDestroyed()) return;
                    switchOnline.setEnabled(true);
                    boolean isNowOnline = Boolean.TRUE.equals(online);
                    applyAvailabilityVisuals(isNowOnline);
                    if (isNowOnline) {
                        if (RiderLocationService.hasLocationPermission(DashboardActivity.this)) {
                            RiderLocationService.startIfPermitted(DashboardActivity.this);
                        } else {
                            requestNeededPermissions();
                        }
                    } else {
                        RiderLocationService.stopService(DashboardActivity.this);
                    }
                    updateClockAndSync();
                }

                @Override
                public void onError(String message) {
                    if (isFinishing() || isDestroyed()) return;
                    switchOnline.setEnabled(true);
                    Toast.makeText(DashboardActivity.this, message, Toast.LENGTH_LONG).show();
                    updatingSwitchProgrammatically = true;
                    switchOnline.setChecked(!isChecked);
                    updatingSwitchProgrammatically = false;
                    applyAvailabilityVisuals(!isChecked);
                }
            });
        });
    }

    private void applyAvailabilityVisuals(boolean isOnline) {
        txtOnlineLabel.setText(isOnline ? getString(R.string.status_online) : getString(R.string.status_offline));
        txtOnlineLabel.setTextColor(ContextCompat.getColor(
                this, isOnline ? R.color.online_green : R.color.text_primary));
        if (cardAvailabilityStatus != null) {
            cardAvailabilityStatus.setBackgroundResource(
                    isOnline ? R.drawable.bg_online_card_on : R.drawable.bg_online_card_off);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            RiderLocationService.stopService(this);
            startActivity(new Intent(this, LoginActivity.class));
            finish();
            return;
        }

        refreshNotificationBanner();
        updateClockAndSync();

        networkMonitor.start(isOnline -> runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            updateConnectionStrip(isOnline);
            if (isOnline) {
                repository.flushOfflineQueue(currentProfile);
            }
        }));

        profileReg = repository.listenRiderProfile(user.getUid(), new RiderRepository.Callback<RiderProfile>() {
            @Override
            public void onSuccess(RiderProfile profile) {
                if (isFinishing() || isDestroyed()) return;
                if (profile == null) {
                    RiderLocationService.stopService(DashboardActivity.this);
                    Intent i = new Intent(DashboardActivity.this, LoginActivity.class);
                    i.putExtra(LoginActivity.EXTRA_SHOW_ONBOARDING, true);
                    startActivity(i);
                    finish();
                    return;
                }
                if (!profile.isApproved()) {
                    RiderLocationService.stopService(DashboardActivity.this);
                    startActivity(new Intent(DashboardActivity.this, PendingApprovalActivity.class));
                    finish();
                    return;
                }
                currentProfile = profile;
                renderRiderProfile(profile);
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(DashboardActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });

        assignReg = repository.listenAssignments(user.getUid(), new RiderRepository.Callback<List<RiderAssignment>>() {
            @Override
            public void onSuccess(List<RiderAssignment> list) {
                if (isFinishing() || isDestroyed()) return;
                renderAssignmentsSummary(list);
                updateClockAndSync();
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                txtRecentActivity.setText("Sync error: " + message);
            }
        });

        notifReg = repository.listenNotifications(user.getUid(), new RiderRepository.Callback<List<AppNotification>>() {
            @Override
            public void onSuccess(List<AppNotification> items) {
                if (isFinishing() || isDestroyed()) return;
                int unread = 0;
                if (items != null) {
                    for (AppNotification n : items) {
                        if (!n.read) unread++;
                    }
                }
                if (unread > 0) {
                    txtNotifBadge.setText(String.valueOf(Math.min(unread, 99)));
                    txtNotifBadge.setVisibility(View.VISIBLE);
                } else {
                    txtNotifBadge.setVisibility(View.GONE);
                }
            }

            @Override
            public void onError(String message) {}
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        networkMonitor.stop();
        if (profileReg != null) { profileReg.remove(); profileReg = null; }
        if (assignReg != null) { assignReg.remove(); assignReg = null; }
        if (notifReg != null) { notifReg.remove(); notifReg = null; }
    }

    private void renderRiderProfile(RiderProfile p) {
        txtRiderName.setText(p.name);
        updatingSwitchProgrammatically = true;
        switchOnline.setChecked(p.isOnline);
        updatingSwitchProgrammatically = false;

        applyAvailabilityVisuals(p.isOnline);
        txtLastSeenLabel.setText("Last active: " + TimeUtils.formatKarachiShort(p.lastSeenAt));

        if (!permissionsAndTokenSynced) {
            permissionsAndTokenSynced = true;
            requestNeededPermissions();
            syncFcmToken();
        }

        if (p.isOnline && RiderLocationService.hasLocationPermission(this)) {
            RiderLocationService.startIfPermitted(this);
        } else if (!p.isOnline) {
            RiderLocationService.stopService(this);
        }
    }

    private void renderAssignmentsSummary(List<RiderAssignment> all) {
        int newCount = 0;
        int activeCount = 0;
        int awaitingPickupCount = 0;
        int deliveredToday = 0;
        int failedCancelledToday = 0;
        RiderAssignment active = null;

        StringBuilder activity = new StringBuilder();
        int shown = 0;

        if (all != null) {
            for (RiderAssignment a : all) {
                if (a.isActive()) {
                    activeCount++;
                    if (active == null) active = a;
                    if (FirebaseContract.STATUS_ASSIGNED.equals(a.status)) {
                        newCount++;
                        awaitingPickupCount++;
                    } else if (FirebaseContract.STATUS_ACCEPTED.equals(a.status)
                            || FirebaseContract.STATUS_ARRIVED_RESTAURANT.equals(a.status)) {
                        awaitingPickupCount++;
                    }
                } else if (TimeUtils.isWithinDaysKarachi(a.assignedAt, 1)) {
                    if (FirebaseContract.STATUS_DELIVERED.equals(a.status)) {
                        deliveredToday++;
                    } else {
                        failedCancelledToday++;
                    }
                }
                if (shown < 5) {
                    activity.append("• ").append(a.orderNumber)
                            .append(" — ").append(a.status.replace("_", " "))
                            .append(" (").append(TimeUtils.formatKarachiShort(a.assignedAt)).append(")\n");
                    shown++;
                }
            }
        }

        txtKpiNew.setText(String.valueOf(newCount));
        txtKpiActive.setText(String.valueOf(activeCount));
        txtKpiPickup.setText(String.valueOf(awaitingPickupCount));
        txtKpiDelivered.setText(String.valueOf(deliveredToday));
        txtKpiFailed.setText(String.valueOf(failedCancelledToday));

        currentActiveAssignment = active;
        if (active == null) {
            repository.getSessionStore().clearActiveAssignmentSummary();
            txtNoActiveDelivery.setVisibility(View.VISIBLE);
            containerActiveDelivery.setVisibility(View.GONE);
        } else {
            repository.getSessionStore().saveActiveAssignmentSummary(
                    active.id, active.orderId, active.orderNumber, active.status);
            txtNoActiveDelivery.setVisibility(View.GONE);
            containerActiveDelivery.setVisibility(View.VISIBLE);
            txtActiveOrderNum.setText(active.orderNumber);
            txtActiveOrderStatus.setText("Status: " + active.status.replace("_", " ").toUpperCase(Locale.US));
            // Keep dashboard summary concise without unnecessarily exposing raw PII
            txtActiveOrderSummary.setText(
                    "Rs. " + Math.round(active.totalPkr)
                            + " · Assigned " + TimeUtils.formatKarachiShort(active.assignedAt)
            );
        }

        txtRecentActivity.setText(shown == 0 ? getString(R.string.no_active_delivery) : activity.toString().trim());
    }

    private void loadRestaurantSettings() {
        repository.fetchRestaurantInfo(new RiderRepository.Callback<RestaurantInfo>() {
            @Override
            public void onSuccess(RestaurantInfo info) {
                if (isFinishing() || isDestroyed()) return;
                if (info != null && !info.riderCommissionText.isEmpty()) {
                    txtCommissionPolicyCard.setText("Commission Policy: " + info.riderCommissionText);
                    txtCommissionPolicyCard.setVisibility(View.VISIBLE);
                } else {
                    txtCommissionPolicyCard.setVisibility(View.GONE);
                }
            }

            @Override
            public void onError(String message) {}
        });
    }

    private void updateClockAndSync() {
        SimpleDateFormat fmt = new SimpleDateFormat("EEE, dd MMM yyyy · hh:mm a", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("Asia/Karachi"));
        txtDateTime.setText(fmt.format(new Date()));

        String syncIso = repository.getSessionStore().getLastSyncIso();
        txtLastSync.setText(getString(R.string.last_sync, TimeUtils.formatKarachiShort(syncIso)));
        updateConnectionStrip(networkMonitor.isOnlineNow());
    }

    private void updateConnectionStrip(boolean isOnline) {
        int queued = repository.getSyncQueue().size();
        if (!isOnline) {
            txtConnStatus.setText(getString(R.string.conn_offline));
            txtConnStatus.setTextColor(ContextCompat.getColor(this, R.color.offline_gray));
        } else if (queued > 0) {
            txtConnStatus.setText(getString(R.string.conn_syncing, queued));
            txtConnStatus.setTextColor(ContextCompat.getColor(this, R.color.sync_amber));
        } else {
            txtConnStatus.setText(getString(R.string.conn_online));
            txtConnStatus.setTextColor(ContextCompat.getColor(this, R.color.online_green));
        }
    }

    private void openActiveOrder() {
        if (currentActiveAssignment == null) return;
        Intent i = new Intent(this, OrderDetailActivity.class);
        i.putExtra(OrderDetailActivity.EXTRA_ASSIGNMENT_ID, currentActiveAssignment.id);
        i.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, currentActiveAssignment.orderId);
        startActivity(i);
    }

    private void openAssignmentsList() {
        startActivity(new Intent(this, AssignmentsActivity.class));
    }

    private void refreshNotificationBanner() {
        try {
            boolean enabled = NotificationManagerCompat.from(this).areNotificationsEnabled();
            bannerNotifDisabled.setVisibility(enabled ? View.GONE : View.VISIBLE);
        } catch (Throwable ignored) {
        }
    }

    private void requestNeededPermissions() {
        try {
            List<String> perms = new ArrayList<>();
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
                perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (!perms.isEmpty()) {
                permissionLauncher.launch(perms.toArray(new String[0]));
            }
        } catch (Throwable ignored) {
        }
    }

    private void syncFcmToken() {
        try {
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
                if (token != null && !token.isEmpty()) {
                    RiderRepository.saveFcmTokenStatic(getApplicationContext(), token);
                }
            }).addOnFailureListener(e -> {});
        } catch (Throwable ignored) {
        }
    }
}
