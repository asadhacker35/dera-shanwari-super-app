package com.derashanwari.counter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.utils.FormatUtils;
import com.google.android.material.button.MaterialButton;

import java.util.ArrayList;
import java.util.List;

public class OfferCardAdapter extends RecyclerView.Adapter<OfferCardAdapter.VH> {

    public static final class DailyOfferItem {
        public String id;
        public String title;
        public String description;
        public double regularPricePkr;
        public double discountedPricePkr;
        public boolean published;
        public String badge;
    }

    public interface OnOfferActionListener {
        void onToggleOffer(DailyOfferItem offer);
        void onEditOffer(DailyOfferItem offer);
        void onDeleteOffer(DailyOfferItem offer);
    }

    private final List<DailyOfferItem> items = new ArrayList<>();
    private final OnOfferActionListener listener;

    public OfferCardAdapter(OnOfferActionListener listener) {
        this.listener = listener;
    }

    public void submitList(List<DailyOfferItem> list) {
        items.clear();
        if (list != null) {
            items.addAll(list);
        }
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_offer_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        DailyOfferItem offer = items.get(position);
        h.tvTitle.setText(offer.title != null && !offer.title.isEmpty() ? offer.title : "Daily Deal");

        if (offer.description != null && !offer.description.trim().isEmpty()) {
            h.tvDescription.setVisibility(View.VISIBLE);
            h.tvDescription.setText(offer.description.trim());
        } else {
            h.tvDescription.setVisibility(View.GONE);
        }

        StringBuilder priceText = new StringBuilder();
        priceText.append(FormatUtils.formatPkr(offer.discountedPricePkr));
        if (offer.regularPricePkr > offer.discountedPricePkr && offer.regularPricePkr > 0) {
            int pct = (int) Math.round(((offer.regularPricePkr - offer.discountedPricePkr) / offer.regularPricePkr) * 100.0);
            priceText.append("  (Was ").append(FormatUtils.formatPkr(offer.regularPricePkr));
            if (pct > 0) {
                priceText.append(" • ").append(pct).append("% OFF");
            }
            priceText.append(")");
        }
        if (offer.badge != null && !offer.badge.trim().isEmpty()) {
            priceText.append("  • ").append(offer.badge.trim());
        }
        h.tvPricing.setText(priceText.toString());

        h.tvStatusBadge.setText(offer.published ? "LIVE" : "PAUSED");
        h.tvStatusBadge.setTextColor(ContextCompat.getColor(
                h.itemView.getContext(),
                offer.published ? R.color.status_online : R.color.status_pending
        ));
        h.btnToggle.setText(offer.published ? "Pause" : "Publish");

        h.btnToggle.setOnClickListener(v -> {
            if (listener != null) listener.onToggleOffer(offer);
        });
        h.btnEdit.setOnClickListener(v -> {
            if (listener != null) listener.onEditOffer(offer);
        });
        h.btnDelete.setOnClickListener(v -> {
            if (listener != null) listener.onDeleteOffer(offer);
        });
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvTitle;
        final TextView tvStatusBadge;
        final TextView tvDescription;
        final TextView tvPricing;
        final MaterialButton btnToggle;
        final MaterialButton btnEdit;
        final MaterialButton btnDelete;

        VH(@NonNull View itemView) {
            super(itemView);
            tvTitle = itemView.findViewById(R.id.tvOfferTitle);
            tvStatusBadge = itemView.findViewById(R.id.tvOfferStatusBadge);
            tvDescription = itemView.findViewById(R.id.tvOfferDescription);
            tvPricing = itemView.findViewById(R.id.tvOfferPricing);
            btnToggle = itemView.findViewById(R.id.btnOfferToggle);
            btnEdit = itemView.findViewById(R.id.btnOfferEdit);
            btnDelete = itemView.findViewById(R.id.btnOfferDelete);
        }
    }
}
