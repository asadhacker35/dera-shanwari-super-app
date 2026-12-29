package com.derashanwari.waiter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterPermissions;
import com.google.android.material.button.MaterialButton;

import java.util.ArrayList;
import java.util.List;

public class OrderLineAdapter extends RecyclerView.Adapter<OrderLineAdapter.VH> {

    public static final class OrderLineItem {
        public String menuItemId;
        public String name;
        public String variant;
        public double unitPricePkr;
        public int quantity;
        public String notes;
        public boolean isUnsentDraft;

        public double getLineTotal() {
            return Math.max(0, unitPricePkr) * Math.max(1, quantity);
        }
    }

    public interface OnLineActionListener {
        void onIncrement(int position);
        void onDecrement(int position);
        void onRemove(int position);
        void onEditNote(int position);
    }

    private final List<OrderLineItem> items = new ArrayList<>();
    private final OnLineActionListener listener;
    private boolean canRemoveSyncedItems = false;

    public OrderLineAdapter(OnLineActionListener listener) {
        this.listener = listener;
    }

    public void setCanRemoveSyncedItems(boolean allowed) {
        this.canRemoveSyncedItems = allowed;
        notifyDataSetChanged();
    }

    public void submitList(List<OrderLineItem> list) {
        items.clear();
        if (list != null) items.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_order_line, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        OrderLineItem item = items.get(position);
        String title = (item.variant != null && !item.variant.isEmpty())
                ? (item.name + " (" + item.variant + ")") : item.name;
        h.tvName.setText(title);
        h.tvPriceBadge.setText(h.tvPriceBadge.getContext().getString(R.string.java_text, FormatUtils.formatPkr(item.getLineTotal()), h.tvPriceBadge.getContext().getString((item.isUnsentDraft ? R.string.java_new_round : R.string.java_sent_to_kitchen))));
        h.tvQty.setText(String.valueOf(item.quantity));

        if (item.notes != null && !item.notes.trim().isEmpty()) {
            h.tvNote.setText(h.tvNote.getContext().getString(R.string.java_note, item.notes.trim()));
        } else {
            h.tvNote.setText(R.string.java_add_cooking_note);
        }

        boolean canRemove = WaiterPermissions.canRemoveOrderItem(item.isUnsentDraft, canRemoveSyncedItems);
        h.tvRemove.setVisibility(canRemove ? View.VISIBLE : View.GONE);

        h.btnPlus.setOnClickListener(v -> {
            int pos = h.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && listener != null) listener.onIncrement(pos);
        });
        h.btnMinus.setOnClickListener(v -> {
            int pos = h.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && listener != null) listener.onDecrement(pos);
        });
        h.tvRemove.setOnClickListener(v -> {
            int pos = h.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && listener != null) listener.onRemove(pos);
        });
        h.tvNote.setOnClickListener(v -> {
            int pos = h.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && listener != null) listener.onEditNote(pos);
        });
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvName, tvPriceBadge, tvQty, tvNote, tvRemove;
        final MaterialButton btnMinus, btnPlus;

        VH(@NonNull View v) {
            super(v);
            tvName = v.findViewById(R.id.tvLineName);
            tvPriceBadge = v.findViewById(R.id.tvLinePriceAndBadge);
            tvQty = v.findViewById(R.id.tvLineQty);
            tvNote = v.findViewById(R.id.tvLineNote);
            tvRemove = v.findViewById(R.id.tvLineRemove);
            btnMinus = v.findViewById(R.id.btnLineMinus);
            btnPlus = v.findViewById(R.id.btnLinePlus);
        }
    }
}
