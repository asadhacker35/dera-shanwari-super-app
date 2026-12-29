package com.shanwari.admin.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.activities.OrderDetailActivity;
import com.shanwari.admin.adapters.GenericRowAdapter;
import com.shanwari.admin.models.NotificationItem;
import com.shanwari.admin.repositories.NotificationRepository;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Notification history and live FCM push status view.
 */
public class NotificationsFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final NotificationRepository notifRepo = new NotificationRepository();
    private GenericRowAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;
    private TextView txtBanner;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_list_screen, container, false);
        swipe = v.findViewById(R.id.swipeList);
        txtEmpty = v.findViewById(R.id.txtEmptyState);
        txtBanner = v.findViewById(R.id.txtListBanner);
        txtBanner.setVisibility(View.VISIBLE);
        txtBanner.setText(R.string.java_checking_push_notification_service_status);

        RecyclerView rv = v.findViewById(R.id.recyclerList);
        adapter = new GenericRowAdapter(row -> {
            if (row.payload instanceof NotificationItem) {
                onNotificationClicked((NotificationItem) row.payload);
            }
        });
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setAdapter(adapter);

        swipe.setOnRefreshListener(this::loadAll);
        loadAll();
        return v;
    }

    @Override
    public void onRefreshRequested() {
        loadAll();
    }

    private void loadAll() {
        loadPushStatus();
        loadNotifications();
    }

    private void loadPushStatus() {
        if (!isAdded()) return;
        notifRepo.checkPushStatus(requireContext(), new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                if (!isAdded()) return;
                txtBanner.setVisibility(View.VISIBLE);
                txtBanner.setBackgroundColor(ContextCompat.getColor(requireContext(), R.color.status_success_bg));
                txtBanner.setTextColor(ContextCompat.getColor(requireContext(), R.color.status_success));
                txtBanner.setText(txtBanner.getContext().getString(R.string.java_push_notifications_connected_http, code));
            }

            @Override
            public void onError(int code, String errorMessage) {
                if (!isAdded()) return;
                txtBanner.setVisibility(View.VISIBLE);
                txtBanner.setBackgroundColor(ContextCompat.getColor(requireContext(), R.color.status_warning_bg));
                txtBanner.setTextColor(ContextCompat.getColor(requireContext(), R.color.status_warning));
                txtBanner.setText(txtBanner.getContext().getString(R.string.java_push_status_unavailable_showing_cached_history, (code > 0 ? txtBanner.getContext().getString(R.string.java_http, code) : txtBanner.getContext().getString(R.string.java_offline_2))));
            }
        });
    }

    private void loadNotifications() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        notifRepo.fetchNotifications(new NotificationRepository.NotificationsCallback() {
            @Override
            public void onSuccess(List<NotificationItem> items) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                List<NotificationItem> sorted = new ArrayList<>(items == null ? Collections.emptyList() : items);
                Collections.sort(sorted, (a, b) -> b.createdAt.compareTo(a.createdAt));

                List<GenericRowAdapter.Row> rows = new ArrayList<>();
                for (NotificationItem n : sorted) {
                    String typeLabel = FormatUtils.safeText(n.type, "alert").toUpperCase(Locale.US);
                    boolean isUrgent = "sos".equalsIgnoreCase(n.type) || "cancel".equalsIgnoreCase(n.type) || "cancelled".equalsIgnoreCase(n.type);
                    int bgRes = isUrgent ? R.color.status_danger_bg : (n.read ? R.color.status_neutral_bg : R.color.status_info_bg);
                    int textRes = isUrgent ? R.color.status_danger : (n.read ? R.color.status_neutral : R.color.status_info);

                    StringBuilder sub = new StringBuilder();
                    if (!n.body.isEmpty()) sub.append(n.body);
                    if (!n.createdAt.isEmpty()) {
                        if (sub.length() > 0) sub.append("\n");
                        sub.append(FormatUtils.formatIsoShort(n.createdAt));
                    }
                    if (!n.orderId.isEmpty()) {
                        sub.append(" · Order ").append(n.orderId);
                    }

                    rows.add(new GenericRowAdapter.Row(
                            FormatUtils.safeText(n.title, "Notification"),
                            sub.toString(),
                            n.read ? typeLabel : ("NEW " + typeLabel),
                            bgRes,
                            textRes,
                            n
                    ));
                }

                adapter.submitList(rows);
                if (rows.isEmpty()) {
                    txtEmpty.setVisibility(View.VISIBLE);
                    txtEmpty.setText(R.string.java_no_notifications_yet);
                } else {
                    txtEmpty.setVisibility(View.GONE);
                }
            }

            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                txtEmpty.setVisibility(View.VISIBLE);
                txtEmpty.setText(FormatUtils.safeText(message, txtEmpty.getContext().getString(R.string.java_unable_to_load_notifications)));
                Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void onNotificationClicked(NotificationItem item) {
        if (!isAdded()) return;
        if (item.orderId != null && !item.orderId.trim().isEmpty()) {
            Intent intent = new Intent(requireContext(), OrderDetailActivity.class);
            intent.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, item.orderId.trim());
            startActivity(intent);
            return;
        }
        new AlertDialog.Builder(requireContext())
                .setTitle(FormatUtils.safeText(item.title, getString(R.string.dlg_notification)))
                .setMessage(FormatUtils.safeText(item.body, getString(R.string.dlg_no_additional_details)))
                .setPositiveButton(R.string.dlg_ok, null)
                .show();
    }
}
