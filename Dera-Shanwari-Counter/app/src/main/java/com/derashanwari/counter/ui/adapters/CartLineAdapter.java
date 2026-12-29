package com.derashanwari.counter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.utils.FormatUtils;
import com.google.android.material.button.MaterialButton;

import java.util.ArrayList;
import java.util.List;

public class CartLineAdapter extends RecyclerView.Adapter<CartLineAdapter.VH> {

    public static final class CartLine {
        public String itemId;
        public String name;
        public String variant;
        public double unitPricePkr;
        public int quantity;
        public String notes;

        public String key() {
            return (itemId == null ? name : itemId) + "::" + (variant == null ? "" : variant);
        }

        public double lineTotal() {
            return Math.max(0, unitPricePkr) * Math.max(1, quantity);
        }
    }

    public interface OnQtyChangeListener {
        void onQtyChanged(int position, int delta);
    }

    private final List<CartLine> lines = new ArrayList<>();
    private final OnQtyChangeListener listener;

    public CartLineAdapter(OnQtyChangeListener listener) {
        this.listener = listener;
    }

    public void submitList(List<CartLine> newLines) {
        lines.clear();
        if (newLines != null) lines.addAll(newLines);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_cart_line, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH holder, int position) {
        CartLine line = lines.get(position);
        String label = (line.variant != null && !line.variant.isEmpty())
                ? (line.name + " (" + line.variant + ")")
                : line.name;
        holder.tvTitle.setText(label);
        holder.tvSub.setText(holder.tvSub.getContext().getString(R.string.java_each_line, FormatUtils.formatPkr(line.unitPricePkr), FormatUtils.formatPkr(line.lineTotal())));
        holder.tvQty.setText(String.valueOf(line.quantity));

        holder.btnMinus.setOnClickListener(v -> {
            int pos = holder.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && listener != null) listener.onQtyChanged(pos, -1);
        });
        holder.btnPlus.setOnClickListener(v -> {
            int pos = holder.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && listener != null) listener.onQtyChanged(pos, 1);
        });
    }

    @Override
    public int getItemCount() {
        return lines.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvTitle;
        final TextView tvSub;
        final TextView tvQty;
        final MaterialButton btnMinus;
        final MaterialButton btnPlus;

        VH(@NonNull View itemView) {
            super(itemView);
            tvTitle = itemView.findViewById(R.id.tvCartItemTitle);
            tvSub = itemView.findViewById(R.id.tvCartItemSub);
            tvQty = itemView.findViewById(R.id.tvCartQty);
            btnMinus = itemView.findViewById(R.id.btnCartMinus);
            btnPlus = itemView.findViewById(R.id.btnCartPlus);
        }
    }
}
