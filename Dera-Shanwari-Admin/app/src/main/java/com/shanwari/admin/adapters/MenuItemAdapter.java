package com.shanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.material.switchmaterial.SwitchMaterial;
import com.shanwari.admin.R;
import com.shanwari.admin.models.MenuItem;
import com.shanwari.admin.services.ImageLoader;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

public class MenuItemAdapter extends RecyclerView.Adapter<MenuItemAdapter.VH> {
    public interface Listener {
        void onEdit(MenuItem item);
        void onToggleAvailable(MenuItem item, boolean available);
    }

    private final List<MenuItem> items = new ArrayList<>();
    private final Listener listener;

    public MenuItemAdapter(Listener listener) { this.listener = listener; }

    public void submitList(List<MenuItem> next) {
        items.clear();
        if (next != null) items.addAll(next);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new VH(LayoutInflater.from(parent.getContext()).inflate(R.layout.item_menu, parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        MenuItem m = items.get(position);
        h.txtName.setText(m.name);
        h.txtCategory.setText(FormatUtils.safeText(m.categoryName, m.primaryCategory));
        StringBuilder price = new StringBuilder(FormatUtils.formatPkr(m.pricePkr));
        if (m.halfPricePkr > 0) price.append(" · Half ").append((int) m.halfPricePkr);
        if (m.fullPricePkr > 0) price.append(" · Full ").append((int) m.fullPricePkr);
        if (m.kgPricePkr > 0) price.append(" · KG ").append((int) m.kgPricePkr);
        h.txtPrice.setText(price.toString());
        ImageLoader.load(h.imgDish, m.imageUrl, R.drawable.brand_logo);
        h.switchAvailable.setOnCheckedChangeListener(null);
        h.switchAvailable.setChecked(m.available);
        h.switchAvailable.setOnCheckedChangeListener((b, checked) -> listener.onToggleAvailable(m, checked));
        h.itemView.setOnClickListener(v -> listener.onEdit(m));
    }

    @Override
    public int getItemCount() { return items.size(); }

    static class VH extends RecyclerView.ViewHolder {
        final ImageView imgDish;
        final TextView txtName, txtCategory, txtPrice;
        final SwitchMaterial switchAvailable;
        VH(@NonNull View v) {
            super(v);
            imgDish = v.findViewById(R.id.imgDish);
            txtName = v.findViewById(R.id.txtDishName);
            txtCategory = v.findViewById(R.id.txtDishCategory);
            txtPrice = v.findViewById(R.id.txtDishPrice);
            switchAvailable = v.findViewById(R.id.switchAvailable);
        }
    }
}
