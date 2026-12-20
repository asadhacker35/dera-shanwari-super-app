package com.derashanwari.waiter.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.databinding.ItemWaiterMenuBinding;
import com.derashanwari.waiter.models.MenuItemModel;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class WaiterMenuAdapter extends RecyclerView.Adapter<WaiterMenuAdapter.MenuVH> {

    public interface OnAddDish {
        void onAdd(MenuItemModel item);
    }

    private final List<MenuItemModel> items = new ArrayList<>();
    private final Map<String, Integer> qtyMap = new HashMap<>();
    private final OnAddDish listener;

    public WaiterMenuAdapter(OnAddDish listener) {
        this.listener = listener;
    }

    public void submitData(List<MenuItemModel> list, Map<String, Integer> map) {
        items.clear();
        if (list != null) items.addAll(list);
        qtyMap.clear();
        if (map != null) qtyMap.putAll(map);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public MenuVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new MenuVH(ItemWaiterMenuBinding.inflate(LayoutInflater.from(parent.getContext()), parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull MenuVH holder, int position) {
        MenuItemModel m = items.get(position);
        holder.binding.tvItemCat.setText(m.category.toUpperCase(Locale.US));
        holder.binding.tvItemName.setText(m.name);
        holder.binding.tvItemPrice.setText(String.format(Locale.US, "Rs. %,.0f", m.pricePkr));
        Integer q = qtyMap.get(m.id);
        holder.binding.tvItemQty.setText(q != null && q > 0 ? String.valueOf(q) : "+");
        holder.itemView.setOnClickListener(v -> listener.onAdd(m));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class MenuVH extends RecyclerView.ViewHolder {
        final ItemWaiterMenuBinding binding;
        MenuVH(ItemWaiterMenuBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
