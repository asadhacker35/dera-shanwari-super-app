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
import com.derashanwari.waiter.data.local.SyncHistoryEntity;
import com.derashanwari.waiter.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class SyncRecordAdapter extends RecyclerView.Adapter<SyncRecordAdapter.VH> {

    private final List<SyncHistoryEntity> records = new ArrayList<>();

    public void submitList(List<SyncHistoryEntity> list) {
        records.clear();
        if (list != null) records.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_sync_record, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        Context ctx = h.itemView.getContext();
        SyncHistoryEntity r = records.get(position);
        h.tvTitle.setText(r.summary == null ? r.operationType : r.summary);
        h.tvBadge.setText((r.status == null ? h.tvBadge.getContext().getString(R.string.java_info) : r.status));
        h.tvDetail.setText(r.detail == null ? "" : r.detail);
        h.tvTime.setText(FormatUtils.formatDateTime(r.timestampMs));

        if ("SYNCED".equalsIgnoreCase(r.status)) {
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_free));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_free_bg));
        } else if ("FAILED".equalsIgnoreCase(r.status) || "CONFLICT".equalsIgnoreCase(r.status)) {
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_danger));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_danger_bg));
        } else {
            h.tvBadge.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            h.tvBadge.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_occupied_bg));
        }
    }

    @Override
    public int getItemCount() {
        return records.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvTitle, tvBadge, tvDetail, tvTime;

        VH(@NonNull View v) {
            super(v);
            tvTitle = v.findViewById(R.id.tvSyncTitle);
            tvBadge = v.findViewById(R.id.tvSyncBadge);
            tvDetail = v.findViewById(R.id.tvSyncDetail);
            tvTime = v.findViewById(R.id.tvSyncTime);
        }
    }
}
