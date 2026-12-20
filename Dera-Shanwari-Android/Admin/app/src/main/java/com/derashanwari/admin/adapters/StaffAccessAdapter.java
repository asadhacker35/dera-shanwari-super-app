package com.derashanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.admin.R;
import com.derashanwari.admin.databinding.ItemStaffMemberBinding;
import com.derashanwari.admin.models.StaffAccessModel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class StaffAccessAdapter extends RecyclerView.Adapter<StaffAccessAdapter.StaffVH> {

    public interface Listener {
        void onToggleActive(StaffAccessModel staff);
        void onRevoke(StaffAccessModel staff);
    }

    private final List<StaffAccessModel> items = new ArrayList<>();
    private final Listener listener;

    public StaffAccessAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submitList(List<StaffAccessModel> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public StaffVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemStaffMemberBinding b = ItemStaffMemberBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new StaffVH(b);
    }

    @Override
    public void onBindViewHolder(@NonNull StaffVH holder, int position) {
        StaffAccessModel s = items.get(position);
        holder.binding.tvStaffEmail.setText(s.email);
        String extras = (s.canReleaseTables ? " · Release Tables" : "") + (s.canManageOffers ? " · Offers" : "");
        holder.binding.tvStaffRole.setText("Role: " + s.role.toUpperCase(Locale.US) + (s.label.isEmpty() ? "" : " (" + s.label + ")") + extras);

        boolean isActive = s.active && "active".equalsIgnoreCase(s.status);
        holder.binding.tvStaffStatus.setText(isActive ? "ACTIVE" : s.status.toUpperCase(Locale.US));
        holder.binding.tvStaffStatus.setBackgroundResource(isActive ? R.drawable.bg_pill_green : R.drawable.bg_pill_red);
        holder.binding.tvStaffStatus.setTextColor(ContextCompat.getColor(
                holder.itemView.getContext(), isActive ? R.color.admin_success : R.color.admin_danger));
        holder.binding.btnStaffToggle.setText(isActive ? "Suspend" : "Activate");
        holder.binding.btnStaffToggle.setOnClickListener(v -> listener.onToggleActive(s));
        holder.binding.btnStaffRevoke.setOnClickListener(v -> listener.onRevoke(s));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class StaffVH extends RecyclerView.ViewHolder {
        final ItemStaffMemberBinding binding;
        StaffVH(ItemStaffMemberBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
