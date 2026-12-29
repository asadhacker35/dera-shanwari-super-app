package com.derashanwari.waiter.ui.adapters;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.cache.ImageDiskCache;
import com.derashanwari.waiter.data.local.MenuItemEntity;
import com.derashanwari.waiter.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class MenuGridAdapter extends RecyclerView.Adapter<MenuGridAdapter.VH> {

    public interface OnMenuClickListener {
        void onMenuItemTapped(MenuItemEntity item);
    }

    private final ImageDiskCache imageCache;
    private final OnMenuClickListener listener;
    private final List<MenuItemEntity> items = new ArrayList<>();

    public MenuGridAdapter(Context context, OnMenuClickListener listener) {
        this.imageCache = ImageDiskCache.getInstance(context);
        this.listener = listener;
    }

    public void submitList(List<MenuItemEntity> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_menu_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        MenuItemEntity item = items.get(position);
        Context ctx = h.itemView.getContext();
        h.tvName.setText(item.name);
        h.tvPrice.setText(FormatUtils.formatPkr(item.pricePkr));
        imageCache.loadInto(h.imgPhoto, item.localImagePath, item.imageUrl, R.drawable.brand_waiter_logo);

        if (item.available) {
            h.itemView.setAlpha(1.0f);
            boolean hasVariants = item.variantsJson != null && item.variantsJson.length() > 4;
            h.tvAvailability.setText((hasVariants ? R.string.java_options_available : R.string.ui_tap_to_add));
            h.tvAvailability.setTextColor(ContextCompat.getColor(ctx, R.color.text_secondary));
            h.itemView.setOnClickListener(v -> {
                if (listener != null) listener.onMenuItemTapped(item);
            });
        } else {
            h.itemView.setAlpha(0.5f);
            h.tvAvailability.setText(R.string.java_out_of_stock);
            h.tvAvailability.setTextColor(ContextCompat.getColor(ctx, R.color.status_danger));
            h.itemView.setOnClickListener(null);
        }
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final ImageView imgPhoto;
        final TextView tvName, tvPrice, tvAvailability;

        VH(@NonNull View v) {
            super(v);
            imgPhoto = v.findViewById(R.id.imgMenuPhoto);
            tvName = v.findViewById(R.id.tvMenuName);
            tvPrice = v.findViewById(R.id.tvMenuPrice);
            tvAvailability = v.findViewById(R.id.tvMenuAvailability);
        }
    }
}
