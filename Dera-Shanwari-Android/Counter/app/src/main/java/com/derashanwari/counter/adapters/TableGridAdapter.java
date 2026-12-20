package com.derashanwari.counter.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.databinding.ItemTableCardBinding;
import com.derashanwari.counter.models.OrderModel;
import com.derashanwari.counter.models.TableModel;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class TableGridAdapter extends RecyclerView.Adapter<TableGridAdapter.TableVH> {

    public interface Listener {
        void onTableClick(TableModel table, OrderModel activeOrder);
    }

    private final List<TableModel> tables = new ArrayList<>();
    private final Map<String, OrderModel> orderByTableId = new HashMap<>();
    private final Listener listener;

    public TableGridAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submitData(List<TableModel> tableList, Map<String, OrderModel> map) {
        tables.clear();
        if (tableList != null) tables.addAll(tableList);
        orderByTableId.clear();
        if (map != null) orderByTableId.putAll(map);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public TableVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemTableCardBinding b = ItemTableCardBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new TableVH(b);
    }

    @Override
    public void onBindViewHolder(@NonNull TableVH holder, int position) {
        TableModel t = tables.get(position);
        OrderModel active = orderByTableId.get(t.id);
        boolean occupied = t.isOccupied() || active != null;

        holder.binding.tvTableLabel.setText(t.label);
        holder.binding.tvTableFloor.setText(t.floor);
        holder.binding.cardTableRoot.setBackgroundResource(
                occupied ? R.drawable.bg_card_occupied : R.drawable.bg_card_available);

        if (occupied) {
            String amt = active != null ? String.format(Locale.US, "Rs. %,.0f", active.totalPkr) : "OCCUPIED";
            holder.binding.tvTableStatus.setText(amt);
            holder.binding.tvTableStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.pos_orange));
        } else {
            holder.binding.tvTableStatus.setText("FREE");
            holder.binding.tvTableStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.pos_green));
        }

        holder.itemView.setOnClickListener(v -> listener.onTableClick(t, active));
    }

    @Override
    public int getItemCount() {
        return tables.size();
    }

    static class TableVH extends RecyclerView.ViewHolder {
        final ItemTableCardBinding binding;
        TableVH(ItemTableCardBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
