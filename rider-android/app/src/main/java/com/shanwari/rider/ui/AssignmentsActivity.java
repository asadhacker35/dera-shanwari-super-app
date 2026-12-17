package com.shanwari.rider.ui;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;

import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.R;
import com.shanwari.rider.data.NetworkMonitor;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.model.RiderAssignment;

import java.util.ArrayList;
import java.util.List;

public class AssignmentsActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private NetworkMonitor networkMonitor;
    private ListenerRegistration assignReg;
    private AssignmentAdapter adapter;

    private SwipeRefreshLayout swipeRefresh;
    private TextView txtEmpty;
    private TextView txtSync;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_assignments);

        repository = new RiderRepository(this);
        networkMonitor = new NetworkMonitor(this);

        swipeRefresh = findViewById(R.id.swipeAssignments);
        txtEmpty = findViewById(R.id.txtAssignmentsEmpty);
        txtSync = findViewById(R.id.txtAssignmentsSync);

        RecyclerView recycler = findViewById(R.id.recyclerAssignments);
        recycler.setLayoutManager(new LinearLayoutManager(this));
        adapter = new AssignmentAdapter(a -> {
            Intent i = new Intent(this, OrderDetailActivity.class);
            i.putExtra(OrderDetailActivity.EXTRA_ASSIGNMENT_ID, a.id);
            i.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, a.orderId);
            startActivity(i);
        }, false);
        recycler.setAdapter(adapter);

        BottomNavigationView nav = findViewById(R.id.bottomNav);
        bindBottomNav(nav, R.id.nav_orders);

        swipeRefresh.setOnRefreshListener(() -> {
            repository.flushOfflineQueue(null);
            swipeRefresh.setRefreshing(false);
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            finish();
            return;
        }
        networkMonitor.start(online -> runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed()) {
                txtSync.setText(online ? getString(R.string.conn_online) : getString(R.string.conn_offline));
            }
        }));

        assignReg = repository.listenAssignments(user.getUid(), new RiderRepository.Callback<List<RiderAssignment>>() {
            @Override
            public void onSuccess(List<RiderAssignment> all) {
                if (isFinishing() || isDestroyed()) return;
                List<RiderAssignment> active = new ArrayList<>();
                if (all != null) {
                    for (RiderAssignment a : all) {
                        if (a.isActive()) active.add(a);
                    }
                }
                adapter.submitList(active);
                txtEmpty.setVisibility(active.isEmpty() ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(AssignmentsActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        networkMonitor.stop();
        if (assignReg != null) {
            assignReg.remove();
            assignReg = null;
        }
    }
}
