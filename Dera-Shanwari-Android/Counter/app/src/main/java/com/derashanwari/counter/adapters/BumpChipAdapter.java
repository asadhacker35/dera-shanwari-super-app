package com.derashanwari.counter.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.databinding.ItemBumpChipBinding;
import com.derashanwari.counter.models.TableModel;

import java.util.ArrayList;
import java.util.List;

public class BumpChipAdapter extends RecyclerView.Adapter<BumpChipAdapter.BumpVH> {

    public interface OnBumpTableClick {
        void onBumpTable(TableModel table);
    }

    private final List<TableModel> occupiedTables = new ArrayList<>();
    private final OnBumpTableClick listener;

    public BumpChipAdapter(OnBumpTableClick listener) {
        this.listener = listener;
    }

    public void submitList(List<TableModel> tables) {
        occupiedTables.clear();
        if (tables != null) occupiedTables.addAll(tables);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public BumpVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemBumpChipBinding b = ItemBumpChipBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new BumpVH(b);
    }

    @Override
    public void onBindViewHolder(@NonNull BumpVH holder, int position) {
        TableModel t = occupiedTables.get(position);
        holder.binding.tvBumpChip.setText(t.label);
        holder.binding.tvBumpChip.setOnClickListener(v -> listener.onBumpTable(t));
    }

    @Override
    public int getItemCount() {
        return occupiedTables.size();
    }

    static class BumpVH extends RecyclerView.ViewHolder {
        final ItemBumpChipBinding binding;
        BumpVH(ItemBumpChipBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
