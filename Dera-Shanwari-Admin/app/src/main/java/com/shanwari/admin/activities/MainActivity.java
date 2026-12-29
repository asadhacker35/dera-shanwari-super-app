package com.shanwari.admin.activities;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.GravityCompat;
import androidx.drawerlayout.widget.DrawerLayout;
import androidx.fragment.app.Fragment;

import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.navigation.NavigationView;
import com.google.firebase.messaging.FirebaseMessaging;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.R;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.fragments.CustomersFragment;
import com.shanwari.admin.fragments.DashboardFragment;
import com.shanwari.admin.fragments.FinanceFragment;
import com.shanwari.admin.fragments.InventoryFragment;
import com.shanwari.admin.fragments.MenuFragment;
import com.shanwari.admin.fragments.NotificationsFragment;
import com.shanwari.admin.fragments.OffersFragment;
import com.shanwari.admin.fragments.OrdersFragment;
import com.shanwari.admin.fragments.ReportsFragment;
import com.shanwari.admin.fragments.RidersFragment;
import com.shanwari.admin.fragments.SettingsFragment;
import com.shanwari.admin.fragments.StaffFragment;
import com.shanwari.admin.fragments.SyncMonitoringFragment;
import com.shanwari.admin.fragments.TablesFragment;
import com.shanwari.admin.notifications.AdminMessagingService;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends AppCompatActivity {
    public interface RefreshableFragment {
        void onRefreshRequested();
    }

    private DrawerLayout drawerLayout;
    private MaterialToolbar toolbar;
    private TextView txtOnlineBadge;
    private BottomNavigationView bottomNav;
    private LinearLayout layoutTopSectionTabs;
    private Fragment currentFragment;
    private final List<MaterialButton> topTabButtons = new ArrayList<>();
    private final List<String> topTabKeys = new ArrayList<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (AuthSessionManager.getCurrentUser() == null && AuthSessionManager.getVerifiedEmail().isEmpty()) {
            startActivity(new Intent(this, LoginActivity.class));
            finish();
            return;
        }
        setContentView(R.layout.activity_main);

        drawerLayout = findViewById(R.id.drawerLayout);
        toolbar = findViewById(R.id.toolbar);
        txtOnlineBadge = findViewById(R.id.txtOnlineBadge);
        bottomNav = findViewById(R.id.bottomNav);
        layoutTopSectionTabs = findViewById(R.id.layoutTopSectionTabs);
        NavigationView navView = findViewById(R.id.navigationView);
        ImageButton btnRefresh = findViewById(R.id.btnHeaderRefresh);
        ImageButton btnOpenDrawer = findViewById(R.id.btnOpenDrawer);

        btnOpenDrawer.setOnClickListener(v -> drawerLayout.openDrawer(GravityCompat.START));
        toolbar.setNavigationOnClickListener(v -> drawerLayout.openDrawer(GravityCompat.START));
        btnRefresh.setOnClickListener(v -> {
            if (currentFragment instanceof RefreshableFragment) {
                ((RefreshableFragment) currentFragment).onRefreshRequested();
            }
        });

        observeConnectivity();
        buildTopSectionTabs();

        View header = navView.getHeaderView(0);
        TextView txtEmail = header.findViewById(R.id.txtNavEmail);
        TextView txtRole = header.findViewById(R.id.txtNavRole);
        txtEmail.setText(AuthSessionManager.getVerifiedEmail());
        txtRole.setText((AuthSessionManager.isVerifiedOwner() ? txtRole.getContext().getString(R.string.java_super_admin_owner) : AuthSessionManager.getVerifiedRole().toUpperCase()));

        navView.setNavigationItemSelectedListener(item -> {
            drawerLayout.closeDrawer(GravityCompat.START);
            int id = item.getItemId();
            if (id == R.id.drawer_dashboard) showSection(new DashboardFragment(), "Dera Shanwari Admin", "overview");
            else if (id == R.id.drawer_orders) showSection(new OrdersFragment(), "Orders", "orders");
            else if (id == R.id.drawer_tables) showSection(new TablesFragment(), "Tables", "tables");
            else if (id == R.id.drawer_menu) showSection(new MenuFragment(), "Menu", "menu");
            else if (id == R.id.drawer_offers) showSection(new OffersFragment(), "Offers", "offers");
            else if (id == R.id.drawer_inventory) showSection(new InventoryFragment(), "Inventory", "inventory");
            else if (id == R.id.drawer_staff) showSection(new StaffFragment(), "Staff & Counters", "staff");
            else if (id == R.id.drawer_customers) showSection(new CustomersFragment(), "Customers", "customers");
            else if (id == R.id.drawer_finance) showSection(new FinanceFragment(), "Payments", "finance");
            else if (id == R.id.drawer_notifications) showSection(new NotificationsFragment(), "Notifications", "notifications");
            else if (id == R.id.drawer_settings) showSection(new SettingsFragment(), "Settings", "settings");
            else if (id == R.id.drawer_logout) performLogout();
            return true;
        });

        bottomNav.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_dashboard) { showSection(new DashboardFragment(), "Dera Shanwari Admin", "overview"); return true; }
            if (id == R.id.nav_orders) { showSection(new OrdersFragment(), "Orders", "orders"); return true; }
            if (id == R.id.nav_menu) { showSection(new MenuFragment(), "Menu", "menu"); return true; }
            if (id == R.id.nav_finance) { showSection(new FinanceFragment(), "Payments", "finance"); return true; }
            if (id == R.id.nav_more) { drawerLayout.openDrawer(GravityCompat.START); return false; }
            return false;
        });

        if (savedInstanceState == null) {
            showSection(new DashboardFragment(), "Dera Shanwari Admin", "overview");
        }

        requestNotificationsAndRegisterFcm();
    }

    private void observeConnectivity() {
        if (AdminApp.getInstance() != null && AdminApp.getInstance().getNetworkMonitor() != null) {
            AdminApp.getInstance().getNetworkMonitor().observeOnline().observe(this, online -> {
                boolean isOnline = Boolean.TRUE.equals(online);
                txtOnlineBadge.setText((isOnline ? R.string.ui_online : R.string.java_offline));
                txtOnlineBadge.setTextColor(ContextCompat.getColor(this, isOnline ? R.color.status_success : R.color.status_danger));
                txtOnlineBadge.setBackgroundColor(ContextCompat.getColor(this, isOnline ? R.color.status_success_bg : R.color.status_danger_bg));
            });
        }
    }

    private void buildTopSectionTabs() {
        String[][] tabs = {
                {"overview", "Overview"},
                {"orders", "Orders"},
                {"tables", "Tables"},
                {"riders", "Riders & COD"},
                {"finance", "Payments"},
                {"staff", "Staff & Counters"},
                {"reports", "Reports"},
                {"menu", "Menu"},
                {"sync", "Ops & Sync"}
        };
        float d = getResources().getDisplayMetrics().density;
        for (String[] t : tabs) {
            MaterialButton btn = new MaterialButton(this);
            btn.setText(t[1]);
            btn.setAllCaps(false);
            btn.setTextSize(12);
            btn.setCornerRadius((int) (10 * d));
            btn.setInsetTop(0);
            btn.setInsetBottom(0);
            btn.setPadding((int) (12 * d), 0, (int) (12 * d), 0);
            btn.setStrokeWidth((int) d);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, (int) (36 * d));
            lp.setMarginEnd((int) (6 * d));
            btn.setLayoutParams(lp);
            final String key = t[0];
            btn.setOnClickListener(v -> navigateToModule(key));
            layoutTopSectionTabs.addView(btn);
            topTabButtons.add(btn);
            topTabKeys.add(key);
        }
        highlightTopTab("overview");
    }

    private void highlightTopTab(String activeKey) {
        for (int i = 0; i < topTabButtons.size(); i++) {
            MaterialButton b = topTabButtons.get(i);
            boolean active = topTabKeys.get(i).equals(activeKey);
            b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(
                    ContextCompat.getColor(this, active ? R.color.brand_primary : R.color.ds_surface)));
            b.setTextColor(ContextCompat.getColor(this, active ? R.color.on_brand_primary : R.color.ds_text));
            b.setStrokeColor(android.content.res.ColorStateList.valueOf(
                    ContextCompat.getColor(this, active ? R.color.brand_primary : R.color.ds_border)));
        }
    }

    public void navigateToModule(String module) {
        switch (module) {
            case "orders": showSection(new OrdersFragment(), "Orders", "orders"); break;
            case "tables": showSection(new TablesFragment(), "Tables", "tables"); break;
            case "riders": showSection(new RidersFragment(), "Riders & COD", "riders"); break;
            case "menu": showSection(new MenuFragment(), "Menu", "menu"); break;
            case "finance": showSection(new FinanceFragment(), "Payments", "finance"); break;
            case "staff": showSection(new StaffFragment(), "Staff & Counters", "staff"); break;
            case "reports": showSection(new ReportsFragment(), "Reports", "reports"); break;
            case "sync": showSection(new SyncMonitoringFragment(), "Ops & Sync", "sync"); break;
            default: showSection(new DashboardFragment(), "Dera Shanwari Admin", "overview"); break;
        }
    }

    private void showSection(Fragment fragment, String title, String tabKey) {
        currentFragment = fragment;
        toolbar.setTitle(title);
        highlightTopTab(tabKey);
        getSupportFragmentManager()
                .beginTransaction()
                .setCustomAnimations(R.anim.fade_in, R.anim.fade_out)
                .replace(R.id.fragmentContainer, fragment)
                .commit();
    }

    public void performLogout() {
        AuthSessionManager.signOut(this);
        Intent intent = new Intent(this, LoginActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(intent);
        finish();
    }

    private void requestNotificationsAndRegisterFcm() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1001);
            }
        }
        try {
            if (AdminApp.getInstance().isFirebaseReady()) {
                FirebaseMessaging.getInstance().getToken()
                        .addOnSuccessListener(AdminMessagingService::registerTokenWithBackend);
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onBackPressed() {
        if (drawerLayout.isDrawerOpen(GravityCompat.START)) {
            drawerLayout.closeDrawer(GravityCompat.START);
        } else {
            super.onBackPressed();
        }
    }
}
