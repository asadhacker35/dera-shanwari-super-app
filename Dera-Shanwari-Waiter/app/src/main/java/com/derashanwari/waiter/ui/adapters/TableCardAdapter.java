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

        h.tvLabel.setText(WaiterTableResolver.formatTableLabel(t.tableNumber, t.label));
        h.tvFloorSeats.setText((t.floorName == null ? "Main Hall" : t.floorName) + " • " + Math.max(1, t.seats) + " seats");

        if (WaiterTableResolver.TABLE_FREE.equals(visual)) {
            h.tvBadge.setText("FREE");
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_free));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_free_bg));
            h.tvServing.setText("Tap to open order");
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_free));
            h.tvSummary.setVisibility(View.GONE);
        } else if (WaiterTableResolver.SERVING_READY_TO_SERVE.equals(serving)) {
            h.tvBadge.setText("READY");
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_ready));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_ready_bg));
            h.tvServing.setText("Ready — Serve Now");
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_ready));
            bindOrderSummary(h, t, order);
        } else if (WaiterTableResolver.SERVING_SERVED.equals(serving)) {
            h.tvBadge.setText("SERVED");
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_served));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_served_bg));
            h.tvServing.setText("Served • Awaiting Counter Bill");
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_served));
            bindOrderSummary(h, t, order);
        } else {
            h.tvBadge.setText("OCCUPIED");
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_occupied_bg));
            h.tvServing.setText(order != null ? FormatUtils.humanizeOrderStatus(order.status) : "Occupied");
            h.tvServing.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            bindOrderSummary(h, t, order);
        }

        if (t.hasConflict) {
            h.tvSyncOrConflict.setVisibility(View.VISIBLE);
            h.tvSyncOrConflict.setText("CONFLICT — Counter Review Needed");
            h.tvSyncOrConflict.setTextColor(ContextCompat.getColor(ctx, R.color.status_danger));
        } else if (t.hasLocalPendingChange || (order != null && !"SYNCED".equalsIgnoreCase(order.syncState))) {
            h.tvSyncOrConflict.setVisibility(View.VISIBLE);
            h.tvSyncOrConflict.setText("Pending Offline Sync");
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
            h.tvSummary.setText(order.orderNumber + " • " + order.guestCount + " guests • " + FormatUtils.formatPkr(order.totalPkr));
        } else {
            h.tvSummary.setText(Math.max(1, t.guestCount) + " guests • " + (t.serverName == null ? "Waiter" : t.serverName));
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
