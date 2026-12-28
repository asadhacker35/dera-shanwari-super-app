package com.shanwari.rider.fragments;

import android.content.Intent;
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
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.chip.ChipGroup;
import com.shanwari.rider.R;
import com.shanwari.rider.activities.DeliveryDetailActivity;
import com.shanwari.rider.adapters.DeliveryAdapter;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.DeliveryAssignmentEntity;
import com.shanwari.rider.sync.SyncScheduler;
import com.shanwari.rider.utils.DeliveryStateMachine;

import java.util.ArrayList;
import java.util.List;

/**
 * Filterable Assigned & Active Deliveries screen backed by Room LiveData.
 */
public class DeliveriesFragment extends Fragment {
    private static final String ARG_FILTER = "filter";
    public static final String FILTER_ALL_ACTIVE = "all_active";
    public static final String FILTER_ASSIGNED = "assigned";
    public static final String FILTER_ACCEPTED = "accepted";
    public static final String FILTER_ON_WAY = "on_way";

    private SwipeRefreshLayout swipe;
    private TextView tvEmpty;
    private ChipGroup chipGroup;
    private DeliveryAdapter adapter;

    private String currentFilter = FILTER_ALL_ACTIVE;
    private List<DeliveryAssignmentEntity> latestAll = new ArrayList<>();
    private String observedRiderId = "";

    public static DeliveriesFragment newInstance(String initialFilter) {
        DeliveriesFragment f = new DeliveriesFragment();
        Bundle args = new Bundle();
        args.putString(ARG_FILTER, initialFilter != null ? initialFilter : FILTER_ALL_ACTIVE);
        f.setArguments(args);
        return f;
    }

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_deliveries, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        if (getArguments() != null) {
            currentFilter = getArguments().getString(ARG_FILTER, FILTER_ALL_ACTIVE);
        }

        swipe = view.findViewById(R.id.swipeDeliveries);
        tvEmpty = view.findViewById(R.id.tvDeliveriesEmpty);
        chipGroup = view.findViewById(R.id.chipGroupFilter);

        RecyclerView rv = view.findViewById(R.id.rvDeliveries);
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
                RiderRepository.getInstance(requireContext()).queueDeliveryStatusTransition(
                        assignment, nextTargetStatus, "",
                        (ok, msg) -> {
                            if (isAdded()) Toast.makeText(requireContext(), msg, Toast.LENGTH_SHORT).show();
                        }
                );
            }
        });
        rv.setAdapter(adapter);

        selectInitialChip();
        chipGroup.setOnCheckedStateChangeListener((group, checkedIds) -> {
            if (checkedIds.isEmpty()) return;
            int id = checkedIds.get(0);
            if (id == R.id.chipNewAssigned) currentFilter = FILTER_ASSIGNED;
            else if (id == R.id.chipAccepted) currentFilter = FILTER_ACCEPTED;
            else if (id == R.id.chipOnWay) currentFilter = FILTER_ON_WAY;
            else currentFilter = FILTER_ALL_ACTIVE;
            applyFilter();
        });

        swipe.setOnRefreshListener(() -> {
            SyncScheduler.enqueueImmediateSync(requireContext());
            RiderRepository.getInstance(requireContext()).refreshFromServerAsync((ok, msg) -> {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(requireContext(), msg, Toast.LENGTH_SHORT).show();
            });
        });

        RiderRepository repo = RiderRepository.getInstance(requireContext());
        repo.observeProfile().observe(getViewLifecycleOwner(), profile -> {
            if (profile == null || profile.riderId.equals(observedRiderId)) return;
            observedRiderId = profile.riderId;
            repo.observeAssignments(profile.riderId).observe(getViewLifecycleOwner(), list -> {
                latestAll = list != null ? list : new ArrayList<>();
                applyFilter();
            });
        });
    }

    private void selectInitialChip() {
        if (FILTER_ASSIGNED.equals(currentFilter)) chipGroup.check(R.id.chipNewAssigned);
        else if (FILTER_ACCEPTED.equals(currentFilter)) chipGroup.check(R.id.chipAccepted);
        else if (FILTER_ON_WAY.equals(currentFilter)) chipGroup.check(R.id.chipOnWay);
        else chipGroup.check(R.id.chipAllActive);
    }

    private void applyFilter() {
        List<DeliveryAssignmentEntity> filtered = new ArrayList<>();
        for (DeliveryAssignmentEntity d : latestAll) {
            String eff = DeliveryStateMachine.normalizeStatus(d.getEffectiveStatus());
            if (DeliveryStateMachine.isTerminal(eff)) continue;

            if (FILTER_ASSIGNED.equals(currentFilter)) {
                if (DeliveryStateMachine.STATUS_ASSIGNED.equals(eff)) filtered.add(d);
            } else if (FILTER_ACCEPTED.equals(currentFilter)) {
                if (DeliveryStateMachine.STATUS_ACCEPTED.equals(eff)
                        || DeliveryStateMachine.STATUS_ARRIVED_RESTAURANT.equals(eff)) {
                    filtered.add(d);
                }
            } else if (FILTER_ON_WAY.equals(currentFilter)) {
                if (DeliveryStateMachine.STATUS_PICKED_UP.equals(eff)
                        || DeliveryStateMachine.STATUS_ARRIVED_CUSTOMER.equals(eff)) {
                    filtered.add(d);
                }
            } else {
                filtered.add(d);
            }
        }
        adapter.submitList(filtered);
        tvEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
    }
}
