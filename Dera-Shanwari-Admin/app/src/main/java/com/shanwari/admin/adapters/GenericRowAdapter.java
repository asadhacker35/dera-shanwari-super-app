package com.shanwari.admin.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.shanwari.admin.R;

import java.util.ArrayList;
import java.util.List;

/**
 * Reusable compact RecyclerView adapter for Staff, Customers, Offers, Inventory, and Notifications.
 */
public class GenericRowAdapter extends RecyclerView.Adapter<GenericRowAdapter.VH> {
    public static class Row {
        public final String title;
        public final String subtitle;
        public final String badge;
        public final int badgeBgRes;
        public final int badgeTextRes;
        public final Object payload;

        public Row(String title, String subtitle, String badge, int badgeBgRes, int badgeTextRes, Object payload) {
            this.title = title;
            this.subtitle = subtitle;
            this.badge = badge;
            this.badgeBgRes = badgeBgRes;
            this.badgeTextRes = badgeTextRes;
            this.payload = payload;
        }
    }

    public interface OnRowClick { void onClick(Row row); }

    private final List<Row> rows = new ArrayList<>();
    private final OnRowClick listener;

    public GenericRowAdapter(OnRowClick listener) { this.listener = listener; }

    public void submitList(List<Row> next) {
        rows.clear();
        if (next != null) rows.addAll(next);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new VH(LayoutInflater.from(parent.getContext()).inflate(R.layout.item_generic_row, parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        Row r = rows.get(position);
        h.txtTitle.setText(r.title);
        h.txtSub.setText(r.subtitle);
        if (r.badge == null || r.badge.isEmpty()) {
            h.txtBadge.setVisibility(View.GONE);
        } else {
            h.txtBadge.setVisibility(View.VISIBLE);
            h.txtBadge.setText(r.badge);
            h.txtBadge.setBackgroundColor(ContextCompat.getColor(h.itemView.getContext(), r.badgeBgRes));
            h.txtBadge.setTextColor(ContextCompat.getColor(h.itemView.getContext(), r.badgeTextRes));
        }
        h.itemView.setOnClickListener(v -> listener.onClick(r));
    }

    @Override
    public int getItemCount() { return rows.size(); }

    static class VH extends RecyclerView.ViewHolder {
        final TextView txtTitle, txtSub, txtBadge;
        VH(@NonNull View v) {
            super(v);
            txtTitle = v.findViewById(R.id.txtRowTitle);
            txtSub = v.findViewById(R.id.txtRowSub);
            txtBadge = v.findViewById(R.id.txtRowBadge);
        }
    }
}
