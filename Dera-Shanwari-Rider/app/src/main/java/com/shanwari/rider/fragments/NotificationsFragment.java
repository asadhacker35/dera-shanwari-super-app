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

import com.shanwari.rider.R;
import com.shanwari.rider.activities.DeliveryDetailActivity;
import com.shanwari.rider.adapters.NotificationAdapter;
import com.shanwari.rider.data.RiderRepository;

/**
 * Local Delivery Alerts Inbox backed by Room.
 */
public class NotificationsFragment extends Fragment {
    private TextView tvEmpty;
    private NotificationAdapter adapter;
    private String observedRiderId = "";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_notifications, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        tvEmpty = view.findViewById(R.id.tvNotifEmpty);
        RecyclerView rv = view.findViewById(R.id.rvNotifications);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));

        RiderRepository repo = RiderRepository.getInstance(requireContext());
        adapter = new NotificationAdapter(notif -> {
            repo.markNotificationReadAsync(notif.id);
            if (notif.assignmentId != null && !notif.assignmentId.isEmpty()) {
                Intent i = new Intent(requireContext(), DeliveryDetailActivity.class);
                i.putExtra(DeliveryDetailActivity.EXTRA_ASSIGNMENT_ID, notif.assignmentId);
                startActivity(i);
            }
        });
        rv.setAdapter(adapter);

        view.findViewById(R.id.btnMarkAllRead).setOnClickListener(v -> {
            if (!observedRiderId.isEmpty()) {
                repo.markAllNotificationsReadAsync(observedRiderId);
            }
        });

        repo.observeProfile().observe(getViewLifecycleOwner(), profile -> {
            if (profile == null || profile.riderId.equals(observedRiderId)) return;
            observedRiderId = profile.riderId;
            repo.observeNotifications(profile.riderId).observe(getViewLifecycleOwner(), list -> {
                adapter.submitList(list);
                tvEmpty.setVisibility(list == null || list.isEmpty() ? View.VISIBLE : View.GONE);
            });
        });
    }
}
