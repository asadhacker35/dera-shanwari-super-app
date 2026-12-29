package com.derashanwari.counter.ui.adapters;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.PrintJobEntity;
import com.derashanwari.counter.printing.RawBtPrinterManager;
import com.derashanwari.counter.utils.FormatUtils;
import com.google.android.material.button.MaterialButton;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class PrintJobAdapter extends RecyclerView.Adapter<PrintJobAdapter.VH> {

    public interface OnPrintJobActionListener {
        void onPreview(PrintJobEntity job);
        void onRetry(PrintJobEntity job);
    }

    private final List<PrintJobEntity> jobs = new ArrayList<>();
    private final OnPrintJobActionListener listener;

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
    public void onBindViewHolder(@NonNull VH holder, int position) {
        PrintJobEntity j = jobs.get(position);
        String docLabel = j.documentType != null ? j.documentType.replace('_', ' ').toUpperCase(Locale.US) : "RECEIPT";
        holder.tvTitle.setText(holder.tvTitle.getContext().getString(R.string.java_text, (j.orderNumber != null ? j.orderNumber : holder.tvTitle.getContext().getString(R.string.java_test_print)), docLabel));
        holder.tvStatus.setText(FormatUtils.humanizePrintStatus(holder.tvStatus.getContext(), j.status));

        int colorRes = R.color.status_pending;
        if (RawBtPrinterManager.STATUS_COMPLETED.equals(j.status) || RawBtPrinterManager.STATUS_SUBMITTED_TO_RAWBT.equals(j.status)) {
            colorRes = R.color.status_online;
        } else if (RawBtPrinterManager.STATUS_FAILED.equals(j.status) || RawBtPrinterManager.STATUS_NEEDS_MANUAL_RETRY.equals(j.status)) {
            colorRes = R.color.status_offline;
        }
        holder.tvStatus.setTextColor(ContextCompat.getColor(holder.itemView.getContext(), colorRes));

        String detail = FormatUtils.formatDateTime(j.createdAtMs)
                + " • " + (j.paperWidth != null ? j.paperWidth : "58mm")
                + " • Retries: " + j.retryCount;
        if (j.lastError != null && !j.lastError.isEmpty()) {
            detail += "\n" + j.lastError;
        }
        holder.tvDetail.setText(detail);

        holder.btnPreview.setOnClickListener(v -> {
            if (listener != null) listener.onPreview(j);
        });
        holder.btnRetry.setOnClickListener(v -> {
            if (listener != null) listener.onRetry(j);
        });
    }

    @Override
    public int getItemCount() {
        return jobs.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvTitle;
        final TextView tvStatus;
        final TextView tvDetail;
        final MaterialButton btnPreview;
        final MaterialButton btnRetry;

        VH(@NonNull View itemView) {
            super(itemView);
            tvTitle = itemView.findViewById(R.id.tvPrintJobTitle);
            tvStatus = itemView.findViewById(R.id.tvPrintJobStatus);
            tvDetail = itemView.findViewById(R.id.tvPrintJobDetail);
            btnPreview = itemView.findViewById(R.id.btnPrintJobPreview);
            btnRetry = itemView.findViewById(R.id.btnPrintJobRetry);
        }
    }
}
