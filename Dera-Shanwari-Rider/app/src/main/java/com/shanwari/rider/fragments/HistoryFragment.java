package com.shanwari.rider.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.shanwari.rider.R;
import com.shanwari.rider.activities.DeliveryDetailActivity;
import com.shanwari.rider.adapters.DeliveryAdapter;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.DeliveryAssignmentEntity;
import com.shanwari.rider.utils.DeliveryStateMachine;

import java.util.ArrayList;
import java.util.List;

/**
 * Completed, Cancelled, Declined, and Failed delivery history (strictly delivery-only, no earnings/bills).
 */
public class HistoryFragment extends Fragment {
    private SwipeRefreshLayout swipe;
    private TextView tvEmpty;
    private DeliveryAdapter adapter;
    private String observedRiderId = "";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_history, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        swipe = view.findViewById(R.id.swipeHistory);
        tvEmpty = view.findViewById(R.id.tvHistoryEmpty);

        RecyclerView rv = view.findViewById(R.id.rvHistory);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new DeliveryAdapter(new DeliveryAdapter.Listener() {
            @Override
            public void onOpenDetail(DeliveryAssignmentEntity assignment) {
                Intent i = new Intent(requireContext(), DeliveryDetailActivity.class);
                i.putExtra(DeliveryDetailActivity.EXTRA_ASSIGNMENT_ID, assignment.id);
                startActivity(i);
            }

            @Override
            public void onQuickAction(DeliveryAssignmentEntity assignment, String nextTargetStatus) {
                // Terminal history entries have no quick actions
            }
        });
        rv.setAdapter(adapter);

        swipe.setOnRefreshListener(() ->
                RiderRepository.getInstance(requireContext()).refreshFromServerAsync((ok, msg) -> {
                    if (isAdded()) swipe.setRefreshing(false);
                }));

        RiderRepository repo = RiderRepository.getInstance(requireContext());
        repo.observeProfile().observe(getViewLifecycleOwner(), profile -> {
            if (profile == null || profile.riderId.equals(observedRiderId)) return;
            observedRiderId = profile.riderId;
            repo.observeAssignments(profile.riderId).observe(getViewLifecycleOwner(), all -> {
                List<DeliveryAssignmentEntity> past = new ArrayList<>();
                if (all != null) {
                    for (DeliveryAssignmentEntity d : all) {
                        if (DeliveryStateMachine.isTerminal(d.getEffectiveStatus())) {
                            past.add(d);
                        }
                    }
                }
                adapter.submitList(past);
                tvEmpty.setVisibility(past.isEmpty() ? View.VISIBLE : View.GONE);
            });
        });
    }
}
