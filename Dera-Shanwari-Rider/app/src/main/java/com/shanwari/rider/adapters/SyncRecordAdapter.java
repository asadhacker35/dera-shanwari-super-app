package com.shanwari.rider.adapters;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.rider.R;
import com.shanwari.rider.data.local.SyncHistoryEntity;
import com.shanwari.rider.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class SyncRecordAdapter extends RecyclerView.Adapter<SyncRecordAdapter.VH> {
    private final List<SyncHistoryEntity> items = new ArrayList<>();

    public void submitList(List<SyncHistoryEntity> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_sync_row, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        SyncHistoryEntity item = items.get(position);
        Context ctx = h.itemView.getContext();
        h.tvSummary.setText(FormatUtils.safeText(item.summary, h.tvSummary.getContext().getString(R.string.ui_sync_event)));
        h.tvOutcome.setText(FormatUtils.safeText(item.outcome, h.tvOutcome.getContext().getString(R.string.java_info)));
        h.tvDetails.setText(FormatUtils.safeText(item.details, ""));
        h.tvTime.setText(FormatUtils.formatTimestampMs(item.timestampMs));

        int color;
        if ("SUCCESS".equalsIgnoreCase(item.outcome)) {
            color = ContextCompat.getColor(ctx, R.color.status_success);
        } else if ("CONFLICT".equalsIgnoreCase(item.outcome)) {
            color = ContextCompat.getColor(ctx, R.color.status_warning);
        } else if ("FAILED".equalsIgnoreCase(item.outcome) || "AUTH_REVOKED".equalsIgnoreCase(item.outcome)) {
            color = ContextCompat.getColor(ctx, R.color.status_danger);
        } else {
            color = ContextCompat.getColor(ctx, R.color.status_info);
        }
        h.tvOutcome.setTextColor(color);
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvSummary;
        final TextView tvOutcome;
        final TextView tvDetails;
        final TextView tvTime;

        VH(@NonNull View itemView) {
            super(itemView);
            tvSummary = itemView.findViewById(R.id.tvSyncRowSummary);
            tvOutcome = itemView.findViewById(R.id.tvSyncRowOutcome);
            tvDetails = itemView.findViewById(R.id.tvSyncRowDetails);
            tvTime = itemView.findViewById(R.id.tvSyncRowTime);
        }
    }
}
