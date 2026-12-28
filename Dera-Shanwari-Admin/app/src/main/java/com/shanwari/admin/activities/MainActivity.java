package com.shanwari.admin.activities;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.ImageButton;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.GravityCompat;
import androidx.drawerlayout.widget.DrawerLayout;
import androidx.fragment.app.Fragment;

import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.bottomnavigation.BottomNavigationView;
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
import com.shanwari.admin.fragments.SettingsFragment;
import com.shanwari.admin.fragments.StaffFragment;
import com.shanwari.admin.fragments.TablesFragment;
import com.shanwari.admin.notifications.AdminMessagingService;

public class MainActivity extends AppCompatActivity {
    public interface RefreshableFragment {
        void onRefreshRequested();
    }

    private DrawerLayout drawerLayout;
    private MaterialToolbar toolbar;
    private BottomNavigationView bottomNav;
    private Fragment currentFragment;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (AuthSessionManager.getCurrentUser() == null) {
            startActivity(new Intent(this, LoginActivity.class));
            finish();
            return;
        }
        setContentView(R.layout.activity_main);

        drawerLayout = findViewById(R.id.drawerLayout);
        toolbar = findViewById(R.id.toolbar);
        bottomNav = findViewById(R.id.bottomNav);
        NavigationView navView = findViewById(R.id.navigationView);
        ImageButton btnRefresh = findViewById(R.id.btnHeaderRefresh);

        toolbar.setNavigationOnClickListener(v -> drawerLayout.openDrawer(GravityCompat.START));
        btnRefresh.setOnClickListener(v -> {
            if (currentFragment instanceof RefreshableFragment) {
                ((RefreshableFragment) currentFragment).onRefreshRequested();
            }
        });

        View header = navView.getHeaderView(0);
        TextView txtEmail = header.findViewById(R.id.txtNavEmail);
        TextView txtRole = header.findViewById(R.id.txtNavRole);
        txtEmail.setText(AuthSessionManager.getVerifiedEmail());
        txtRole.setText(AuthSessionManager.isVerifiedOwner()
                ? "SUPER ADMIN / OWNER"
                : AuthSessionManager.getVerifiedRole().toUpperCase());

        navView.setNavigationItemSelectedListener(item -> {
            drawerLayout.closeDrawer(GravityCompat.START);
            int id = item.getItemId();
            if (id == R.id.drawer_dashboard) showSection(new DashboardFragment(), "Home");
            else if (id == R.id.drawer_orders) showSection(new OrdersFragment(), "Orders");
            else if (id == R.id.drawer_tables) showSection(new TablesFragment(), "Tables");
            else if (id == R.id.drawer_menu) showSection(new MenuFragment(), "Menu");
            else if (id == R.id.drawer_offers) showSection(new OffersFragment(), "Offers");
            else if (id == R.id.drawer_inventory) showSection(new InventoryFragment(), "Inventory");
            else if (id == R.id.drawer_staff) showSection(new StaffFragment(), "Staff & Access");
            else if (id == R.id.drawer_customers) showSection(new CustomersFragment(), "Customers");
            else if (id == R.id.drawer_finance) showSection(new FinanceFragment(), "Finance");
            else if (id == R.id.drawer_notifications) showSection(new NotificationsFragment(), "Notifications");
            else if (id == R.id.drawer_settings) showSection(new SettingsFragment(), "Settings");
            else if (id == R.id.drawer_logout) performLogout();
            return true;
        });

        bottomNav.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_dashboard) { showSection(new DashboardFragment(), "Home"); return true; }
            if (id == R.id.nav_orders) { showSection(new OrdersFragment(), "Orders"); return true; }
            if (id == R.id.nav_menu) { showSection(new MenuFragment(), "Menu"); return true; }
            if (id == R.id.nav_finance) { showSection(new FinanceFragment(), "Finance"); return true; }
            if (id == R.id.nav_more) { drawerLayout.openDrawer(GravityCompat.START); return false; }
            return false;
        });

        if (savedInstanceState == null) {
            showSection(new DashboardFragment(), "Home");
        }

        requestNotificationsAndRegisterFcm();
    }

    public void navigateToModule(String module) {
        switch (module) {
            case "orders": showSection(new OrdersFragment(), "Orders"); break;
            case "tables": showSection(new TablesFragment(), "Tables"); break;
            case "menu": showSection(new MenuFragment(), "Menu"); break;
            case "finance": showSection(new FinanceFragment(), "Finance"); break;
            default: showSection(new DashboardFragment(), "Home"); break;
        }
    }

    private void showSection(Fragment fragment, String title) {
        currentFragment = fragment;
        toolbar.setTitle(title);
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
