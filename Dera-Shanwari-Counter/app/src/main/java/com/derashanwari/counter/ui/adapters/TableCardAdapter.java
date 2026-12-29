package com.derashanwari.counter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.utils.FormatUtils;
import com.derashanwari.counter.utils.TableStateResolver;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class TableCardAdapter extends RecyclerView.Adapter<TableCardAdapter.VH> {

    public interface OnTableClickListener {
        void onTableClick(DiningTableEntity table);
    }

    private final List<DiningTableEntity> tables = new ArrayList<>();
    private final Map<String, CounterOrderEntity> activeOrdersByTableId = new HashMap<>();
    private final OnTableClickListener listener;

    public TableCardAdapter(OnTableClickListener listener) {
        this.listener = listener;
    }

    public void submitData(List<DiningTableEntity> tableList, List<CounterOrderEntity> allOrders) {
        tables.clear();
        if (tableList != null) tables.addAll(tableList);
        activeOrdersByTableId.clear();
        if (allOrders != null) {
            for (CounterOrderEntity o : allOrders) {
                if (o.tableId != null && !o.tableId.isEmpty()
                        && !"completed".equalsIgnoreCase(o.status)
                        && !"cancelled".equalsIgnoreCase(o.status)) {
                    activeOrdersByTableId.put(o.tableId, o);
                }
            }
        }
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_table_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH holder, int position) {
        DiningTableEntity t = tables.get(position);
        CounterOrderEntity activeOrder = activeOrdersByTableId.get(t.id);
        String effectiveStatus = TableStateResolver.resolveEffectiveStatus(
                t.status,
                activeOrder != null ? activeOrder.id : t.activeOrderId,
                activeOrder != null ? activeOrder.status : null
        );

        holder.tvName.setText(TableStateResolver.formatTableDisplayLabel(t.tableNumber, t.label));
        holder.tvFloor.setText(holder.tvFloor.getContext().getString(R.string.java_seats, (t.floorName != null ? t.floorName : holder.tvFloor.getContext().getString(R.string.java_main_hall)), t.seats));

        if (t.hasConflict) {
            holder.tvStatus.setText(R.string.java_conflict);
            holder.tvStatus.setBackgroundColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.table_conflict_bg));
            holder.tvStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.table_conflict_text));
        } else if (TableStateResolver.TABLE_OCCUPIED.equals(effectiveStatus)) {
            holder.tvStatus.setText(R.string.java_occupied);
            holder.tvStatus.setBackgroundColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.table_occupied_bg));
            holder.tvStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.table_occupied_text));
        } else {
            holder.tvStatus.setText(effectiveStatus.toUpperCase(Locale.US));
            holder.tvStatus.setBackgroundColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.table_available_bg));
            holder.tvStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.table_available_text));
        }

        if (activeOrder != null) {
            holder.tvAmount.setText(holder.tvAmount.getContext().getString(R.string.java_bill, FormatUtils.formatPkr(activeOrder.totalPkr)));
        } else {
            holder.tvAmount.setText((TableStateResolver.TABLE_OCCUPIED.equals(effectiveStatus) ? R.string.java_active_order : R.string.java_tap_to_open));
        }

        holder.root.setOnClickListener(v -> {
            if (listener != null) listener.onTableClick(t);
        });
    }

    @Override
    public int getItemCount() {
        return tables.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final LinearLayout root;
        final TextView tvName;
        final TextView tvFloor;
        final TextView tvStatus;
        final TextView tvAmount;

        VH(@NonNull View itemView) {
            super(itemView);
            root = itemView.findViewById(R.id.llTableCardRoot);
            tvName = itemView.findViewById(R.id.tvTableCardName);
            tvFloor = itemView.findViewById(R.id.tvTableCardFloor);
            tvStatus = itemView.findViewById(R.id.tvTableCardStatus);
            tvAmount = itemView.findViewById(R.id.tvTableCardAmount);
        }
    }
}
