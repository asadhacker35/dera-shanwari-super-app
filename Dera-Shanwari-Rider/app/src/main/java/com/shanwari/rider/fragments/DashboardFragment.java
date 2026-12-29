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

import com.google.android.material.button.MaterialButton;
import com.shanwari.rider.R;
import com.shanwari.rider.activities.DeliveryDetailActivity;
import com.shanwari.rider.activities.MainActivity;
import com.shanwari.rider.adapters.DeliveryAdapter;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.DeliveryAssignmentEntity;
import com.shanwari.rider.location.RiderLocationService;
import com.shanwari.rider.sync.SyncScheduler;
import com.shanwari.rider.utils.DeliveryStateMachine;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.LocationNavigationUtils;

import java.util.ArrayList;
import java.util.List;

/**
 * Rider Dashboard screen showing live availability, GPS controls, 4 delivery-only KPI counters
 * (New Assigned, Active/On Way, Delivered, Pending Sync — ZERO financial metrics),
 * and quick-action list of current deliveries.
 */
public class DashboardFragment extends Fragment {
    private SwipeRefreshLayout swipe;
    private TextView tvGreeting;
    private TextView tvStatusSubtitle;
    private TextView tvGpsBadge;
    private TextView tvCoordinates;
    private MaterialButton btnToggleLiveGps;
    private TextView tvKpiAssigned;
    private TextView tvKpiActive;
    private TextView tvKpiDelivered;
    private TextView tvKpiPendingSync;
    private TextView tvDashEmpty;
    private DeliveryAdapter adapter;
    private String observedRiderId = "";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_dashboard, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        swipe = view.findViewById(R.id.swipeDashboard);
        tvGreeting = view.findViewById(R.id.tvDashGreeting);
        tvStatusSubtitle = view.findViewById(R.id.tvDashStatusSubtitle);
        tvGpsBadge = view.findViewById(R.id.tvDashGpsBadge);
        tvCoordinates = view.findViewById(R.id.tvDashCoordinates);
        btnToggleLiveGps = view.findViewById(R.id.btnToggleLiveGps);
        tvKpiAssigned = view.findViewById(R.id.tvKpiAssigned);
        tvKpiActive = view.findViewById(R.id.tvKpiActive);
        tvKpiDelivered = view.findViewById(R.id.tvKpiDelivered);
        tvKpiPendingSync = view.findViewById(R.id.tvKpiPendingSync);
        tvDashEmpty = view.findViewById(R.id.tvDashEmpty);

        RecyclerView rv = view.findViewById(R.id.rvDashActive);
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

        view.findViewById(R.id.btnViewAllDeliveries).setOnClickListener(v -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).openTab(MainActivity.TAB_DELIVERIES, DeliveriesFragment.FILTER_ALL_ACTIVE);
            }
        });

        btnToggleLiveGps.setOnClickListener(v -> {
            if (RiderLocationService.isCurrentlyTracking()) {
                RiderLocationService.stop(requireContext());
                Toast.makeText(requireContext(), R.string.java_live_gps_sharing_stopped, Toast.LENGTH_SHORT).show();
            } else if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).ensureLocationPermissionAndStartGps();
            }
        });

        view.findViewById(R.id.btnPinOnce).setOnClickListener(v -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).ensureLocationPermissionForSinglePin(() ->
                        RiderLocationService.requestSinglePin(requireContext(), (ok, lat, lng, acc, err) -> {
                            if (!isAdded()) return;
                            if (ok) {
                                Toast.makeText(requireContext(), R.string.java_gps_location_pinned, Toast.LENGTH_SHORT).show();
                            } else {
                                Toast.makeText(requireContext(), err, Toast.LENGTH_SHORT).show();
                            }
                        }));
            }
        });

        swipe.setOnRefreshListener(() -> {
            SyncScheduler.enqueueImmediateSync(requireContext());
            RiderRepository.getInstance(requireContext()).refreshFromServerAsync((ok, msg) -> {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(requireContext(), msg, Toast.LENGTH_SHORT).show();
            });
        });

        observeData();
    }

    private void observeData() {
        RiderRepository repo = RiderRepository.getInstance(requireContext());

        RiderLocationService.observeTrackingActive().observe(getViewLifecycleOwner(), active -> {
            boolean live = Boolean.TRUE.equals(active);
            tvGpsBadge.setText((live ? R.string.java_gps_live : R.string.ui_gps_off));
            btnToggleLiveGps.setText((live ? R.string.java_stop_live_gps : R.string.ui_start_live_gps));
        });

        RiderLocationService.observeLastLocation().observe(getViewLifecycleOwner(), loc -> {
            if (loc != null && LocationNavigationUtils.isValidLatLng(loc.getLatitude(), loc.getLongitude())) {
                tvCoordinates.setText(tvCoordinates.getContext().getString(R.string.java_live_gps, LocationNavigationUtils.formatCoordinates(loc.getLatitude(), loc.getLongitude())));
            }
        });

        repo.observeProfile().observe(getViewLifecycleOwner(), profile -> {
            if (profile == null) return;
            tvGreeting.setText(tvGreeting.getContext().getString(R.string.java_assalam_o_alaikum, FormatUtils.safeText(profile.name, tvGreeting.getContext().getString(R.string.java_rider))));
            tvStatusSubtitle.setText(tvStatusSubtitle.getContext().getString(R.string.java_text_2, tvStatusSubtitle.getContext().getString((profile.isOnline ? R.string.java_online_for_deliveries : R.string.status_offline)), FormatUtils.safeText(profile.vehicleType, tvStatusSubtitle.getContext().getString(R.string.ui_bike)), (profile.plateNumber.isEmpty() ? "" : " (" + profile.plateNumber + ")")));
            if (LocationNavigationUtils.isValidLatLng(profile.lastLat, profile.lastLng)) {
                tvCoordinates.setText(tvCoordinates.getContext().getString(R.string.java_last_gps, LocationNavigationUtils.formatCoordinates(profile.lastLat, profile.lastLng)));
            }

            if (!profile.riderId.equals(observedRiderId)) {
                observedRiderId = profile.riderId;
                repo.observeAssignments(profile.riderId).observe(getViewLifecycleOwner(), this::bindAssignments);
                repo.observePendingCount(profile.riderId).observe(getViewLifecycleOwner(), count ->
                        tvKpiPendingSync.setText(String.valueOf(count != null ? count : 0)));
            }
        });
    }

    private void bindAssignments(List<DeliveryAssignmentEntity> all) {
        int assigned = 0;
        int active = 0;
        int delivered = 0;
        List<DeliveryAssignmentEntity> activeList = new ArrayList<>();

        if (all != null) {
            for (DeliveryAssignmentEntity d : all) {
                String eff = DeliveryStateMachine.normalizeStatus(d.getEffectiveStatus());
                if (DeliveryStateMachine.STATUS_ASSIGNED.equals(eff)) {
                    assigned++;
                    activeList.add(d);
                } else if (DeliveryStateMachine.STATUS_ACCEPTED.equals(eff)
                        || DeliveryStateMachine.STATUS_ARRIVED_RESTAURANT.equals(eff)
                        || DeliveryStateMachine.STATUS_PICKED_UP.equals(eff)
                        || DeliveryStateMachine.STATUS_ARRIVED_CUSTOMER.equals(eff)) {
                    active++;
                    activeList.add(d);
                } else if (DeliveryStateMachine.STATUS_DELIVERED.equals(eff)) {
                    delivered++;
                }
            }
        }

        tvKpiAssigned.setText(String.valueOf(assigned));
        tvKpiActive.setText(String.valueOf(active));
        tvKpiDelivered.setText(String.valueOf(delivered));

        adapter.submitList(activeList);
        tvDashEmpty.setVisibility(activeList.isEmpty() ? View.VISIBLE : View.GONE);
    }
}
