package com.derashanwari.waiter.ui.activities;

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

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.auth.WaiterAuthManager;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.ui.fragments.ActiveOrdersFragment;
import com.derashanwari.waiter.ui.fragments.DashboardFragment;
import com.derashanwari.waiter.ui.fragments.PrintQueueFragment;
import com.derashanwari.waiter.ui.fragments.SettingsFragment;
import com.derashanwari.waiter.ui.fragments.SyncHistoryFragment;
import com.derashanwari.waiter.ui.fragments.TablesFragment;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.navigation.NavigationView;

public class MainActivity extends AppCompatActivity {

    private DrawerLayout drawerLayout;
    private NavigationView navigationView;
    private BottomNavigationView bottomNav;
    private TextView tvToolbarTitle, tvToolbarSubtitle, tvConnectivityChip, tvPendingSyncChip, tvOfflineBanner;
    private WaiterRepository repository;
    private WaiterAuthManager authManager;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        // Android 13+ notification permission, warna naya order alert band rahega
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS}, 101);
        }

        repository = WaiterApp.getInstance().getRepository();
        authManager = new WaiterAuthManager(this);

        drawerLayout = findViewById(R.id.drawerLayout);
        navigationView = findViewById(R.id.navigationView);
        bottomNav = findViewById(R.id.bottomNav);
        tvToolbarTitle = findViewById(R.id.tvToolbarTitle);
        tvToolbarSubtitle = findViewById(R.id.tvToolbarSubtitle);
        tvConnectivityChip = findViewById(R.id.tvConnectivityChip);
        tvPendingSyncChip = findViewById(R.id.tvPendingSyncChip);
        tvOfflineBanner = findViewById(R.id.tvOfflineBanner);

        ImageButton btnMenu = findViewById(R.id.btnDrawerMenu);
        btnMenu.setOnClickListener(v -> drawerLayout.openDrawer(GravityCompat.START));

        ImageButton btnTopSync = findViewById(R.id.btnTopSync);
        if (btnTopSync != null) {
            btnTopSync.setOnClickListener(v -> {
                repository.triggerSilentSync();
                Toast.makeText(this, R.string.java_syncing_tables_orders, Toast.LENGTH_SHORT).show();
            });
        }

        tvPendingSyncChip.setOnClickListener(v -> openFragment(new SyncHistoryFragment(), "Pending & Sync History"));

        setupObservers();
        setupNavigation();

        if (savedInstanceState == null) {
            openFragment(new TablesFragment(), "Dining Tables");
            bottomNav.setSelectedItemId(R.id.nav_tables);
        }

        repository.triggerSilentSync();
        revalidateAccessQuietly();
        handleNotificationDeepLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleNotificationDeepLink(intent);
    }

    private void handleNotificationDeepLink(Intent intent) {
        if (intent == null) return;
        String tableId = intent.getStringExtra("open_table_id");
        if (tableId != null && !tableId.trim().isEmpty()) {
            Intent open = new Intent(this, TableOrderActivity.class);
            open.putExtra(TableOrderActivity.EXTRA_TABLE_ID, tableId);
            startActivity(open);
        }
    }

    private void setupObservers() {
        WaiterApp.getInstance().getNetworkMonitor().observeOnline().observe(this, online -> {
            boolean isOnline = Boolean.TRUE.equals(online);
            tvConnectivityChip.setText((isOnline ? R.string.java_online : R.string.java_offline));
            tvConnectivityChip.setBackgroundColor(ContextCompat.getColor(
                    this, isOnline ? R.color.brand_primary_dark : R.color.status_offline_bg
            ));
            tvOfflineBanner.setVisibility(isOnline ? View.GONE : View.VISIBLE);
        });

        repository.observePendingOpsCount().observe(this, count -> {
            int n = count == null ? 0 : count;
            if (n > 0) {
                tvPendingSyncChip.setVisibility(View.VISIBLE);
                tvPendingSyncChip.setText(tvPendingSyncChip.getContext().getString(R.string.java_text, n, tvPendingSyncChip.getContext().getString((n == 1 ? R.string.java_pending : R.string.java_pending))));
            } else {
                tvPendingSyncChip.setVisibility(View.GONE);
            }
        });

        repository.observeSession().observe(this, session -> {
            if (session != null) {
                tvToolbarSubtitle.setText(tvToolbarSubtitle.getContext().getString(R.string.java_floor_service, session.displayName));
                View header = navigationView.getHeaderView(0);
                if (header != null) {
                    TextView tvName = header.findViewById(R.id.tvDrawerName);
                    TextView tvEmail = header.findViewById(R.id.tvDrawerEmail);
                    if (tvName != null) tvName.setText(session.displayName);
                    if (tvEmail != null) tvEmail.setText(session.email);
                }
            }
        });
    }

    private void setupNavigation() {
        bottomNav.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_home) {
                openFragment(new DashboardFragment(), "Waiter Dashboard");
                return true;
            } else if (id == R.id.nav_tables) {
                openFragment(new TablesFragment(), "Dining Tables");
                return true;
            } else if (id == R.id.nav_orders) {
                openFragment(new ActiveOrdersFragment(), "Active Dine-In Orders");
                return true;
            } else if (id == R.id.nav_print) {
                openFragment(new PrintQueueFragment(), "RawBT Print Queue");
                return true;
            }
            return false;
        });

        navigationView.setNavigationItemSelectedListener(item -> {
            drawerLayout.closeDrawer(GravityCompat.START);
            int id = item.getItemId();
            if (id == R.id.drawer_home) {
                bottomNav.setSelectedItemId(R.id.nav_home);
                openFragment(new DashboardFragment(), "Waiter Dashboard");
            } else if (id == R.id.drawer_tables) {
                bottomNav.setSelectedItemId(R.id.nav_tables);
                openFragment(new TablesFragment(), "Dining Tables");
            } else if (id == R.id.drawer_orders) {
                bottomNav.setSelectedItemId(R.id.nav_orders);
                openFragment(new ActiveOrdersFragment(), "Active Dine-In Orders");
            } else if (id == R.id.drawer_print) {
                bottomNav.setSelectedItemId(R.id.nav_print);
                openFragment(new PrintQueueFragment(), "RawBT Print Queue");
            } else if (id == R.id.drawer_sync) {
                openFragment(new SyncHistoryFragment(), "Pending & Sync History");
            } else if (id == R.id.drawer_settings) {
                openFragment(new SettingsFragment(), "Settings & Printer");
            }
            return true;
        });
    }

    public void navigateToTables() {
        bottomNav.setSelectedItemId(R.id.nav_tables);
        openFragment(new TablesFragment(), "Dining Tables");
    }

    private void openFragment(Fragment fragment, String title) {
        tvToolbarTitle.setText(title);
        getSupportFragmentManager()
                .beginTransaction()
                .replace(R.id.fragmentContainer, fragment)
                .commit();
    }

    private void revalidateAccessQuietly() {
        authManager.revalidateOnlineQuietly(new WaiterAuthManager.AuthCallback() {
            @Override
            public void onSuccess(WaiterSessionEntity session) {
                // Authorized session refreshed quietly
            }

            @Override
            public void onError(String message) {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show();
                startActivity(new Intent(MainActivity.this, LoginActivity.class));
                finish();
            }
        });
    }
}
