package com.derashanwari.counter.ui.fragments;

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

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.ui.activities.MainActivity;
import com.derashanwari.counter.utils.CounterStateMachine;
import com.derashanwari.counter.utils.FormatUtils;
import com.derashanwari.counter.utils.TableStateResolver;

/**
 * Operational Counter Dashboard.
 * Strictly operational counts only — NEVER displays Admin-only profit, net revenue,
 * expenses, khata balances, or staff management tools.
 */
public class DashboardFragment extends Fragment {

    private CounterRepository repo;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_dashboard, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        SwipeRefreshLayout swipe = view.findViewById(R.id.swipeDashboard);
        TextView tvGreeting = view.findViewById(R.id.tvDashGreeting);
        TextView tvSyncInfo = view.findViewById(R.id.tvDashSyncInfo);
        TextView tvRawBt = view.findViewById(R.id.tvDashRawBtStatus);

        TextView tvNew = view.findViewById(R.id.tvKpiNewOrders);
        TextView tvPrepReady = view.findViewById(R.id.tvKpiPrepReady);
        TextView tvTables = view.findViewById(R.id.tvKpiTables);
        TextView tvRiders = view.findViewById(R.id.tvKpiRiderOrders);
        TextView tvPendingSync = view.findViewById(R.id.tvKpiPendingSync);
        TextView tvPendingPrint = view.findViewById(R.id.tvKpiPendingPrint);

        boolean rawBtInstalled = repo.getPrinterManager().isRawBtInstalled();
        String btState = repo.getPrinterManager().getBluetoothStatusLabel();
        tvRawBt.setText(tvRawBt.getContext().getString(R.string.java_rawbt, tvRawBt.getContext().getString((rawBtInstalled ? R.string.java_installed : R.string.java_not_installed)), btState));

        long lastSync = repo.getPrefs().getLastSyncAtMs();
        tvSyncInfo.setText(tvSyncInfo.getContext().getString(R.string.java_last_cloud_sync, (lastSync > 0 ? FormatUtils.formatDateTime(lastSync) : tvSyncInfo.getContext().getString(R.string.java_not_synced_yet_offline_cache_active))));

        repo.observeSession().observe(getViewLifecycleOwner(), session -> {
            if (session != null) {
                tvGreeting.setText(tvGreeting.getContext().getString(R.string.java_counter_desk, session.displayName));
            }
        });

        repo.observeOrders().observe(getViewLifecycleOwner(), orders -> {
            int newCount = 0;
            int prepCount = 0;
            int readyCount = 0;
            int onWayCount = 0;
            if (orders != null) {
                for (CounterOrderEntity o : orders) {
                    String stage = CounterStateMachine.resolvePipelineStage(o.status, o.paymentMethod, o.paymentStatus);
                    if (CounterStateMachine.STAGE_NEW.equals(stage)) newCount++;
                    else if (CounterStateMachine.STAGE_PREPARING.equals(stage)) prepCount++;
                    else if (CounterStateMachine.STAGE_READY.equals(stage)) readyCount++;
                    else if (CounterStateMachine.STAGE_ON_WAY.equals(stage)) onWayCount++;
                }
            }
            tvNew.setText(String.valueOf(newCount));
            tvPrepReady.setText(prepCount + " / " + readyCount);
            tvRiders.setText(String.valueOf(onWayCount));
        });

        repo.observeTables().observe(getViewLifecycleOwner(), tables -> {
            int total = tables != null ? tables.size() : 0;
            int occupied = 0;
            if (tables != null) {
                for (DiningTableEntity t : tables) {
                    if (TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(t.status) || t.activeOrderId != null) {
                        occupied++;
                    }
                }
            }
            tvTables.setText(occupied + " / " + total);
        });

        repo.observePendingOpsCount().observe(getViewLifecycleOwner(), count ->
                tvPendingSync.setText(String.valueOf(count != null ? count : 0)));

        repo.observePendingPrintCount().observe(getViewLifecycleOwner(), count ->
                tvPendingPrint.setText(String.valueOf(count != null ? count : 0)));

        view.findViewById(R.id.btnQuickNewPos).setOnClickListener(v -> navigate("pos"));
        view.findViewById(R.id.btnQuickWhatsApp).setOnClickListener(v -> navigate("whatsapp"));
        view.findViewById(R.id.btnQuickTables).setOnClickListener(v -> navigate("tables"));
        view.findViewById(R.id.btnQuickSyncLog).setOnClickListener(v -> navigate("sync"));

        swipe.setOnRefreshListener(() -> repo.refreshAllFromServerAsync((ok, summary) -> {
            swipe.setRefreshing(false);
            long ts = repo.getPrefs().getLastSyncAtMs();
            tvSyncInfo.setText(tvSyncInfo.getContext().getString(R.string.java_last_cloud_sync, (ts > 0 ? FormatUtils.formatDateTime(ts) : "--")));
            if (getContext() != null) Toast.makeText(getContext(), summary, Toast.LENGTH_SHORT).show();
        }));
    }

    private void navigate(String section) {
        if (getActivity() instanceof MainActivity) {
            ((MainActivity) getActivity()).navigateToSection(section);
        }
    }
}
