package com.shanwari.rider.ui;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;

import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.R;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.TimeUtils;
import com.shanwari.rider.model.RiderAssignment;

import java.util.ArrayList;
import java.util.List;

public class HistoryActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private ListenerRegistration assignReg;
    private AssignmentAdapter adapter;

    private final List<RiderAssignment> allItems = new ArrayList<>();
    private String selectedTab = FirebaseContract.STATUS_DELIVERED;
    private int selectedDays = 1; // 1 = Today, 7 = Week, 30 = Month

    private TextView txtTotals, txtEmpty;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_history);

        repository = new RiderRepository(this);
        txtTotals = findViewById(R.id.txtHistoryTotals);
        txtEmpty = findViewById(R.id.txtHistoryEmpty);

        RecyclerView recycler = findViewById(R.id.recyclerHistory);
        recycler.setLayoutManager(new LinearLayoutManager(this));
        adapter = new AssignmentAdapter(a -> {
            // Historical records remain read-only; if non-cancelled, inspect summary
            if (!FirebaseContract.STATUS_CANCELLED.equals(a.status)) {
                Intent i = new Intent(this, OrderDetailActivity.class);
                i.putExtra(OrderDetailActivity.EXTRA_ASSIGNMENT_ID, a.id);
                i.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, a.orderId);
                startActivity(i);
            }
        }, true);
        recycler.setAdapter(adapter);

        findViewById(R.id.btnTabDelivered).setOnClickListener(v -> {
            selectedTab = FirebaseContract.STATUS_DELIVERED;
            applyFilter();
        });
        findViewById(R.id.btnTabFailed).setOnClickListener(v -> {
            selectedTab = FirebaseContract.STATUS_FAILED;
            applyFilter();
        });
        findViewById(R.id.btnTabCancelled).setOnClickListener(v -> {
            selectedTab = FirebaseContract.STATUS_CANCELLED;
            applyFilter();
        });

        findViewById(R.id.btnFilterToday).setOnClickListener(v -> {
            selectedDays = 1;
            applyFilter();
        });
        findViewById(R.id.btnFilterWeek).setOnClickListener(v -> {
            selectedDays = 7;
            applyFilter();
        });
        findViewById(R.id.btnFilterMonth).setOnClickListener(v -> {
            selectedDays = 30;
            applyFilter();
        });

        BottomNavigationView nav = findViewById(R.id.bottomNav);
        bindBottomNav(nav, R.id.nav_history);
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            finish();
            return;
        }
        assignReg = repository.listenAssignments(user.getUid(), new RiderRepository.Callback<List<RiderAssignment>>() {
            @Override
            public void onSuccess(List<RiderAssignment> items) {
                if (isFinishing() || isDestroyed()) return;
                allItems.clear();
                if (items != null) {
                    for (RiderAssignment a : items) {
                        if (a.isTerminal()) allItems.add(a);
                    }
                }
                applyFilter();
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(HistoryActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (assignReg != null) {
            assignReg.remove();
            assignReg = null;
        }
    }

    private void applyFilter() {
        List<RiderAssignment> filtered = new ArrayList<>();
        double totalPkr = 0;
        for (RiderAssignment a : allItems) {
            boolean matchesTab = selectedTab.equals(a.status)
                    || (FirebaseContract.STATUS_FAILED.equals(selectedTab) && FirebaseContract.STATUS_DECLINED.equals(a.status));
            if (matchesTab && TimeUtils.isWithinDaysKarachi(a.assignedAt, selectedDays)) {
                filtered.add(a);
                totalPkr += a.totalPkr;
            }
        }
        adapter.submitList(filtered);
        txtEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
        String rangeLabel = selectedDays == 1 ? getString(R.string.filter_today)
                : (selectedDays == 7 ? getString(R.string.filter_week) : getString(R.string.filter_month));
        txtTotals.setText(rangeLabel + " · " + filtered.size() + " orders · Total Rs. " + Math.round(totalPkr));
    }
}
