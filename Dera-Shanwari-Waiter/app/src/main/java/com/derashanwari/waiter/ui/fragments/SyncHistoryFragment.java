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
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.ui.adapters.SyncRecordAdapter;

public class SyncHistoryFragment extends Fragment {

    private WaiterRepository repository;
    private SyncRecordAdapter adapter;
    private TextView tvSummaryTitle;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_sync_history, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View v, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(v, savedInstanceState);
        repository = WaiterApp.getInstance().getRepository();

        tvSummaryTitle = v.findViewById(R.id.tvSyncSummaryTitle);
        v.findViewById(R.id.btnRetrySyncAll).setOnClickListener(btn -> {
            repository.triggerSilentSync();
            Toast.makeText(requireContext(), R.string.java_synchronizing_pending_offline_records, Toast.LENGTH_SHORT).show();
        });

        RecyclerView rv = v.findViewById(R.id.rvSyncHistory);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new SyncRecordAdapter();
        rv.setAdapter(adapter);

        repository.observePendingOpsCount().observe(getViewLifecycleOwner(), count -> {
            int n = count == null ? 0 : count;
            tvSummaryTitle.setText(tvSummaryTitle.getContext().getString(R.string.java_text, n, tvSummaryTitle.getContext().getString((n == 1 ? R.string.java_pending_offline_action : R.string.java_pending_offline_actions))));
        });

        repository.observeSyncHistory().observe(getViewLifecycleOwner(), adapter::submitList);
    }
}
