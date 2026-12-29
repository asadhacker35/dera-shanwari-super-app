package com.derashanwari.counter.ui.adapters;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.cache.ImageDiskCache;
import com.derashanwari.counter.data.local.MenuItemEntity;
import com.derashanwari.counter.utils.FormatUtils;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.List;

public class MenuGridAdapter extends RecyclerView.Adapter<MenuGridAdapter.VH> {

    public interface OnMenuItemClickListener {
        void onMenuItemClick(MenuItemEntity item);
    }

    private final ImageDiskCache imageCache;
    private final OnMenuItemClickListener listener;
    private final List<MenuItemEntity> items = new ArrayList<>();

    public MenuGridAdapter(Context context, OnMenuItemClickListener listener) {
        this.imageCache = ImageDiskCache.getInstance(context);
        this.listener = listener;
    }

    public void submitList(List<MenuItemEntity> newItems) {
        items.clear();
        if (newItems != null) items.addAll(newItems);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_menu_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH holder, int position) {
        MenuItemEntity item = items.get(position);
        holder.tvName.setText(item.name);
        holder.tvPrice.setText(FormatUtils.formatPkr(item.pricePkr));
        imageCache.loadInto(holder.ivThumb, item.localImagePath, item.imageUrl);

        boolean hasVariants = false;
        try {
            if (item.variantsJson != null && !item.variantsJson.trim().isEmpty()) {
                JSONArray arr = new JSONArray(item.variantsJson);
                hasVariants = arr.length() > 0;
            }
        } catch (Exception ignored) {}

        if (hasVariants) {
            holder.tvVariantHint.setVisibility(View.VISIBLE);
            holder.tvVariantHint.setText(R.string.java_tap_to_choose_size_portion);
        } else {
            holder.tvVariantHint.setVisibility(View.GONE);
        }

        holder.itemView.setAlpha(item.available ? 1.0f : 0.45f);
        holder.itemView.setOnClickListener(v -> {
            if (listener != null) listener.onMenuItemClick(item);
        });
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final ImageView ivThumb;
        final TextView tvName;
        final TextView tvPrice;
        final TextView tvVariantHint;

        VH(@NonNull View itemView) {
            super(itemView);
            ivThumb = itemView.findViewById(R.id.ivMenuThumb);
            tvName = itemView.findViewById(R.id.tvMenuItemName);
            tvPrice = itemView.findViewById(R.id.tvMenuItemPrice);
            tvVariantHint = itemView.findViewById(R.id.tvMenuItemVariantHint);
        }
    }
}
