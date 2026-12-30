package com.derashanwari.counter.ui.activities;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.ImageButton;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.GravityCompat;
import androidx.drawerlayout.widget.DrawerLayout;
import androidx.fragment.app.Fragment;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.sync.SyncScheduler;
import com.derashanwari.counter.ui.fragments.AiChatFragment;
import com.derashanwari.counter.ui.fragments.DashboardFragment;
import com.derashanwari.counter.ui.fragments.OffersFragment;
import com.derashanwari.counter.ui.fragments.OrdersQueueFragment;
import com.derashanwari.counter.ui.fragments.PosMenuFragment;
import com.derashanwari.counter.ui.fragments.PrintQueueFragment;
import com.derashanwari.counter.ui.fragments.SettingsFragment;
import com.derashanwari.counter.ui.fragments.SyncHistoryFragment;
import com.derashanwari.counter.ui.fragments.TablesFragment;
import com.derashanwari.counter.ui.fragments.WhatsAppImportFragment;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.navigation.NavigationView;
import com.google.firebase.messaging.FirebaseMessaging;

import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    private DrawerLayout drawerLayout;
    private TextView tvToolbarTitle;
    private TextView tvConnectivityPill;
    private TextView tvPendingOpsPill;
    private TextView tvOfflineBanner;
    private BottomNavigationView bottomNav;
    private NavigationView navigationView;
    private CounterRepository repo;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        repo = CounterApp.getInstance().getRepository();

        drawerLayout = findViewById(R.id.drawerLayout);
        tvToolbarTitle = findViewById(R.id.tvToolbarTitle);
        tvConnectivityPill = findViewById(R.id.tvConnectivityPill);
        tvPendingOpsPill = findViewById(R.id.tvPendingOpsPill);
        tvOfflineBanner = findViewById(R.id.tvOfflineBanner);
        bottomNav = findViewById(R.id.bottomNav);
        navigationView = findViewById(R.id.navigationView);

        ImageButton btnDrawer = findViewById(R.id.btnOpenDrawer);
        ImageButton btnSync = findViewById(R.id.btnTopSync);

        btnDrawer.setOnClickListener(v -> drawerLayout.openDrawer(GravityCompat.START));
        btnSync.setOnClickListener(v -> {
            Toast.makeText(this, "Syncing local queue & cloud data...", Toast.LENGTH_SHORT).show();
            SyncScheduler.enqueueImmediateSync(this);
            repo.refreshAllFromServerAsync((ok, summary) ->
                    Toast.makeText(this, summary, Toast.LENGTH_SHORT).show());
        });

        setupNavigation();
        observeTopBarState();
        requestOptionalPermissions();
        registerPushToken();

        if (savedInstanceState == null) {
            navigateToSection("dashboard");
        }

        // Silent background refresh when online (never blocks cached UI!)
        if (repo.getNetworkMonitor().isOnline()) {
            repo.refreshAllFromServerAsync(null);
        }
    }

    private void setupNavigation() {
        bottomNav.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_dashboard) {
                showFragment(new DashboardFragment(), "Counter Home");
                return true;
            } else if (id == R.id.nav_pos) {
                showFragment(new PosMenuFragment(), "POS Menu");
                return true;
            } else if (id == R.id.nav_orders) {
                showFragment(new OrdersQueueFragment(), "Orders Queue");
                return true;
            } else if (id == R.id.nav_tables) {
                showFragment(new TablesFragment(), "Dining Tables");
                return true;
            } else if (id == R.id.nav_print_queue) {
                showFragment(new PrintQueueFragment(), "Print Queue");
                return true;
            }
            return false;
        });

        navigationView.setNavigationItemSelectedListener(item -> {
            drawerLayout.closeDrawer(GravityCompat.START);
            int id = item.getItemId();
            if (id == R.id.drawer_dashboard) {
                bottomNav.setSelectedItemId(R.id.nav_dashboard);
            } else if (id == R.id.drawer_pos) {
                bottomNav.setSelectedItemId(R.id.nav_pos);
            } else if (id == R.id.drawer_orders) {
                bottomNav.setSelectedItemId(R.id.nav_orders);
            } else if (id == R.id.drawer_tables) {
                bottomNav.setSelectedItemId(R.id.nav_tables);
            } else if (id == R.id.drawer_whatsapp) {
                showFragment(new WhatsAppImportFragment(), "WhatsApp Import");
            } else if (id == R.id.drawer_offers) {
                showFragment(new OffersFragment(), "Daily Offers");
            } else if (id == R.id.drawer_ai_chat) {
                showFragment(new AiChatFragment(), "Counter AI Assistant");
            } else if (id == R.id.drawer_print_queue) {
                bottomNav.setSelectedItemId(R.id.nav_print_queue);
            } else if (id == R.id.drawer_sync) {
                showFragment(new SyncHistoryFragment(), "Sync & Offline Queue");
            } else if (id == R.id.drawer_settings) {
                showFragment(new SettingsFragment(), "Counter Settings");
            }
            return true;
        });
    }

    public void navigateToSection(String section) {
        if ("pos".equals(section)) {
            bottomNav.setSelectedItemId(R.id.nav_pos);
        } else if ("orders".equals(section)) {
            bottomNav.setSelectedItemId(R.id.nav_orders);
        } else if ("tables".equals(section)) {
            bottomNav.setSelectedItemId(R.id.nav_tables);
        } else if ("whatsapp".equals(section)) {
            showFragment(new WhatsAppImportFragment(), "WhatsApp Import");
        } else if ("offers".equals(section)) {
            showFragment(new OffersFragment(), "Daily Offers");
        } else if ("ai_chat".equals(section)) {
            showFragment(new AiChatFragment(), "Counter AI Assistant");
        } else if ("print".equals(section)) {
            bottomNav.setSelectedItemId(R.id.nav_print_queue);
        } else if ("sync".equals(section)) {
            showFragment(new SyncHistoryFragment(), "Sync & Offline Queue");
        } else if ("settings".equals(section)) {
            showFragment(new SettingsFragment(), "Counter Settings");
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

    private void observeTopBarState() {
        repo.getNetworkMonitor().observeOnline().observe(this, online -> {
            boolean isOnline = Boolean.TRUE.equals(online);
            tvConnectivityPill.setText(isOnline ? "ONLINE" : "OFFLINE");
            tvConnectivityPill.setTextColor(ContextCompat.getColor(
                    this, isOnline ? R.color.status_online : R.color.status_offline));
            tvOfflineBanner.setVisibility(isOnline ? View.GONE : View.VISIBLE);
        });

        repo.observePendingOpsCount().observe(this, count -> {
            int c = count != null ? count : 0;
            if (c > 0) {
                tvPendingOpsPill.setVisibility(View.VISIBLE);
                tvPendingOpsPill.setText(c + " pending");
            } else {
                tvPendingOpsPill.setVisibility(View.GONE);
            }
        });

        View headerView = navigationView.getHeaderView(0);
        if (headerView != null) {
            TextView tvName = headerView.findViewById(R.id.tvDrawerStaffName);
            TextView tvEmail = headerView.findViewById(R.id.tvDrawerStaffEmail);
            TextView tvRole = headerView.findViewById(R.id.tvDrawerStaffRole);
            repo.observeSession().observe(this, session -> {
                if (session == null) {
                    startActivity(new Intent(this, LoginActivity.class));
                    finish();
                    return;
                }
                tvName.setText(session.displayName != null ? session.displayName : "Counter Staff");
                tvEmail.setText(session.email != null ? session.email : "");
                tvRole.setText("ROLE: " + (session.primaryRole != null ? session.primaryRole.toUpperCase(Locale.US) : "COUNTER"));
            });
        }
    }

    private void requestOptionalPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 101);
            }
        }
    }

    private void registerPushToken() {
        try {
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
                if (token != null && !token.isEmpty()) {
                    repo.registerFcmTokenAsync(token);
                }
            });
        } catch (Exception ignored) {}
    }
}
