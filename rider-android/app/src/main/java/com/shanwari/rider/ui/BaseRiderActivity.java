package com.shanwari.rider.ui;

import android.content.Context;
import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.shanwari.rider.R;
import com.shanwari.rider.data.LocaleHelper;

public abstract class BaseRiderActivity extends AppCompatActivity {
    @Override
    protected void attachBaseContext(Context newBase) {
        super.attachBaseContext(LocaleHelper.wrapContext(newBase));
    }

    protected void bindBottomNav(@NonNull BottomNavigationView nav, int selectedItemId) {
        nav.setSelectedItemId(selectedItemId);
        nav.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == selectedItemId) return true;
            Intent intent = null;
            if (id == R.id.nav_home) {
                intent = new Intent(this, DashboardActivity.class);
            } else if (id == R.id.nav_orders) {
                intent = new Intent(this, AssignmentsActivity.class);
            } else if (id == R.id.nav_history) {
                intent = new Intent(this, HistoryActivity.class);
            } else if (id == R.id.nav_profile) {
                intent = new Intent(this, ProfileSettingsActivity.class);
            }
            if (intent != null) {
                try {
                    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    startActivity(intent);
                    overridePendingTransition(0, 0);
                    if (!(this instanceof DashboardActivity)) {
                        finish();
                    }
                    return true;
                } catch (Throwable ignored) {
                    return false;
                }
            }
            return false;
        });
    }
}
