package com.derashanwari.waiter.ui.adapters;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.data.local.DineInOrderEntity;
import com.derashanwari.waiter.data.local.DiningTableEntity;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterTableResolver;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class TableCardAdapter extends RecyclerView.Adapter<TableCardAdapter.VH> {

    public interface OnTableClickListener {
        void onTableClicked(DiningTableEntity table);
    }

    private final OnTableClickListener listener;
    private final List<DiningTableEntity> tables = new ArrayList<>();
    private final Map<String, DineInOrderEntity> ordersById = new HashMap<>();
    private final Map<String, DineInOrderEntity> ordersByTableId = new HashMap<>();

    public TableCardAdapter(OnTableClickListener listener) {
        this.listener = listener;
    }

    public void submitData(List<DiningTableEntity> newTables, List<DineInOrderEntity> orders) {
        tables.clear();
        if (newTables != null) tables.addAll(newTables);
        ordersById.clear();
        ordersByTableId.clear();
        if (orders != null) {
            for (DineInOrderEntity o : orders) {
                ordersById.put(o.id, o);
                if (o.serverOrderId != null) ordersById.put(o.serverOrderId, o);
                if (o.tableId != null && !"completed".equalsIgnoreCase(o.status) && !"cancelled".equalsIgnoreCase(o.status)) {
                    ordersByTableId.put(o.tableId, o);
                }
            }
        }
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_table_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        Context ctx = h.itemView.getContext();
        DiningTableEntity t = tables.get(position);
        DineInOrderEntity order = (t.activeOrderId != null && !t.activeOrderId.isEmpty())
                ? ordersById.get(t.activeOrderId) : null;
        if (order == null) order = ordersByTableId.get(t.id);

        String visual = WaiterTableResolver.resolveVisualStatus(t.status, order != null ? order.id : t.activeOrderId, order != null ? order.status : null);
        String serving = WaiterTableResolver.resolveServingStatus(visual, order != null ? order.status : null, order != null && order.isServed);

        h.tvLabel.setText(WaiterTableResolver.formatTableLabel(h.tvLabel.getContext(), t.tableNumber, t.label));
        h.tvFloorSeats.setText(h.tvFloorSeats.getContext().getString(R.string.java_seats, (t.floorName == null ? h.tvFloorSeats.getContext().getString(R.string.java_main_hall) : t.floorName), Math.max(1, t.seats)));

        if (WaiterTableResolver.TABLE_FREE.equals(visual)) {
            h.tvBadge.setText(R.string.ui_free);
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_free));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_free_bg));
            h.tvServing.setText(R.string.java_tap_to_open_order);
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_free));
            h.tvSummary.setVisibility(View.GONE);
        } else if (WaiterTableResolver.SERVING_READY_TO_SERVE.equals(serving)) {
            h.tvBadge.setText(R.string.java_ready);
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_ready));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_ready_bg));
            h.tvServing.setText(R.string.java_ready_serve_now);
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_ready));
            bindOrderSummary(h, t, order);
        } else if (WaiterTableResolver.SERVING_SERVED.equals(serving)) {
            h.tvBadge.setText(R.string.java_served_2);
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_served));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_served_bg));
            h.tvServing.setText(R.string.java_served_awaiting_counter_bill);
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_served));
            bindOrderSummary(h, t, order);
        } else {
            h.tvBadge.setText(R.string.java_occupied_2);
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_occupied_bg));
            h.tvServing.setText((order != null ? FormatUtils.humanizeOrderStatus(h.tvServing.getContext(), order.status) : h.tvServing.getContext().getString(R.string.java_occupied)));
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            bindOrderSummary(h, t, order);
        }

        if (t.hasConflict) {
            h.tvSyncOrConflict.setVisibility(View.VISIBLE);
            h.tvSyncOrConflict.setText(R.string.java_conflict_counter_review_needed);
            h.tvSyncOrConflict.setTextColor(ContextCompat.getColor(ctx, R.color.status_danger));
        } else if (t.hasLocalPendingChange || (order != null && !"SYNCED".equalsIgnoreCase(order.syncState))) {
            h.tvSyncOrConflict.setVisibility(View.VISIBLE);
            h.tvSyncOrConflict.setText(R.string.java_pending_offline_sync);
            h.tvSyncOrConflict.setTextColor(ContextCompat.getColor(ctx, R.color.brand_gold));
        } else {
            h.tvSyncOrConflict.setVisibility(View.GONE);
        }

        h.itemView.setOnClickListener(v -> {
            if (listener != null) listener.onTableClicked(t);
        });
    }

    private void bindOrderSummary(VH h, DiningTableEntity t, DineInOrderEntity order) {
        h.tvSummary.setVisibility(View.VISIBLE);
        if (order != null) {
            h.tvSummary.setText(h.tvSummary.getContext().getString(R.string.java_guests_3, order.orderNumber, order.guestCount));
        } else {
            h.tvSummary.setText(h.tvSummary.getContext().getString(R.string.java_guests_2, Math.max(1, t.guestCount), (t.serverName == null ? h.tvSummary.getContext().getString(R.string.java_waiter) : t.serverName)));
        }
    }

    @Override
    public int getItemCount() {
        return tables.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvLabel, tvBadge, tvFloorSeats, tvServing, tvSummary, tvSyncOrConflict;

        VH(@NonNull View v) {
            super(v);
            tvLabel = v.findViewById(R.id.tvTableLabel);
            tvBadge = v.findViewById(R.id.tvTableStatusBadge);
            tvFloorSeats = v.findViewById(R.id.tvTableFloorSeats);
            tvServing = v.findViewById(R.id.tvTableServingState);
            tvSummary = v.findViewById(R.id.tvTableOrderSummary);
            tvSyncOrConflict = v.findViewById(R.id.tvTableSyncOrConflict);
        }
    }
}
