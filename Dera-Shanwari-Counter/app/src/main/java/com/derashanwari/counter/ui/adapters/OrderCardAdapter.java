package com.derashanwari.counter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.utils.FormatUtils;
import com.google.android.material.button.MaterialButton;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class OrderCardAdapter extends RecyclerView.Adapter<OrderCardAdapter.VH> {

    public interface OnOrderInteractionListener {
        void onOrderClicked(CounterOrderEntity order);
        void onQuickAdvanceClicked(CounterOrderEntity order, String nextStatus);
    }

    private final List<CounterOrderEntity> orders = new ArrayList<>();
    private final OnOrderInteractionListener listener;

    public OrderCardAdapter(OnOrderInteractionListener listener) {
        this.listener = listener;
    }

    public void submitList(List<CounterOrderEntity> list) {
        orders.clear();
        if (list != null) orders.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_order_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH holder, int position) {
        CounterOrderEntity o = orders.get(position);
        String header = (o.tableLabel != null && !o.tableLabel.isEmpty())
                ? (o.tableLabel + " • " + o.orderNumber)
                : o.orderNumber;
        holder.tvNumber.setText(header);
        holder.tvStatus.setText(FormatUtils.humanizeStatus(holder.tvStatus.getContext(), o.status));

        String meta = (o.orderType != null ? o.orderType.toUpperCase(Locale.US) : "ORDER")
                + " • " + (o.customerName != null && !o.customerName.isEmpty() ? o.customerName : "Walk-in")
                + " • " + FormatUtils.formatShortTime(o.createdAtMs);
        if (o.riderName != null && !o.riderName.isEmpty()) {
            meta += " • Rider: " + o.riderName;
        }
        holder.tvMeta.setText(meta);
        holder.tvItemsPreview.setText(buildItemsSummary(o.itemsJson));
        holder.tvTotal.setText(FormatUtils.formatPkr(o.totalPkr));
        holder.tvSync.setText(FormatUtils.humanizeSyncState(holder.tvSync.getContext(), o.syncState));

        String nextStatus = resolveQuickNextStatus(o.status);
        if (nextStatus != null) {
            holder.btnQuickAction.setVisibility(View.VISIBLE);
            holder.btnQuickAction.setText(holder.btnQuickAction.getContext().getString(R.string.java_mark, FormatUtils.humanizeStatus(holder.btnQuickAction.getContext(), nextStatus)));
            holder.btnQuickAction.setOnClickListener(v -> {
                if (listener != null) listener.onQuickAdvanceClicked(o, nextStatus);
            });
        } else {
            holder.btnQuickAction.setVisibility(View.GONE);
        }

        holder.itemView.setOnClickListener(v -> {
            if (listener != null) listener.onOrderClicked(o);
        });
    }

    private String resolveQuickNextStatus(String status) {
        if ("pending".equalsIgnoreCase(status)) return "accepted";
        if ("accepted".equalsIgnoreCase(status)) return "preparing";
        if ("preparing".equalsIgnoreCase(status)) return "ready";
        if ("ready".equalsIgnoreCase(status)) return "completed";
        if ("delivered".equalsIgnoreCase(status)) return "completed";
        return null;
    }

    private String buildItemsSummary(String itemsJson) {
        try {
            JSONArray arr = new JSONArray(itemsJson == null || itemsJson.isEmpty() ? "[]" : itemsJson);
            if (arr.length() == 0) return "No items";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                if (sb.length() > 0) sb.append(", ");
                sb.append(item.optInt("quantity", 1)).append("x ").append(item.optString("name", "Item"));
            }
            return sb.toString();
        } catch (Exception e) {
            return "Order items";
        }
    }

    @Override
    public int getItemCount() {
        return orders.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvNumber;
        final TextView tvStatus;
        final TextView tvMeta;
        final TextView tvItemsPreview;
        final TextView tvTotal;
        final TextView tvSync;
        final MaterialButton btnQuickAction;

        VH(@NonNull View itemView) {
            super(itemView);
            tvNumber = itemView.findViewById(R.id.tvOrderCardNumber);
            tvStatus = itemView.findViewById(R.id.tvOrderCardStatus);
            tvMeta = itemView.findViewById(R.id.tvOrderCardMeta);
            tvItemsPreview = itemView.findViewById(R.id.tvOrderCardItemsPreview);
            tvTotal = itemView.findViewById(R.id.tvOrderCardTotal);
            tvSync = itemView.findViewById(R.id.tvOrderCardSync);
            btnQuickAction = itemView.findViewById(R.id.btnOrderCardQuickAction);
        }
    }
}
