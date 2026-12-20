package com.derashanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.admin.R;
import com.derashanwari.admin.databinding.ItemOrderAdminBinding;
import com.derashanwari.admin.models.OrderModel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class AdminOrderAdapter extends RecyclerView.Adapter<AdminOrderAdapter.OrderVH> {

    public interface OnOrderClickListener {
        void onManageOrder(OrderModel order);
    }

    private final List<OrderModel> items = new ArrayList<>();
    private final OnOrderClickListener listener;

    public AdminOrderAdapter(OnOrderClickListener listener) {
        this.listener = listener;
    }

    public void submitList(List<OrderModel> newItems) {
        items.clear();
        if (newItems != null) items.addAll(newItems);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public OrderVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemOrderAdminBinding binding = ItemOrderAdminBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new OrderVH(binding);
    }

    @Override
    public void onBindViewHolder(@NonNull OrderVH holder, int position) {
        OrderModel o = items.get(position);
        holder.binding.tvOrderNumber.setText("#" + o.orderNumber + (o.bumpedIncomplete ? "  [BUMPED]" : ""));
        String statusText = o.status != null ? o.status.toUpperCase(Locale.US) : "PENDING";
        holder.binding.tvOrderStatus.setText(statusText);

        int pillBg = R.drawable.bg_pill_blue;
        int pillColor = R.color.admin_primary;
        if ("completed".equals(o.status)) {
            pillBg = R.drawable.bg_pill_green;
            pillColor = R.color.admin_success;
        } else if ("cancelled".equals(o.status) || o.bumpedIncomplete) {
            pillBg = R.drawable.bg_pill_red;
            pillColor = R.color.admin_danger;
        } else if ("pending".equals(o.status) || "preparing".equals(o.status)) {
            pillBg = R.drawable.bg_pill_amber;
            pillColor = R.color.admin_warning;
        }
        holder.binding.tvOrderStatus.setBackgroundResource(pillBg);
        holder.binding.tvOrderStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), pillColor));

        String target = (o.tableLabel != null && !o.tableLabel.isEmpty())
                ? "Table " + o.tableLabel
                : (o.customerName != null && !o.customerName.isEmpty() ? o.customerName : o.orderType);
        holder.binding.tvOrderMeta.setText(o.orderType.toUpperCase(Locale.US) + " · " + target + " · " + o.paymentMethod.toUpperCase(Locale.US) + " (" + o.paymentStatus + ")");
        holder.binding.tvOrderItems.setText(o.getItemsSummary());
        holder.binding.tvOrderTotal.setText(String.format(Locale.US, "Rs. %,.0f", o.totalPkr));
        holder.binding.btnOrderManage.setOnClickListener(v -> listener.onManageOrder(o));
        holder.itemView.setOnClickListener(v -> listener.onManageOrder(o));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class OrderVH extends RecyclerView.ViewHolder {
        final ItemOrderAdminBinding binding;
        OrderVH(ItemOrderAdminBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
