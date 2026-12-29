package com.derashanwari.waiter.ui.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.DineInOrderEntity;
import com.derashanwari.waiter.data.local.DiningTableEntity;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.ui.activities.MainActivity;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterTableResolver;

import java.util.ArrayList;
import java.util.List;

/**
 * Waiter-only Operational Dashboard.
 * Displays table counts, active dine-in serving status, assigned tables, and offline sync queue.
 * Strictly NEVER shows Admin revenue, profit, expense, or financial reports.
 */
public class DashboardFragment extends Fragment {

    private WaiterRepository repository;
    private TextView tvWelcome, tvLastSync, tvFree, tvOccupied, tvReady, tvPreparing, tvMyTables, tvPendingSync;
    private SwipeRefreshLayout swipe;

    private List<DiningTableEntity> cachedTables = new ArrayList<>();
    private List<DineInOrderEntity> cachedOrders = new ArrayList<>();
    private WaiterSessionEntity currentSession;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_dashboard, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View v, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(v, savedInstanceState);
        repository = WaiterApp.getInstance().getRepository();

        swipe = v.findViewById(R.id.swipeDashboard);
        tvWelcome = v.findViewById(R.id.tvWelcomeWaiter);
        tvLastSync = v.findViewById(R.id.tvLastSyncTime);
        tvFree = v.findViewById(R.id.tvStatFreeTables);
        tvOccupied = v.findViewById(R.id.tvStatOccupiedTables);
        tvReady = v.findViewById(R.id.tvStatReadyOrders);
        tvPreparing = v.findViewById(R.id.tvStatPreparingOrders);
        tvMyTables = v.findViewById(R.id.tvStatMyTables);
        tvPendingSync = v.findViewById(R.id.tvStatPendingSync);

        swipe.setOnRefreshListener(() -> {
            repository.triggerSilentSync();
            swipe.postDelayed(() -> swipe.setRefreshing(false), 900);
        });

        v.findViewById(R.id.btnQuickOpenTables).setOnClickListener(btn -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).navigateToTables();
            }
        });

        v.findViewById(R.id.btnQuickSyncNow).setOnClickListener(btn -> {
            repository.triggerSilentSync();
            Toast.makeText(requireContext(), R.string.java_background_sync_triggered, Toast.LENGTH_SHORT).show();
        });

        repository.observeSession().observe(getViewLifecycleOwner(), s -> {
            currentSession = s;
            if (s != null) tvWelcome.setText(tvWelcome.getContext().getString(R.string.java_welcome, s.displayName));
            recomputeMetrics();
        });

        repository.observeTables().observe(getViewLifecycleOwner(), tables -> {
            cachedTables = tables == null ? new ArrayList<>() : tables;
            recomputeMetrics();
        });

        repository.observeDineInOrders().observe(getViewLifecycleOwner(), orders -> {
            cachedOrders = orders == null ? new ArrayList<>() : orders;
            recomputeMetrics();
        });

        repository.observePendingOpsCount().observe(getViewLifecycleOwner(), count -> {
            tvPendingSync.setText(String.valueOf(count == null ? 0 : count));
        });
    }

    private void recomputeMetrics() {
        int freeCount = 0;
        int occupiedCount = 0;
        int myTablesCount = 0;
        String myEmail = currentSession != null && currentSession.email != null ? currentSession.email : "";

        for (DiningTableEntity t : cachedTables) {
            String vis = WaiterTableResolver.resolveVisualStatus(t.status, t.activeOrderId, null);
            if (WaiterTableResolver.TABLE_FREE.equals(vis)) {
                freeCount++;
            } else if (WaiterTableResolver.TABLE_OCCUPIED.equals(vis)) {
                occupiedCount++;
                if (!myEmail.isEmpty() && myEmail.equalsIgnoreCase(t.assignedWaiterEmail)) {
                    myTablesCount++;
                }
            }
        }

        int readyCount = 0;
        int preparingCount = 0;
        for (DineInOrderEntity o : cachedOrders) {
            if ("completed".equalsIgnoreCase(o.status) || "cancelled".equalsIgnoreCase(o.status)) continue;
            if ("ready".equalsIgnoreCase(o.status) && !o.isServed) {
                readyCount++;
            } else if (!o.isServed) {
                preparingCount++;
            }
        }

        tvFree.setText(String.valueOf(freeCount));
        tvOccupied.setText(String.valueOf(occupiedCount));
        tvReady.setText(String.valueOf(readyCount));
        tvPreparing.setText(String.valueOf(preparingCount));
        tvMyTables.setText(String.valueOf(myTablesCount));

        long lastSync = repository.getPrefs().getLastSyncAtMs();
        tvLastSync.setText(tvLastSync.getContext().getString(R.string.java_last_synced, (lastSync > 0 ? FormatUtils.formatDateTime(lastSync) : tvLastSync.getContext().getString(R.string.java_not_synced_yet))));
    }
}
