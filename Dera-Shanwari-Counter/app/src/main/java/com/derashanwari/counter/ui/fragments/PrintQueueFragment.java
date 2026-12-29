package com.derashanwari.counter.ui.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.PrintJobEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.printing.RawBtPrinterManager;
import com.derashanwari.counter.ui.adapters.PrintJobAdapter;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

/**
 * Persistent Local RawBT Print Queue & Diagnostics Screen.
 * Shows genuine RawBT installation status, Bluetooth readiness, test print,
 * plain-text ESC/POS slip preview, and honest status retry/reprint controls.
 */
public class PrintQueueFragment extends Fragment {

    private CounterRepository repo;
    private PrintJobAdapter adapter;
    private final List<PrintJobEntity> currentJobs = new ArrayList<>();

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_print_queue, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        TextView tvRawBt = view.findViewById(R.id.tvPrinterRawBtInstalled);
        TextView tvBt = view.findViewById(R.id.tvPrinterBtStatus);

        RawBtPrinterManager pm = repo.getPrinterManager();
        tvRawBt.setText(tvRawBt.getContext().getString(R.string.java_rawbt_app_ru_a402d_rawbtprinter, tvRawBt.getContext().getString((pm.isRawBtInstalled() ? R.string.java_installed_ready : R.string.java_not_installed_install_rawbt_from_play_store))));
        tvBt.setText(tvBt.getContext().getString(R.string.java_bluetooth_status_paper_mode, pm.getBluetoothStatusLabel(), repo.getPrefs().getPaperWidth(), repo.getPrefs().getPrinterChannel()));

        RecyclerView rv = view.findViewById(R.id.rvPrintJobs);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new PrintJobAdapter(new PrintJobAdapter.OnPrintJobActionListener() {
            @Override
            public void onPreview(PrintJobEntity job) {
                new AlertDialog.Builder(requireContext())
                        .setTitle(getString(R.string.dlg_receipt_preview, job.paperWidth))
                        .setMessage(job.plainText != null ? job.plainText : getString(R.string.dlg_empty))
                        .setPositiveButton(R.string.dlg_close, null)
                        .show();
            }

            @Override
            public void onRetry(PrintJobEntity job) {
                pm.retryPrintJob(requireContext(), job, (updated, msg) -> {
                    if (getContext() != null) Toast.makeText(getContext(), msg, Toast.LENGTH_LONG).show();
                });
            }
        });
        rv.setAdapter(adapter);

        view.findViewById(R.id.btnPrintTestSlip).setOnClickListener(v -> sendTestPrint());
        view.findViewById(R.id.btnRetryAllPrints).setOnClickListener(v -> retryAllFailedJobs());

        repo.observePrintJobs().observe(getViewLifecycleOwner(), jobs -> {
            currentJobs.clear();
            if (jobs != null) currentJobs.addAll(jobs);
            adapter.submitList(currentJobs);
        });
    }

    private void sendTestPrint() {
        CounterOrderEntity sample = new CounterOrderEntity();
        sample.id = "test-" + FormatUtils.newUuid();
        sample.orderNumber = "TEST-PRN";
        sample.orderType = "takeaway";
        sample.customerName = "Counter Printer Check";
        sample.paymentMethod = "cash";
        sample.paymentStatus = "paid";
        sample.subtotalPkr = 0;
        sample.totalPkr = 0;
        sample.orderRevision = 1;
        sample.itemsJson = "[{\"name\":\"RawBT Printer Test OK\",\"quantity\":1,\"price\":0,\"lineTotal\":0}]";
        sample.createdAtMs = System.currentTimeMillis();

        repo.getPrinterManager().enqueueAndPrintOrder(
                requireContext(),
                sample,
                EscPosFormatter.DOC_COUNTER_POS,
                true,
                (job, msg) -> {
                    if (getContext() != null) Toast.makeText(getContext(), msg, Toast.LENGTH_LONG).show();
                }
        );
    }

    private void retryAllFailedJobs() {
        int triggered = 0;
        for (PrintJobEntity j : currentJobs) {
            if (RawBtPrinterManager.STATUS_FAILED.equals(j.status)
                    || RawBtPrinterManager.STATUS_NEEDS_MANUAL_RETRY.equals(j.status)
                    || RawBtPrinterManager.STATUS_PENDING.equals(j.status)) {
                repo.getPrinterManager().retryPrintJob(requireContext(), j, null);
                triggered++;
            }
        }
        Toast.makeText(requireContext(), (triggered > 0 ? requireContext().getString(R.string.java_retrying_queued_print_job_s, triggered) : requireContext().getString(R.string.java_no_failed_print_jobs_to_retry)), Toast.LENGTH_SHORT).show();
    }
}
