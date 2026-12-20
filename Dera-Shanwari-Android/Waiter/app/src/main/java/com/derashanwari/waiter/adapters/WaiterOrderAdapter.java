package com.derashanwari.waiter.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.databinding.ItemWaiterOrderBinding;
import com.derashanwari.waiter.models.OrderModel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class WaiterOrderAdapter extends RecyclerView.Adapter<WaiterOrderAdapter.OrderVH> {

    public interface Listener {
        void onAddMoreItems(OrderModel order);
        void onTransferTable(OrderModel order);
        void onMarkServed(OrderModel order);
    }

    private final List<OrderModel> orders = new ArrayList<>();
    private final Listener listener;

    public WaiterOrderAdapter(Listener listener) {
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
        return new OrderVH(ItemWaiterOrderBinding.inflate(LayoutInflater.from(parent.getContext()), parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull OrderVH holder, int position) {
        OrderModel o = orders.get(position);
        String tbl = o.tableLabel != null ? "Table " + o.tableLabel : "Dine-In";
        holder.binding.tvWoTitle.setText(tbl + " · #" + o.orderNumber);
        holder.binding.tvWoStatus.setText(o.isServed ? "SERVED" : o.status.toUpperCase(Locale.US));
        holder.binding.tvWoItems.setText(o.getItemsSummary());
        holder.binding.tvWoTotal.setText(String.format(Locale.US, "Rs. %,.0f", o.totalPkr));

        holder.binding.btnWoAddMore.setOnClickListener(v -> listener.onAddMoreItems(o));
        holder.binding.btnWoTransfer.setOnClickListener(v -> listener.onTransferTable(o));
        holder.binding.btnWoServed.setText(o.isServed ? "Served ✓" : "Mark Served");
        holder.binding.btnWoServed.setOnClickListener(v -> listener.onMarkServed(o));
    }

    @Override
    public int getItemCount() {
        return orders.size();
    }

    static class OrderVH extends RecyclerView.ViewHolder {
        final ItemWaiterOrderBinding binding;
        OrderVH(ItemWaiterOrderBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
