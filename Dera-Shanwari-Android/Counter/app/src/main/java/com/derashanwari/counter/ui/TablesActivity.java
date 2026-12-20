package com.derashanwari.counter.ui;

import android.app.AlertDialog;
import android.os.Bundle;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.recyclerview.widget.GridLayoutManager;

import com.derashanwari.counter.adapters.TableGridAdapter;
import com.derashanwari.counter.auth.DeviceAuthorizationManager;
import com.derashanwari.counter.databinding.ActivityTablesBinding;
import com.derashanwari.counter.models.OrderModel;
import com.derashanwari.counter.models.TableModel;
import com.derashanwari.counter.printing.RawBtPrinterService;
import com.derashanwari.counter.repository.CounterRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class TablesActivity extends AppCompatActivity {

    private ActivityTablesBinding binding;
    private CounterRepository repository;
    private DeviceAuthorizationManager deviceAuth;
    private TableGridAdapter adapter;
    private ListenerRegistration tableListener;
    private ListenerRegistration orderListener;

    private List<TableModel> tables = new ArrayList<>();
    private final Map<String, OrderModel> activeTableOrders = new HashMap<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityTablesBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        repository = new CounterRepository();
        deviceAuth = new DeviceAuthorizationManager(this);

        binding.btnBackTables.setOnClickListener(v -> finish());

        adapter = new TableGridAdapter(this::showTableActions);
        binding.rvTablesGrid.setLayoutManager(new GridLayoutManager(this, 3));
        binding.rvTablesGrid.setAdapter(adapter);

        tableListener = repository.listenTables(new CounterRepository.DataCallback<TableModel>() {
            @Override public void onData(List<TableModel> items) { tables = items; render(); }
            @Override public void onError(Exception e) {}
        });

        orderListener = repository.listenOrders(new CounterRepository.DataCallback<OrderModel>() {
            @Override
            public void onData(List<OrderModel> items) {
                activeTableOrders.clear();
                for (OrderModel o : items) {
                    if (o.isTableOrder() && !"completed".equals(o.status) && !"cancelled".equals(o.status) && o.tableId != null) {
                        activeTableOrders.put(o.tableId, o);
                    }
                }
                render();
            }

            @Override public void onError(Exception e) {}
        });
    }

    private void render() {
        int occ = 0;
        for (TableModel t : tables) {
            if (t.isOccupied() || activeTableOrders.containsKey(t.id)) occ++;
        }
        binding.tvTablesCount.setText(occ + " / " + tables.size() + " occupied");
        adapter.submitData(tables, activeTableOrders);
    }

    private void showTableActions(TableModel table, OrderModel activeOrder) {
        if (activeOrder == null && !table.isOccupied()) {
            Toast.makeText(this, table.label + " is free — select it on Counter POS to place an order.", Toast.LENGTH_SHORT).show();
            return;
        }
        String title = table.label + (activeOrder != null ? String.format(Locale.US, " · Rs. %,.0f", activeOrder.totalPkr) : "");
        String[] actions = {"Print Kitchen Ticket (KOT)", "Print Customer Bill", "Collect Cash & Free Table", "Bump Incomplete"};
        new AlertDialog.Builder(this)
                .setTitle(title)
                .setItems(actions, (d, idx) -> {
                    if (idx == 0 && activeOrder != null) {
                        RawBtPrinterService.printKitchenTicket(this, activeOrder.orderNumber, table.label, activeOrder.items, deviceAuth.getPaperWidthMm());
                    } else if (idx == 1 && activeOrder != null) {
                        RawBtPrinterService.printCustomerBill(this, activeOrder, deviceAuth.getPaperWidthMm());
                    } else if (idx == 2) {
                        repository.settleAndFreeTable(table, activeOrder)
                                .addOnSuccessListener(v -> Toast.makeText(this, table.label + " settled & freed", Toast.LENGTH_SHORT).show());
                    } else if (idx == 3 && activeOrder != null) {
                        repository.bumpOrderIncomplete(activeOrder.id, "Bumped from Counter Tables", table.id)
                                .addOnSuccessListener(v -> Toast.makeText(this, table.label + " bumped", Toast.LENGTH_SHORT).show());
                    }
                })
                .setNegativeButton("Close", null)
                .show();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (tableListener != null) tableListener.remove();
        if (orderListener != null) orderListener.remove();
    }
}
