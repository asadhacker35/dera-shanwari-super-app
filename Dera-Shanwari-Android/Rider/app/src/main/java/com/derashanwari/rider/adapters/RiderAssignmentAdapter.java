package com.derashanwari.rider.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.rider.databinding.ItemRiderAssignmentBinding;
import com.derashanwari.rider.models.RiderAssignmentModel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class RiderAssignmentAdapter extends RecyclerView.Adapter<RiderAssignmentAdapter.AssignVH> {

    public interface OnOpenListener {
        void onOpen(RiderAssignmentModel order);
    }

    private final List<RiderAssignmentModel> items = new ArrayList<>();
    private final OnOpenListener listener;

    public RiderAssignmentAdapter(OnOpenListener listener) {
        this.listener = listener;
    }

    public void submitList(List<RiderAssignmentModel> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public AssignVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new AssignVH(ItemRiderAssignmentBinding.inflate(LayoutInflater.from(parent.getContext()), parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull AssignVH holder, int position) {
        RiderAssignmentModel m = items.get(position);
        holder.binding.tvRaOrderNum.setText("#" + m.orderNumber);
        holder.binding.tvRaStatus.setText(m.status.toUpperCase(Locale.US));
        holder.binding.tvRaCustomer.setText(m.customerName + (m.customerPhone.isEmpty() ? "" : " · " + m.customerPhone));
        holder.binding.tvRaAddress.setText(m.deliveryAddress);
        holder.binding.tvRaCod.setText(String.format(Locale.US, "COD: Rs. %,.0f (%s)", m.totalPkr, m.codCollectionStatus));
        holder.binding.btnRaOpen.setOnClickListener(v -> listener.onOpen(m));
        holder.itemView.setOnClickListener(v -> listener.onOpen(m));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class AssignVH extends RecyclerView.ViewHolder {
        final ItemRiderAssignmentBinding binding;
        AssignVH(ItemRiderAssignmentBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
