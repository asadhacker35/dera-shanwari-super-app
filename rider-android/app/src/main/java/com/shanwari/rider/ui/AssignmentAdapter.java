package com.shanwari.rider.ui;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.rider.R;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.TimeUtils;
import com.shanwari.rider.model.RiderAssignment;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class AssignmentAdapter extends RecyclerView.Adapter<AssignmentAdapter.Holder> {
    public interface OnAssignmentClickListener {
        void onClick(@NonNull RiderAssignment assignment);
    }

    private final List<RiderAssignment> items = new ArrayList<>();
    private final OnAssignmentClickListener listener;
    private final boolean showDurations;

    public AssignmentAdapter(@NonNull OnAssignmentClickListener listener, boolean showDurations) {
        this.listener = listener;
        this.showDurations = showDurations;
    }

    public void submitList(@NonNull List<RiderAssignment> next) {
        items.clear();
        items.addAll(next);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext())
                .inflate(R.layout.item_assignment_card, parent, false);
        return new Holder(v);
    }

    @Override
    public void onBindViewHolder(@NonNull Holder h, int position) {
        RiderAssignment a = items.get(position);
        Context ctx = h.itemView.getContext();

        h.txtOrderNumber.setText(a.orderNumber.isEmpty() ? a.orderId : a.orderNumber);
        String status = a.status != null ? a.status : "assigned";
        h.txtStatusBadge.setText(status.replace("_", " ").toUpperCase(Locale.US));
        applyBadgeStyle(ctx, h.txtStatusBadge, status);

        String cust = a.customerName.isEmpty() ? a.customerPhone : a.customerName + " · " + a.customerPhone;
        h.txtCustomer.setText(cust.isEmpty() ? ctx.getString(R.string.unavailable) : cust);
        h.txtAddress.setText(a.deliveryAddress.isEmpty() ? ctx.getString(R.string.unavailable) : a.deliveryAddress);

        StringBuilder meta = new StringBuilder();
        meta.append("Rs. ").append(Math.round(a.totalPkr));
        meta.append(" · Assigned ").append(TimeUtils.formatKarachiShort(a.assignedAt));
        if (showDurations && !a.deliveredAt.isEmpty()) {
            meta.append(" · Duration: ").append(TimeUtils.formatDurationMinutes(a.assignedAt, a.deliveredAt));
        }
        if (!a.failureReason.isEmpty()) {
            meta.append(" · ").append(a.failureReason);
        }
        h.txtMeta.setText(meta.toString());

        h.itemView.setOnClickListener(v -> listener.onClick(a));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    private void applyBadgeStyle(Context ctx, TextView tv, String status) {
        int bg = R.color.status_new_bg;
        int fg = R.color.status_new_fg;
        if (FirebaseContract.STATUS_DELIVERED.equals(status)) {
            bg = R.color.status_delivered_bg;
            fg = R.color.status_delivered_fg;
        } else if (FirebaseContract.STATUS_FAILED.equals(status) || FirebaseContract.STATUS_DECLINED.equals(status)) {
            bg = R.color.status_failed_bg;
            fg = R.color.status_failed_fg;
        } else if (FirebaseContract.STATUS_CANCELLED.equals(status)) {
            bg = R.color.status_cancelled_bg;
            fg = R.color.status_cancelled_fg;
        } else if (FirebaseContract.STATUS_PICKED_UP.equals(status) || FirebaseContract.STATUS_ARRIVED_CUSTOMER.equals(status)) {
            bg = R.color.status_picked_bg;
            fg = R.color.status_picked_fg;
        } else if (!FirebaseContract.STATUS_ASSIGNED.equals(status)) {
            bg = R.color.status_active_bg;
            fg = R.color.status_active_fg;
        }
        if (tv.getBackground() != null) {
            tv.getBackground().mutate().setTint(ContextCompat.getColor(ctx, bg));
        }
        tv.setTextColor(ContextCompat.getColor(ctx, fg));
    }

    static class Holder extends RecyclerView.ViewHolder {
        final TextView txtOrderNumber;
        final TextView txtStatusBadge;
        final TextView txtCustomer;
        final TextView txtAddress;
        final TextView txtMeta;

        Holder(@NonNull View v) {
            super(v);
            txtOrderNumber = v.findViewById(R.id.txtItemOrderNumber);
            txtStatusBadge = v.findViewById(R.id.txtItemStatusBadge);
            txtCustomer = v.findViewById(R.id.txtItemCustomer);
            txtAddress = v.findViewById(R.id.txtItemAddress);
            txtMeta = v.findViewById(R.id.txtItemMeta);
        }
    }
}
