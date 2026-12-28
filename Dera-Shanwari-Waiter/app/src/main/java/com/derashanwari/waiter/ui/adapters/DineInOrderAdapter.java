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
import com.derashanwari.waiter.utils.FormatUtils;
import com.google.android.material.button.MaterialButton;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class DineInOrderAdapter extends RecyclerView.Adapter<DineInOrderAdapter.VH> {

    public interface OnOrderActionListener {
        void onOpenTable(DineInOrderEntity order);
        void onMarkServed(DineInOrderEntity order);
        void onPrintKot(DineInOrderEntity order);
    }

    private final OnOrderActionListener listener;
    private final List<DineInOrderEntity> orders = new ArrayList<>();

    public DineInOrderAdapter(OnOrderActionListener listener) {
        this.listener = listener;
    }

    public void submitList(List<DineInOrderEntity> list) {
        orders.clear();
        if (list != null) {
            for (DineInOrderEntity o : list) {
                if (!"completed".equalsIgnoreCase(o.status) && !"cancelled".equalsIgnoreCase(o.status)) {
                    orders.add(o);
                }
            }
        }
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_dinein_order_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        Context ctx = h.itemView.getContext();
        DineInOrderEntity o = orders.get(position);

        h.tvHeader.setText((o.tableLabel == null ? "Table" : o.tableLabel) + " • " + o.orderNumber);
        String statusText = o.isServed ? "SERVED" : FormatUtils.humanizeOrderStatus(o.status).toUpperCase();
        h.tvBadge.setText(statusText);

        if (o.isServed) {
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_served));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_served_bg));
            h.btnMarkServed.setEnabled(false);
            h.btnMarkServed.setText("Served");
        } else if ("ready".equalsIgnoreCase(o.status)) {
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_ready));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_ready_bg));
            h.btnMarkServed.setEnabled(true);
            h.btnMarkServed.setText("Mark Served");
        } else {
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_occupied_bg));
            h.btnMarkServed.setEnabled(true);
            h.btnMarkServed.setText("Mark Served");
        }

        h.tvMeta.setText(o.guestCount + " guests • " + (o.serverName == null ? "Waiter" : o.serverName)
                + " • " + FormatUtils.formatPkr(o.totalPkr)
                + " • " + FormatUtils.humanizeSyncState(o.syncState));

        h.tvItems.setText(summarizeItems(o.itemsJson));

        h.btnOpen.setOnClickListener(v -> {
            if (listener != null) listener.onOpenTable(o);
        });
        h.btnMarkServed.setOnClickListener(v -> {
            if (listener != null) listener.onMarkServed(o);
        });
        h.btnPrint.setOnClickListener(v -> {
            if (listener != null) listener.onPrintKot(o);
        });
    }

    private static String summarizeItems(String itemsJson) {
        StringBuilder sb = new StringBuilder();
        try {
            JSONArray arr = new JSONArray(itemsJson == null ? "[]" : itemsJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) continue;
                if (sb.length() > 0) sb.append(", ");
                sb.append(Math.max(1, it.optInt("quantity", 1))).append("x ").append(it.optString("name", "Dish"));
            }
        } catch (Exception ignored) {
        }
        return sb.length() == 0 ? "No items" : sb.toString();
    }

    @Override
    public int getItemCount() {
        return orders.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvHeader, tvBadge, tvMeta, tvItems;
        final MaterialButton btnOpen, btnMarkServed, btnPrint;

        VH(@NonNull View v) {
            super(v);
            tvHeader = v.findViewById(R.id.tvOrderTableHeader);
            tvBadge = v.findViewById(R.id.tvOrderStatusBadge);
            tvMeta = v.findViewById(R.id.tvOrderMeta);
            tvItems = v.findViewById(R.id.tvOrderItemsSummary);
            btnOpen = v.findViewById(R.id.btnCardOpenTable);
            btnMarkServed = v.findViewById(R.id.btnCardMarkServed);
            btnPrint = v.findViewById(R.id.btnCardPrintKot);
        }
    }
}
