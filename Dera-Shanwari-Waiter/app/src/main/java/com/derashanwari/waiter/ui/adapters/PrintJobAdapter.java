package com.derashanwari.waiter.ui.adapters;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.data.local.PrintJobEntity;
import com.derashanwari.waiter.printing.RawBtPrinterManager;
import com.derashanwari.waiter.utils.FormatUtils;
import com.google.android.material.button.MaterialButton;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class PrintJobAdapter extends RecyclerView.Adapter<PrintJobAdapter.VH> {

    public interface OnPrintJobActionListener {
        void onPreview(PrintJobEntity job);
        void onRetry(PrintJobEntity job);
    }

    private final OnPrintJobActionListener listener;
    private final List<PrintJobEntity> jobs = new ArrayList<>();

    public PrintJobAdapter(OnPrintJobActionListener listener) {
        this.listener = listener;
    }

    public void submitList(List<PrintJobEntity> list) {
        jobs.clear();
        if (list != null) jobs.addAll(list);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_print_job, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        Context ctx = h.itemView.getContext();
        PrintJobEntity j = jobs.get(position);
        String docLabel = (j.documentType == null ? "KOT" : j.documentType.replace("_", " ").toUpperCase(Locale.US));
        h.tvTitle.setText(docLabel + " • " + (j.orderNumber == null ? j.localOrderId : j.orderNumber));
        h.tvStatus.setText(FormatUtils.humanizePrintStatus(h.tvStatus.getContext(), j.status));

        if (RawBtPrinterManager.STATUS_COMPLETED.equals(j.status)
                || RawBtPrinterManager.STATUS_SUBMITTED_TO_RAWBT.equals(j.status)) {
            h.tvStatus.setTextColor(ContextCompat.getColor(ctx, R.color.status_free));
            h.tvStatus.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_free_bg));
        } else if (RawBtPrinterManager.STATUS_FAILED.equals(j.status)
                || RawBtPrinterManager.STATUS_NEEDS_MANUAL_RETRY.equals(j.status)) {
            h.tvStatus.setTextColor(ContextCompat.getColor(ctx, R.color.status_danger));
            h.tvStatus.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_danger_bg));
        } else {
            h.tvStatus.setTextColor(ContextCompat.getColor(ctx, R.color.status_occupied));
            h.tvStatus.setBackgroundColor(ContextCompat.getColor(ctx, R.color.status_occupied_bg));
        }

        h.tvMeta.setText(h.tvMeta.getContext().getString(R.string.java_text_3, j.paperWidth, j.channel, FormatUtils.formatDateTime(j.updatedAtMs), (j.retryCount > 0 ? h.tvMeta.getContext().getString(R.string.java_retries, j.retryCount) : "")));

        if (j.lastError != null && !j.lastError.trim().isEmpty()) {
            h.tvError.setVisibility(View.VISIBLE);
            h.tvError.setText(j.lastError);
        } else {
            h.tvError.setVisibility(View.GONE);
        }

        h.btnPreview.setOnClickListener(v -> {
            if (listener != null) listener.onPreview(j);
        });
        h.btnRetry.setOnClickListener(v -> {
            if (listener != null) listener.onRetry(j);
        });
    }

    @Override
    public int getItemCount() {
        return jobs.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvTitle, tvStatus, tvMeta, tvError;
        final MaterialButton btnPreview, btnRetry;

        VH(@NonNull View v) {
            super(v);
            tvTitle = v.findViewById(R.id.tvPrintTitle);
            tvStatus = v.findViewById(R.id.tvPrintStatus);
            tvMeta = v.findViewById(R.id.tvPrintMeta);
            tvError = v.findViewById(R.id.tvPrintError);
            btnPreview = v.findViewById(R.id.btnPrintPreview);
            btnRetry = v.findViewById(R.id.btnPrintRetry);
        }
    }
}
