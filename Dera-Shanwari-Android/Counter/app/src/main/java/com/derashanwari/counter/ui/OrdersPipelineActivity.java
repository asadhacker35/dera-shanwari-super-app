package com.derashanwari.counter.ui;

import android.app.AlertDialog;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.derashanwari.counter.R;
import com.derashanwari.counter.adapters.CounterOrderAdapter;
import com.derashanwari.counter.auth.DeviceAuthorizationManager;
import com.derashanwari.counter.databinding.ActivityOrdersPipelineBinding;
import com.derashanwari.counter.models.OrderModel;
import com.derashanwari.counter.models.RiderModel;
import com.derashanwari.counter.printing.RawBtPrinterService;
import com.derashanwari.counter.repository.CounterRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class OrdersPipelineActivity extends AppCompatActivity {

    private static final String[] TABS = {"New", "Preparing", "Ready", "On Way", "COD Collect", "Completed", "Sales History"};

    private ActivityOrdersPipelineBinding binding;
    private CounterRepository repository;
    private DeviceAuthorizationManager deviceAuth;
    private CounterOrderAdapter adapter;
    private ListenerRegistration orderListener;
    private ListenerRegistration riderListener;

    private List<OrderModel> nonTableOrders = new ArrayList<>();
    private List<RiderModel> riders = new ArrayList<>();
    private String selectedTab = "New";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityOrdersPipelineBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        repository = new CounterRepository();
        deviceAuth = new DeviceAuthorizationManager(this);

        binding.btnBackOrders.setOnClickListener(v -> finish());

        adapter = new CounterOrderAdapter(new CounterOrderAdapter.Listener() {
            @Override
            public void onPrimaryAction(OrderModel order) {
                handlePrimaryAction(order);
            }

            @Override
            public void onPrintAction(OrderModel order) {
                boolean ok = RawBtPrinterService.printCustomerBill(OrdersPipelineActivity.this, order, deviceAuth.getPaperWidthMm());
                Toast.makeText(OrdersPipelineActivity.this, ok ? "Bill sent to RawBT" : "Install RawBT printer app", Toast.LENGTH_SHORT).show();
            }

            @Override
            public void onLongPressReject(OrderModel order) {
                if ("completed".equals(order.status) || "cancelled".equals(order.status)) return;
                new AlertDialog.Builder(OrdersPipelineActivity.this)
                        .setTitle("Reject Order #" + order.orderNumber + "?")
                        .setMessage("This will cancel the online/counter order.")
                        .setPositiveButton("Reject Order", (d, w) ->
                                repository.rejectOrder(order.id, "Rejected by Counter"))
                        .setNegativeButton("Keep", null)
                        .show();
            }
        });

        binding.rvPipelineOrders.setLayoutManager(new LinearLayoutManager(this));
        binding.rvPipelineOrders.setAdapter(adapter);
        buildTabs();

        orderListener = repository.listenOrders(new CounterRepository.DataCallback<OrderModel>() {
            @Override
            public void onData(List<OrderModel> items) {
                nonTableOrders = new ArrayList<>();
                for (OrderModel o : items) {
                    // Strict isolation: Dine-In Table orders stay ONLY in TablesActivity
                    if (!o.isTableOrder()) {
                        nonTableOrders.add(o);
                    }
                }
                renderTab();
            }

            @Override
            public void onError(Exception e) {}
        });

        riderListener = repository.listenRiders(new CounterRepository.DataCallback<RiderModel>() {
            @Override public void onData(List<RiderModel> items) { riders = items; }
            @Override public void onError(Exception e) {}
        });
    }

    private void buildTabs() {
        binding.llPipelineTabs.removeAllViews();
        for (String t : TABS) {
            TextView tv = new TextView(this);
            tv.setText(t);
            tv.setTextSize(12f);
            tv.setPadding(24, 14, 24, 14);
            boolean active = t.equals(selectedTab);
            tv.setBackgroundResource(active ? R.drawable.bg_pill_orange : R.drawable.bg_btn_surface);
            tv.setTextColor(ContextCompat.getColor(this, active ? R.color.white : R.color.pos_muted));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMarginEnd(12);
            tv.setLayoutParams(lp);
            tv.setOnClickListener(v -> {
                selectedTab = t;
                buildTabs();
                renderTab();
            });
            binding.llPipelineTabs.addView(tv);
        }
    }

    private void renderTab() {
        List<OrderModel> filtered = new ArrayList<>();
        double salesTotal = 0;

        for (OrderModel o : nonTableOrders) {
            if ("New".equals(selectedTab) && "pending".equals(o.status)) filtered.add(o);
            else if ("Preparing".equals(selectedTab) && ("accepted".equals(o.status) || "preparing".equals(o.status))) filtered.add(o);
            else if ("Ready".equals(selectedTab) && "ready".equals(o.status)) filtered.add(o);
            else if ("On Way".equals(selectedTab) && "dispatched".equals(o.status)) filtered.add(o);
            else if ("COD Collect".equals(selectedTab) && ("delivered".equals(o.status) || ("dispatched".equals(o.status) && "cod".equalsIgnoreCase(o.paymentMethod)))) filtered.add(o);
            else if ("Completed".equals(selectedTab) && ("completed".equals(o.status) || "cancelled".equals(o.status))) filtered.add(o);
            else if ("Sales History".equals(selectedTab) && "completed".equals(o.status)) {
                filtered.add(o);
                salesTotal += o.totalPkr;
            }
        }

        if ("Sales History".equals(selectedTab)) {
            binding.tvSalesSummary.setVisibility(View.VISIBLE);
            binding.tvSalesSummary.setText(String.format(Locale.US, "Completed Sales: %d orders · Total Rs. %,.0f", filtered.size(), salesTotal));
        } else {
            binding.tvSalesSummary.setVisibility(View.GONE);
        }

        adapter.submitList(filtered);
        binding.tvPipelineEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void handlePrimaryAction(OrderModel o) {
        if ("pending".equals(o.status)) {
            RawBtPrinterService.printKitchenTicket(this, o.orderNumber, o.orderType.toUpperCase(Locale.US), o.items, deviceAuth.getPaperWidthMm());
            repository.acceptOrderAndPrintMeta(o.id);
        } else if ("accepted".equals(o.status) || "preparing".equals(o.status)) {
            repository.markOrderReady(o.id);
        } else if ("ready".equals(o.status)) {
            if ("delivery".equals(o.orderType)) {
                promptAssignRider(o);
            } else {
                repository.collectCodAndComplete(o.id, o.totalPkr);
            }
        } else if ("dispatched".equals(o.status) || "delivered".equals(o.status)) {
            repository.collectCodAndComplete(o.id, o.totalPkr);
        }
    }

    private void promptAssignRider(OrderModel o) {
        if (riders.isEmpty()) {
            Toast.makeText(this, "No riders available in Firestore", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] names = new String[riders.size()];
        for (int i = 0; i < riders.size(); i++) {
            names[i] = riders.get(i).name + " (" + riders.get(i).availability + ")";
        }
        new AlertDialog.Builder(this)
                .setTitle("Assign Rider for #" + o.orderNumber)
                .setItems(names, (d, idx) -> repository.assignRider(o, riders.get(idx))
                        .addOnSuccessListener(v -> Toast.makeText(this, "Assigned " + riders.get(idx).name, Toast.LENGTH_SHORT).show()))
                .setNegativeButton("Cancel", null)
                .show();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (orderListener != null) orderListener.remove();
        if (riderListener != null) riderListener.remove();
    }
}
