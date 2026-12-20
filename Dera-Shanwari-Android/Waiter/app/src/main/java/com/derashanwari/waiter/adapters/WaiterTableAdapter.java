package com.derashanwari.waiter.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.databinding.ItemTableChipBinding;
import com.derashanwari.waiter.models.TableModel;

import java.util.ArrayList;
import java.util.List;

public class WaiterTableAdapter extends RecyclerView.Adapter<WaiterTableAdapter.TableVH> {

    public interface OnTableSelect {
        void onSelect(TableModel table);
    }

    private final List<TableModel> tables = new ArrayList<>();
    private String selectedTableId;
    private final OnTableSelect listener;

    public WaiterTableAdapter(OnTableSelect listener) {
        this.listener = listener;
    }

    public void submitData(List<TableModel> list, String selectedId) {
        tables.clear();
        if (list != null) tables.addAll(list);
        selectedTableId = selectedId;
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public TableVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new TableVH(ItemTableChipBinding.inflate(LayoutInflater.from(parent.getContext()), parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull TableVH holder, int position) {
        TableModel t = tables.get(position);
        boolean selected = t.id.equals(selectedTableId);
        boolean occupied = t.isOccupied();

        holder.binding.tvTableChipName.setText(t.label);
        holder.binding.tvTableChipState.setText(occupied ? "BUSY" : "FREE");

        if (selected) {
            holder.binding.llTableChip.setBackgroundResource(R.drawable.bg_table_selected);
            holder.binding.tvTableChipName.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.waiter_cyan_text));
            holder.binding.tvTableChipState.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.waiter_cyan_text));
        } else if (occupied) {
            holder.binding.llTableChip.setBackgroundResource(R.drawable.bg_table_occupied);
            holder.binding.tvTableChipName.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.waiter_amber));
            holder.binding.tvTableChipState.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.waiter_amber));
        } else {
            holder.binding.llTableChip.setBackgroundResource(R.drawable.bg_table_free);
            holder.binding.tvTableChipName.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.waiter_text));
            holder.binding.tvTableChipState.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), R.color.waiter_muted));
        }

        holder.itemView.setOnClickListener(v -> listener.onSelect(t));
    }

    @Override
    public int getItemCount() {
        return tables.size();
    }

    static class TableVH extends RecyclerView.ViewHolder {
        final ItemTableChipBinding binding;
        TableVH(ItemTableChipBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
