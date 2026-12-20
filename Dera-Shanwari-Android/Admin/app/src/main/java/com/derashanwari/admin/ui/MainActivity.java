package com.derashanwari.admin.ui;

import android.content.Intent;
import android.os.Bundle;

import androidx.appcompat.app.AppCompatActivity;
import androidx.fragment.app.Fragment;

import com.derashanwari.admin.R;
import com.derashanwari.admin.auth.SuperAdminAuthManager;
import com.derashanwari.admin.databinding.ActivityMainBinding;
import com.google.firebase.auth.FirebaseUser;

public class MainActivity extends AppCompatActivity {

    private ActivityMainBinding binding;
    private SuperAdminAuthManager authManager;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        authManager = new SuperAdminAuthManager(this);

        FirebaseUser user = authManager.getCurrentUser();
        if (!authManager.isAuthorizedSuperAdmin(user)) {
            returnToLogin();
            return;
        }

        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        binding.tvTopbarEmail.setText(user.getEmail());
        binding.btnTopbarSignOut.setOnClickListener(v -> authManager.signOut(this::returnToLogin));

        binding.bottomNavigation.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_dashboard) {
                switchFragment(new DashboardFragment(), "Dera Shanwari Admin");
                return true;
            } else if (id == R.id.nav_orders) {
                switchFragment(new OrdersMonitorFragment(), "Orders Monitor");
                return true;
            } else if (id == R.id.nav_staff) {
                switchFragment(new StaffAccessFragment(), "Staff & Devices");
                return true;
            } else if (id == R.id.nav_operations) {
                switchFragment(new OperationsMonitorFragment(), "Operations Monitor");
                return true;
            }
            return false;
        });

        if (savedInstanceState == null) {
            switchFragment(new DashboardFragment(), "Dera Shanwari Admin");
        }
    }

    private void switchFragment(Fragment fragment, String title) {
        binding.tvTopbarTitle.setText(title);
        getSupportFragmentManager()
                .beginTransaction()
                .replace(R.id.fragment_container, fragment)
                .commit();
    }

    private void returnToLogin() {
        Intent intent = new Intent(this, LoginActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(intent);
        finish();
    }
}
