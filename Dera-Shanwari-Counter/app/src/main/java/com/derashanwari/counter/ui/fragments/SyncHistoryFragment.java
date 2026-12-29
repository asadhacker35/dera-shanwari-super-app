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
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.PendingOperationEntity;
import com.derashanwari.counter.data.local.SyncHistoryEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.sync.SyncScheduler;
import com.derashanwari.counter.ui.adapters.SyncRecordAdapter;
import com.derashanwari.counter.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

/**
 * Sync & Offline Queue Screen displaying transparent statuses:
 * Saved on device | Waiting for sync | Synchronizing | Synced | Failed | Conflict requires attention
 */
public class SyncHistoryFragment extends Fragment {

    private CounterRepository repo;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_sync_history, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        TextView tvSummaryDetail = view.findViewById(R.id.tvSyncSummaryDetail);
        RecyclerView rvPending = view.findViewById(R.id.rvPendingOps);
        RecyclerView rvHistory = view.findViewById(R.id.rvSyncHistory);

        rvPending.setLayoutManager(new LinearLayoutManager(requireContext()));
        rvHistory.setLayoutManager(new LinearLayoutManager(requireContext()));

        SyncRecordAdapter pendingAdapter = new SyncRecordAdapter();
        SyncRecordAdapter historyAdapter = new SyncRecordAdapter();
        rvPending.setAdapter(pendingAdapter);
        rvHistory.setAdapter(historyAdapter);

        updateHeaderText(tvSummaryDetail);

        view.findViewById(R.id.btnTriggerSyncNow).setOnClickListener(v -> {
            SyncScheduler.enqueueImmediateSync(requireContext());
            repo.refreshAllFromServerAsync((ok, summary) -> {
                updateHeaderText(tvSummaryDetail);
                if (getContext() != null) Toast.makeText(getContext(), summary, Toast.LENGTH_SHORT).show();
            });
        });

        repo.observePendingOperations().observe(getViewLifecycleOwner(), ops -> {
            List<SyncRecordAdapter.Row> rows = new ArrayList<>();
            if (ops != null) {
                for (PendingOperationEntity op : ops) {
                    String sub = op.opType + " • " + FormatUtils.formatDateTime(op.createdAtMs)
                            + " • Retries: " + op.retryCount
                            + (op.lastError != null && !op.lastError.isEmpty() ? "\nError: " + op.lastError : "");
                    rows.add(new SyncRecordAdapter.Row(op.summaryLabel, op.syncState, sub));
                }
            }
            pendingAdapter.submitList(rows);
            updateHeaderText(tvSummaryDetail);
        });

        repo.observeSyncHistory().observe(getViewLifecycleOwner(), history -> {
            List<SyncRecordAdapter.Row> rows = new ArrayList<>();
            if (history != null) {
                for (SyncHistoryEntity h : history) {
                    String sub = FormatUtils.formatDateTime(h.timestampMs)
                            + (h.detail != null && !h.detail.isEmpty() ? " • " + h.detail : "");
                    rows.add(new SyncRecordAdapter.Row(h.summary, h.status, sub));
                }
            }
            historyAdapter.submitList(rows);
        });
    }

    private void updateHeaderText(TextView tv) {
        long lastSync = repo.getPrefs().getLastSyncAtMs();
        boolean online = repo.getNetworkMonitor().isOnline();
        tv.setText(tv.getContext().getString(R.string.java_connectivity_device_id_last_sync, tv.getContext().getString((online ? R.string.java_online_2 : R.string.java_offline_2)), repo.getPrefs().getDeviceId(), (lastSync > 0 ? FormatUtils.formatDateTime(lastSync) : tv.getContext().getString(R.string.java_not_synced_yet))));
    }
}
