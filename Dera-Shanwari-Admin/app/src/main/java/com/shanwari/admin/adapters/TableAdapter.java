package com.shanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.admin.R;
import com.shanwari.admin.models.DiningTable;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class TableAdapter extends RecyclerView.Adapter<TableAdapter.VH> {
    public interface OnTableClick { void onClick(DiningTable table); }
    private final List<DiningTable> items = new ArrayList<>();
    private final OnTableClick listener;

    public TableAdapter(OnTableClick listener) { this.listener = listener; }

    public void submitList(List<DiningTable> next) {
        items.clear();
        if (next != null) items.addAll(next);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new VH(LayoutInflater.from(parent.getContext()).inflate(R.layout.item_table, parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        DiningTable t = items.get(position);
        h.txtLabel.setText(FormatUtils.safeText(t.label, t.tableCode));
        boolean occupied = t.isOccupied();
        h.txtStatus.setText((occupied ? R.string.java_occupied : R.string.ui_free));
        h.txtStatus.setBackgroundColor(ContextCompat.getColor(h.itemView.getContext(),
                occupied ? R.color.status_warning_bg : R.color.status_success_bg));
        h.txtStatus.setTextColor(ContextCompat.getColor(h.itemView.getContext(),
                occupied ? R.color.status_warning : R.color.status_success));
        if (occupied) {
            h.txtInfo.setText(h.txtInfo.getContext().getString(R.string.java_text, (t.activeOrderNumber.isEmpty() ? h.txtInfo.getContext().getString(R.string.java_active_order) : "#" + t.activeOrderNumber), (t.activeBillPkr > 0 ? "\n" + FormatUtils.formatPkr(t.activeBillPkr) : "")));
        } else {
            h.txtInfo.setText(h.txtInfo.getContext().getString(R.string.java_seats, t.seats, t.floorName));
        }
        h.itemView.setOnClickListener(v -> listener.onClick(t));
    }

    @Override
    public int getItemCount() { return items.size(); }

    static class VH extends RecyclerView.ViewHolder {
        final TextView txtLabel, txtStatus, txtInfo;
        VH(@NonNull View v) {
            super(v);
            txtLabel = v.findViewById(R.id.txtTableLabel);
            txtStatus = v.findViewById(R.id.txtTableStatus);
            txtInfo = v.findViewById(R.id.txtTableInfo);
        }
    }
}
