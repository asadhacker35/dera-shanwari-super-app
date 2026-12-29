package com.shanwari.rider.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.rider.R;
import com.shanwari.rider.data.local.RiderNotificationEntity;
import com.shanwari.rider.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class NotificationAdapter extends RecyclerView.Adapter<NotificationAdapter.VH> {
    public interface Listener {
        void onClick(RiderNotificationEntity notif);
    }

    private final List<RiderNotificationEntity> items = new ArrayList<>();
    private final Listener listener;

    public NotificationAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submitList(List<RiderNotificationEntity> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_notification, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        RiderNotificationEntity n = items.get(position);
        h.tvTitle.setText(FormatUtils.safeText(n.title, h.tvTitle.getContext().getString(R.string.java_delivery_alert)));
        h.tvBody.setText(FormatUtils.safeText(n.body, ""));
        h.tvTime.setText(FormatUtils.formatTimestampMs(n.createdAtMs));
        h.viewDot.setVisibility(n.read ? View.GONE : View.VISIBLE);
        h.itemView.setOnClickListener(v -> {
            if (listener != null) listener.onClick(n);
        });
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final View viewDot;
        final TextView tvTitle;
        final TextView tvTime;
        final TextView tvBody;

        VH(@NonNull View itemView) {
            super(itemView);
            viewDot = itemView.findViewById(R.id.viewUnreadDot);
            tvTitle = itemView.findViewById(R.id.tvNotifTitle);
            tvTime = itemView.findViewById(R.id.tvNotifTime);
            tvBody = itemView.findViewById(R.id.tvNotifBody);
        }
    }
}
