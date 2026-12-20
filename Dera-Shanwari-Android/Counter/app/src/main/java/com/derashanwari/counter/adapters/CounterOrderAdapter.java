package com.derashanwari.counter.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.databinding.ItemCounterOrderBinding;
import com.derashanwari.counter.models.OrderModel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class CounterOrderAdapter extends RecyclerView.Adapter<CounterOrderAdapter.OrderVH> {

    public interface Listener {
        void onPrimaryAction(OrderModel order);
        void onPrintAction(OrderModel order);
        void onLongPressReject(OrderModel order);
    }

    private final List<OrderModel> orders = new ArrayList<>();
    private final Listener listener;

    public CounterOrderAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submitList(List<OrderModel> list) {
        orders.clear();
        if (list != null) orders.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public OrderVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemCounterOrderBinding b = ItemCounterOrderBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new OrderVH(b);
    }

    @Override
    public void onBindViewHolder(@NonNull OrderVH holder, int position) {
        OrderModel o = orders.get(position);
        holder.binding.tvOrderTitle.setText("#" + o.orderNumber + " · " + o.orderType.toUpperCase(Locale.US));
        holder.binding.tvOrderBadge.setText(o.status.toUpperCase(Locale.US));
        String customer = (o.customerName != null ? o.customerName : "Walk-In")
                + (o.customerPhone != null && !o.customerPhone.isEmpty() ? " · " + o.customerPhone : "")
                + (o.riderName != null && !o.riderName.isEmpty() ? " · Rider: " + o.riderName : "");
        holder.binding.tvOrderCustomer.setText(customer);
        holder.binding.tvOrderItems.setText(o.getItemsSummary());
        holder.binding.tvOrderTotal.setText(String.format(Locale.US, "Rs. %,.0f (%s)", o.totalPkr, o.paymentMethod.toUpperCase(Locale.US)));

        String primaryLabel = resolveActionLabel(o);
        if (primaryLabel == null) {
            holder.binding.btnPrimaryAction.setVisibility(View.GONE);
        } else {
            holder.binding.btnPrimaryAction.setVisibility(View.VISIBLE);
            holder.binding.btnPrimaryAction.setText(primaryLabel);
        }

        holder.binding.btnPrimaryAction.setOnClickListener(v -> listener.onPrimaryAction(o));
        holder.binding.btnSecondaryAction.setOnClickListener(v -> listener.onPrintAction(o));
        holder.itemView.setOnLongClickListener(v -> {
            listener.onLongPressReject(o);
            return true;
        });
    }

    private String resolveActionLabel(OrderModel o) {
        if ("pending".equals(o.status)) return "Accept & KOT";
        if ("accepted".equals(o.status) || "preparing".equals(o.status)) return "Mark Ready";
        if ("ready".equals(o.status)) {
            return "delivery".equals(o.orderType) ? "Assign Rider" : "Complete & Paid";
        }
        if ("dispatched".equals(o.status) || "delivered".equals(o.status)) return "Confirm COD Paid";
        return null;
    }

    @Override
    public int getItemCount() {
        return orders.size();
    }

    static class OrderVH extends RecyclerView.ViewHolder {
        final ItemCounterOrderBinding binding;
        OrderVH(ItemCounterOrderBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
