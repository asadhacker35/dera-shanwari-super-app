package com.derashanwari.waiter.ui.fragments;

import android.graphics.Typeface;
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

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.PrintJobEntity;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.printing.RawBtPrinterManager;
import com.derashanwari.waiter.ui.adapters.PrintJobAdapter;
import com.derashanwari.waiter.utils.EscPosFormatter;
import com.derashanwari.waiter.utils.FormatUtils;

public class PrintQueueFragment extends Fragment {

    private WaiterRepository repository;
    private RawBtPrinterManager printerManager;
    private PrintJobAdapter adapter;
    private TextView tvRawBtStatus, tvBluetoothStatus, tvEmpty;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_print_queue, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View v, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(v, savedInstanceState);
        repository = WaiterApp.getInstance().getRepository();
        printerManager = repository.getPrinterManager();

        tvRawBtStatus = v.findViewById(R.id.tvRawBtStatus);
        tvBluetoothStatus = v.findViewById(R.id.tvBluetoothStatus);
        tvEmpty = v.findViewById(R.id.tvEmptyPrintQueue);

        refreshPrinterDiagnostics();

        v.findViewById(R.id.btnTestPrintKot).setOnClickListener(btn -> runTestPrint());

        RecyclerView rv = v.findViewById(R.id.rvPrintJobs);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new PrintJobAdapter(new PrintJobAdapter.OnPrintJobActionListener() {
            @Override
            public void onPreview(PrintJobEntity job) {
                showTicketPreview(job);
            }

            @Override
            public void onRetry(PrintJobEntity job) {
                printerManager.retryPrintJob(job, (dispatched, status, msg, updated) ->
                        Toast.makeText(requireContext(), msg, Toast.LENGTH_LONG).show());
            }
        });
        rv.setAdapter(adapter);

        repository.observePrintJobs().observe(getViewLifecycleOwner(), jobs -> {
            // Purani table_bill job list mein bhi nahi dikhegi, View Bill Waiter par band hai.
            java.util.List<PrintJobEntity> kitchenOnly = new java.util.ArrayList<>();
            if (jobs != null) {
                for (PrintJobEntity job : jobs) {
                    if (EscPosFormatter.isKitchenDocument(job.documentType)) kitchenOnly.add(job);
                }
            }
            adapter.submitList(kitchenOnly);
            tvEmpty.setVisibility(kitchenOnly.isEmpty() ? View.VISIBLE : View.GONE);
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        refreshPrinterDiagnostics();
    }

    private void refreshPrinterDiagnostics() {
        boolean installed = printerManager.isRawBtInstalled();
        tvRawBtStatus.setText((installed ? R.string.java_rawbt_installed_ready_for_100_offline_printing : R.string.java_rawbt_not_installed_ru_a402d_rawbtprinter_orders_remain));
        tvBluetoothStatus.setText(tvBluetoothStatus.getContext().getString(R.string.java_width, printerManager.getBluetoothStatusLabel(), repository.getPrefs().getPaperWidth()));
    }

    private void runTestPrint() {
        EscPosFormatter.WaiterSlipData slip = new EscPosFormatter.WaiterSlipData();
        slip.orderNumber = "TEST-KOT";
        slip.tableLabel = "Table Test";
        slip.guestCount = 2;
        slip.waiterName = "Waiter Test";
        slip.spiceLevel = "Medium";
        slip.notes = "Offline RawBT thermal test slip";
        slip.formattedTime = FormatUtils.formatDateTime(System.currentTimeMillis());
        slip.itemsJson = "[{\"name\":\"Mutton Karahi\",\"variant\":\"Half\",\"quantity\":1,\"notes\":\"Less oil\"},{\"name\":\"Roghni Naan\",\"quantity\":4}]";

        printerManager.enqueueAndPrint(
                "test-kot", null, "TEST-KOT", 1,
                EscPosFormatter.DOC_KITCHEN_TICKET, slip, true,
                (dispatched, status, msg, job) -> Toast.makeText(requireContext(), msg, Toast.LENGTH_LONG).show()
        );
    }

    private void showTicketPreview(PrintJobEntity job) {
        if (!EscPosFormatter.isKitchenDocument(job.documentType)) {
            Toast.makeText(requireContext(), R.string.java_print_bill_view_bill_is_counter_admin_only, Toast.LENGTH_LONG).show();
            return;
        }
        TextView tv = new TextView(requireContext());
        tv.setTypeface(Typeface.MONOSPACE);
        tv.setTextSize(12f);
        tv.setPadding(32, 24, 32, 24);
        tv.setText((job.plainText == null ? tv.getContext().getString(R.string.java_empty_ticket) : job.plainText));
        new AlertDialog.Builder(requireContext())
                .setTitle(getString(R.string.dlg_ticket_preview, job.paperWidth))
                .setView(tv)
                .setPositiveButton(R.string.dlg_close, null)
                .show();
    }
}
