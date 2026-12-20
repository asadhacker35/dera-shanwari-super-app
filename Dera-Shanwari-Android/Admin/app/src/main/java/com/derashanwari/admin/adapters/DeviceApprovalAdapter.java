package com.derashanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.admin.R;
import com.derashanwari.admin.databinding.ItemDeviceApprovalBinding;
import com.derashanwari.admin.models.DeviceAuthModel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class DeviceApprovalAdapter extends RecyclerView.Adapter<DeviceApprovalAdapter.DeviceVH> {

    public interface Listener {
        void onApprove(DeviceAuthModel device);
        void onRevoke(DeviceAuthModel device);
    }

    private final List<DeviceAuthModel> items = new ArrayList<>();
    private final Listener listener;

    public DeviceApprovalAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submitList(List<DeviceAuthModel> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public DeviceVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemDeviceApprovalBinding b = ItemDeviceApprovalBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new DeviceVH(b);
    }

    @Override
    public void onBindViewHolder(@NonNull DeviceVH holder, int position) {
        DeviceAuthModel d = items.get(position);
        holder.binding.tvDeviceLabel.setText(d.appRole.toUpperCase(Locale.US) + " · " + d.deviceModel);
        holder.binding.tvDeviceMeta.setText("ID: " + d.deviceId + " · " + d.packageName);
        holder.binding.tvDeviceStatus.setText(d.authorized ? "APPROVED" : d.status.toUpperCase(Locale.US));
        holder.binding.tvDeviceStatus.setBackgroundResource(d.authorized ? R.drawable.bg_pill_green : R.drawable.bg_pill_amber);
        holder.binding.tvDeviceStatus.setTextColor(ContextCompat.getColor(
                holder.itemView.getContext(), d.authorized ? R.color.admin_success : R.color.admin_warning));
        holder.binding.btnDeviceApprove.setOnClickListener(v -> listener.onApprove(d));
        holder.binding.btnDeviceRevoke.setOnClickListener(v -> listener.onRevoke(d));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class DeviceVH extends RecyclerView.ViewHolder {
        final ItemDeviceApprovalBinding binding;
        DeviceVH(ItemDeviceApprovalBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
