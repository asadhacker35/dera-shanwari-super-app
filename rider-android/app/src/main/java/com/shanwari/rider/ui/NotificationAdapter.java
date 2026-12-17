package com.shanwari.rider.ui;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.rider.R;
import com.shanwari.rider.data.TimeUtils;
import com.shanwari.rider.model.AppNotification;

import java.util.ArrayList;
import java.util.List;

public class NotificationAdapter extends RecyclerView.Adapter<NotificationAdapter.Holder> {
    public interface OnNotificationClickListener {
        void onClick(@NonNull AppNotification item);
    }

    private final List<AppNotification> items = new ArrayList<>();
    private final OnNotificationClickListener listener;

    public NotificationAdapter(@NonNull OnNotificationClickListener listener) {
        this.listener = listener;
    }

    public void submitList(@NonNull List<AppNotification> next) {
        items.clear();
        items.addAll(next);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext())
                .inflate(R.layout.item_notification_card, parent, false);
        return new Holder(v);
    }

    @Override
    public void onBindViewHolder(@NonNull Holder h, int position) {
        AppNotification n = items.get(position);
        h.txtTitle.setText((n.read ? "" : "● ") + n.title);
        h.txtMessage.setText(n.message.isEmpty() ? n.type : n.message);
        h.txtTime.setText(TimeUtils.formatKarachiShort(n.createdAt));
        h.itemView.setOnClickListener(v -> listener.onClick(n));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class Holder extends RecyclerView.ViewHolder {
        final TextView txtTitle, txtMessage, txtTime;

        Holder(@NonNull View v) {
            super(v);
            txtTitle = v.findViewById(R.id.txtNotifTitle);
            txtMessage = v.findViewById(R.id.txtNotifMessage);
            txtTime = v.findViewById(R.id.txtNotifTime);
        }
    }
}
