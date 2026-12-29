package com.derashanwari.counter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class SyncRecordAdapter extends RecyclerView.Adapter<SyncRecordAdapter.VH> {

    public static final class Row {
        public final String title;
        public final String status;
        public final String subtitle;

        public Row(String title, String status, String subtitle) {
            this.title = title;
            this.status = status;
            this.subtitle = subtitle;
        }
    }

    private final List<Row> rows = new ArrayList<>();

    public void submitList(List<Row> list) {
        rows.clear();
        if (list != null) rows.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_sync_record, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH holder, int position) {
        Row r = rows.get(position);
        holder.tvTitle.setText(r.title);
        holder.tvStatus.setText(FormatUtils.humanizeSyncState(holder.tvStatus.getContext(), r.status));
        holder.tvSub.setText(r.subtitle);

        int colorRes = R.color.status_info;
        if ("SYNCED".equalsIgnoreCase(r.status)) colorRes = R.color.status_online;
        else if ("FAILED".equalsIgnoreCase(r.status)) colorRes = R.color.status_offline;
        else if ("CONFLICT".equalsIgnoreCase(r.status)) colorRes = R.color.status_conflict;
        else if ("SAVED_LOCAL".equalsIgnoreCase(r.status) || "WAITING_SYNC".equalsIgnoreCase(r.status)) colorRes = R.color.status_pending;
        holder.tvStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), colorRes));
    }

    @Override
    public int getItemCount() {
        return rows.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvTitle;
        final TextView tvStatus;
        final TextView tvSub;

        VH(@NonNull View itemView) {
            super(itemView);
            tvTitle = itemView.findViewById(R.id.tvSyncRecordTitle);
            tvStatus = itemView.findViewById(R.id.tvSyncRecordStatus);
            tvSub = itemView.findViewById(R.id.tvSyncRecordSub);
        }
    }
}
