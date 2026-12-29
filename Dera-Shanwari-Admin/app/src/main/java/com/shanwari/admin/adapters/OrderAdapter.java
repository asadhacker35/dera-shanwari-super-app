package com.shanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.admin.R;
import com.shanwari.admin.models.Order;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class OrderAdapter extends RecyclerView.Adapter<OrderAdapter.VH> {
    public interface OnOrderClick { void onClick(Order order); }
    private final List<Order> items = new ArrayList<>();
    private final OnOrderClick listener;

    public OrderAdapter(OnOrderClick listener) {
        this.listener = listener;
    }

    public void submitList(List<Order> next) {
        items.clear();
        if (next != null) items.addAll(next);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_order, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        Order o = items.get(position);
        h.txtNumber.setText("#" + FormatUtils.safeText(o.orderNumber, o.id));
        h.txtCustomer.setText(h.txtCustomer.getContext().getString(R.string.java_text, FormatUtils.safeText(o.customerName, h.txtCustomer.getContext().getString(R.string.java_walk_in_guest)), (o.tableLabel != null && !o.tableLabel.isEmpty() ? " · " + o.tableLabel : "")));
        h.txtMeta.setText(FormatUtils.humanStatus(h.txtMeta.getContext(), o.orderType) + " · " + o.paymentMethod
                + " · " + FormatUtils.formatIsoShort(o.createdAt));
        h.txtTotal.setText(FormatUtils.formatPkr(o.totalPkr));
        h.txtStatus.setText(FormatUtils.humanStatus(h.txtStatus.getContext(), o.status));
        int bgColor = R.color.status_neutral_bg;
        int txtColor = R.color.status_neutral;
        String s = o.status == null ? "" : o.status.toLowerCase();
        if (s.equals("pending") || s.equals("new")) {
            bgColor = R.color.status_warning_bg;
            txtColor = R.color.status_warning;
        } else if (s.equals("preparing") || s.equals("accepted") || s.equals("dispatched")) {
            bgColor = R.color.status_info_bg;
            txtColor = R.color.status_info;
        } else if (s.equals("completed") || s.equals("delivered") || s.equals("ready")) {
            bgColor = R.color.status_success_bg;
            txtColor = R.color.status_success;
        } else if (s.equals("cancelled")) {
            bgColor = R.color.status_danger_bg;
            txtColor = R.color.status_danger;
        }
        h.txtStatus.setBackgroundColor(ContextCompat.getColor(h.itemView.getContext(), bgColor));
        h.txtStatus.setTextColor(ContextCompat.getColor(h.itemView.getContext(), txtColor));
        h.itemView.setOnClickListener(v -> listener.onClick(o));
    }

    @Override
    public int getItemCount() { return items.size(); }

    static class VH extends RecyclerView.ViewHolder {
        final TextView txtNumber, txtStatus, txtCustomer, txtMeta, txtTotal;
        VH(@NonNull View v) {
            super(v);
            txtNumber = v.findViewById(R.id.txtOrderNumber);
            txtStatus = v.findViewById(R.id.txtOrderStatus);
            txtCustomer = v.findViewById(R.id.txtOrderCustomer);
            txtMeta = v.findViewById(R.id.txtOrderMeta);
            txtTotal = v.findViewById(R.id.txtOrderTotal);
        }
    }
}
