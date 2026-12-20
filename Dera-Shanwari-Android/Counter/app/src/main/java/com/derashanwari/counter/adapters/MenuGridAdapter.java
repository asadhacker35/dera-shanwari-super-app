package com.derashanwari.counter.adapters;

import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.databinding.ItemMenuDishBinding;
import com.derashanwari.counter.models.MenuItemModel;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MenuGridAdapter extends RecyclerView.Adapter<MenuGridAdapter.DishVH> {

    public interface OnDishClickListener {
        void onAddDish(MenuItemModel item);
    }

    private final List<MenuItemModel> items = new ArrayList<>();
    private final Map<String, Integer> cartQty = new HashMap<>();
    private final OnDishClickListener listener;

    public MenuGridAdapter(OnDishClickListener listener) {
        this.listener = listener;
    }

    public void submitData(List<MenuItemModel> list, Map<String, Integer> qtyMap) {
        items.clear();
        if (list != null) items.addAll(list);
        cartQty.clear();
        if (qtyMap != null) cartQty.putAll(qtyMap);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public DishVH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemMenuDishBinding b = ItemMenuDishBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new DishVH(b);
    }

    @Override
    public void onBindViewHolder(@NonNull DishVH holder, int position) {
        MenuItemModel m = items.get(position);
        holder.binding.tvDishCategory.setText(m.category.toUpperCase(Locale.US));
        holder.binding.tvDishName.setText(m.name);
        holder.binding.tvDishPrice.setText(String.format(Locale.US, "Rs. %,.0f", m.pricePkr));
        Integer q = cartQty.get(m.id);
        holder.binding.tvDishQty.setText(q != null && q > 0 ? String.valueOf(q) : "+");
        holder.itemView.setOnClickListener(v -> listener.onAddDish(m));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class DishVH extends RecyclerView.ViewHolder {
        final ItemMenuDishBinding binding;
        DishVH(ItemMenuDishBinding b) {
            super(b.getRoot());
            this.binding = b;
        }
    }
}
