package com.derashanwari.counter.ui.activities;

import android.os.Bundle;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.RiderSummaryEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class OrderDetailActivity extends AppCompatActivity {

    public static final String EXTRA_ORDER_ID = "extra_order_id";

    private CounterRepository repo;
    private CounterOrderEntity currentOrder;
    private final List<RiderSummaryEntity> cachedRiders = new ArrayList<>();

    private TextView tvHeader;
    private TextView tvSyncBadge;
    private TextView tvOrderNumber;
    private TextView tvMeta;
    private TextView tvCustomer;
    private TextView tvRider;
    private TextView tvItems;
    private TextView tvTotals;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_order_detail);

        repo = CounterApp.getInstance().getRepository();
        String orderId = getIntent().getStringExtra(EXTRA_ORDER_ID);
        if (orderId == null || orderId.trim().isEmpty()) {
            finish();
            return;
        }

        tvHeader = findViewById(R.id.tvDetailHeader);
        tvSyncBadge = findViewById(R.id.tvDetailSyncBadge);
        tvOrderNumber = findViewById(R.id.tvDetailOrderNumber);
        tvMeta = findViewById(R.id.tvDetailMeta);
        tvCustomer = findViewById(R.id.tvDetailCustomer);
        tvRider = findViewById(R.id.tvDetailRider);
        tvItems = findViewById(R.id.tvDetailItems);
        tvTotals = findViewById(R.id.tvDetailTotals);

        findViewById(R.id.btnBackDetail).setOnClickListener(v -> finish());
        findViewById(R.id.btnStatusAccept).setOnClickListener(v -> updateStatus("accepted", null));
        findViewById(R.id.btnStatusPreparing).setOnClickListener(v -> updateStatus("preparing", null));
        findViewById(R.id.btnStatusReady).setOnClickListener(v -> updateStatus("ready", null));
        findViewById(R.id.btnMarkCompleted).setOnClickListener(v -> updateStatus("completed", "paid"));
        findViewById(R.id.btnAssignRider).setOnClickListener(v -> showRiderPickerDialog());
        findViewById(R.id.btnCancelOrder).setOnClickListener(v -> confirmCancelOrder());

        findViewById(R.id.btnPrintKot).setOnClickListener(v -> triggerPrint(EscPosFormatter.DOC_KITCHEN_TICKET, false));
        findViewById(R.id.btnPrintBill).setOnClickListener(v -> triggerPrint(EscPosFormatter.DOC_CUSTOMER_RECEIPT, false));
        findViewById(R.id.btnReprintBill).setOnClickListener(v -> triggerPrint(EscPosFormatter.DOC_REPRINT, true));

        repo.observeActiveRiders().observe(this, list -> {
            cachedRiders.clear();
            if (list != null) cachedRiders.addAll(list);
        });

        repo.observeOrderById(orderId).observe(this, order -> {
            currentOrder = order;
            if (order != null) renderOrder(order);
        });
    }

    private void renderOrder(CounterOrderEntity o) {
        tvHeader.setText((o.orderNumber != null ? o.orderNumber : tvHeader.getContext().getString(R.string.java_order)));
        tvSyncBadge.setText(FormatUtils.humanizeSyncState(this, o.syncState));
        tvOrderNumber.setText((o.tableLabel != null && !o.tableLabel.isEmpty() ? o.tableLabel + " • " : "") + o.orderNumber);

        String meta = (o.orderType != null ? o.orderType.toUpperCase(Locale.US) : "ORDER")
                + " • Status: " + FormatUtils.humanizeStatus(this, o.status)
                + " • Channel: " + (o.channel != null ? o.channel : "counter")
                + "\nTime: " + FormatUtils.formatDateTime(o.createdAtMs)
                + " • Rev " + Math.max(1, o.orderRevision);
        tvMeta.setText(meta);

        StringBuilder cust = new StringBuilder();
        cust.append("Customer: ").append(o.customerName != null && !o.customerName.isEmpty() ? o.customerName : "Walk-in");
        if (o.customerPhone != null && !o.customerPhone.isEmpty()) cust.append(" (").append(o.customerPhone).append(")");
        if (o.deliveryAddress != null && !o.deliveryAddress.isEmpty()) cust.append("\nAddress: ").append(o.deliveryAddress);
        if (o.notes != null && !o.notes.isEmpty()) cust.append("\nNotes: ").append(o.notes);
        tvCustomer.setText(cust.toString());

        if (o.riderName != null && !o.riderName.isEmpty()) {
            tvRider.setText(tvRider.getContext().getString(R.string.java_assigned_rider, o.riderName, (o.riderPhone != null && !o.riderPhone.isEmpty() ? " (" + o.riderPhone + ")" : "")));
        } else {
            tvRider.setText(R.string.java_assigned_rider_not_assigned);
        }

        tvItems.setText(formatItemsText(o.itemsJson));

        String totals = "Subtotal: " + FormatUtils.formatPkr(o.subtotalPkr)
                + (o.discountPkr > 0 ? "  |  Discount: -" + FormatUtils.formatPkr(o.discountPkr) : "")
                + (o.deliveryFeePkr > 0 ? "  |  Delivery: " + FormatUtils.formatPkr(o.deliveryFeePkr) : "")
                + "\nGrand Total: " + FormatUtils.formatPkr(o.totalPkr)
                + " (" + (o.paymentMethod != null ? o.paymentMethod.toUpperCase(Locale.US) : "CASH")
                + " / " + (o.paymentStatus != null ? o.paymentStatus.toUpperCase(Locale.US) : "UNPAID") + ")";
        tvTotals.setText(totals);
    }

    private String formatItemsText(String itemsJson) {
        StringBuilder sb = new StringBuilder();
        try {
            JSONArray arr = new JSONArray(itemsJson == null || itemsJson.isEmpty() ? "[]" : itemsJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) continue;
                int qty = Math.max(1, it.optInt("quantity", 1));
                String name = it.optString("name", "Item");
                String variant = it.optString("variant", "");
                double price = it.optDouble("price", 0);
                sb.append(qty).append("x ").append(name);
                if (!variant.isEmpty()) sb.append(" (").append(variant).append(")");
                sb.append("  —  ").append(FormatUtils.formatPkr(price * qty)).append('\n');
            }
        } catch (Exception e) {
            sb.append("Could not render item list.");
        }
        return sb.length() > 0 ? sb.toString().trim() : "No items";
    }

    private void updateStatus(String status, String paymentOverride) {
        if (currentOrder == null) return;
        repo.updateOrderStatusOfflineFirst(currentOrder.id, status, paymentOverride,
                (ok, updated, msg) -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    private void confirmCancelOrder() {
        if (currentOrder == null) return;
        new AlertDialog.Builder(this)
                .setTitle(R.string.dlg_cancel_order_q)
                .setMessage(getString(R.string.dlg_cancel_order_msg, currentOrder.orderNumber))
                .setPositiveButton(R.string.dlg_cancel_order, (d, w) -> updateStatus("cancelled", null))
                .setNegativeButton(R.string.dlg_keep, null)
                .show();
    }

    private void showRiderPickerDialog() {
        if (currentOrder == null) return;
        if (cachedRiders.isEmpty()) {
            Toast.makeText(this, R.string.java_no_active_riders_cached_yet_tap_sync_when, Toast.LENGTH_LONG).show();
            return;
        }
        String[] labels = new String[cachedRiders.size()];
        for (int i = 0; i < cachedRiders.size(); i++) {
            RiderSummaryEntity r = cachedRiders.get(i);
            labels[i] = r.name + (r.phone != null ? " (" + r.phone + ")" : "") + (r.online ? " [Online]" : " [Offline]");
        }
        new AlertDialog.Builder(this)
                .setTitle(R.string.dlg_assign_delivery_rider)
                .setItems(labels, (d, which) -> {
                    RiderSummaryEntity chosen = cachedRiders.get(which);
                    repo.assignRiderOfflineFirst(currentOrder.id, chosen,
                            (ok, updated, msg) -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
                })
                .setNegativeButton(R.string.dlg_close, null)
                .show();
    }

    private void triggerPrint(String docType, boolean isReprint) {
        if (currentOrder == null) return;
        repo.getPrinterManager().enqueueAndPrintOrder(this, currentOrder, docType, isReprint,
                (job, msg) -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }
}
