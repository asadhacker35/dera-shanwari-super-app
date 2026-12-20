package com.derashanwari.waiter.ui;

import android.app.AlertDialog;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.adapters.WaiterMenuAdapter;
import com.derashanwari.waiter.adapters.WaiterOrderAdapter;
import com.derashanwari.waiter.adapters.WaiterTableAdapter;
import com.derashanwari.waiter.auth.DeviceAuthorizationManager;
import com.derashanwari.waiter.databinding.ActivityMainBinding;
import com.derashanwari.waiter.models.MenuItemModel;
import com.derashanwari.waiter.models.OrderItemModel;
import com.derashanwari.waiter.models.OrderModel;
import com.derashanwari.waiter.models.TableModel;
import com.derashanwari.waiter.offline.OfflineOrderDatabase;
import com.derashanwari.waiter.printing.RawBtKitchenPrinter;
import com.derashanwari.waiter.repository.WaiterRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends AppCompatActivity {

    private static final String[] CATEGORIES = {"All", "Pakistani Food", "BBQ", "Fast Food", "Tandoor", "Bar Food"};

    private ActivityMainBinding binding;
    private WaiterRepository repository;
    private DeviceAuthorizationManager deviceAuth;
    private OfflineOrderDatabase offlineDb;

    private WaiterTableAdapter tableAdapter;
    private WaiterMenuAdapter menuAdapter;
    private WaiterOrderAdapter orderAdapter;
    private final List<ListenerRegistration> listeners = new ArrayList<>();

    private List<TableModel> tables = new ArrayList<>();
    private List<MenuItemModel> menuItems = new ArrayList<>();
    private List<OrderModel> allOrders = new ArrayList<>();
    private final Map<String, OrderItemModel> cart = new LinkedHashMap<>();

    private TableModel selectedTable;
    private String selectedCategory = "All";
    private String searchQuery = "";
    private boolean canReleaseTables = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        repository = new WaiterRepository();
        deviceAuth = new DeviceAuthorizationManager(this);
        offlineDb = new OfflineOrderDatabase(this);

        setupSwitcher();
        setupRecyclerViews();
        buildCategoryChips();
        setupActions();

        // Direct dashboard launch — silent private device authorization (no Google Sign-In wall)
        deviceAuth.verifyOrRegisterDevice((authorized, releaseAllowed, deviceId, msg) -> {
            canReleaseTables = releaseAllowed;
            if (authorized) {
                binding.tvOfflineBanner.setVisibility(View.GONE);
                binding.tvWaiterStatus.setText("Authorized · Live Sync");
                binding.tvWaiterStatus.setTextColor(ContextCompat.getColor(this, R.color.waiter_emerald));
            } else {
                binding.tvOfflineBanner.setVisibility(View.VISIBLE);
                binding.tvOfflineBanner.setText(msg);
                binding.tvWaiterStatus.setText("Offline / Pending Device");
                binding.tvWaiterStatus.setTextColor(ContextCompat.getColor(this, R.color.waiter_amber));
            }
            syncPendingOfflineOrders();
        });

        attachListeners();
        refreshOfflineBadge();
    }

    private void setupSwitcher() {
        binding.btnTabMenu.setOnClickListener(v -> showMode(true));
        binding.btnTabOrders.setOnClickListener(v -> showMode(false));
    }

    private void showMode(boolean menuMode) {
        binding.llModeMenu.setVisibility(menuMode ? View.VISIBLE : View.GONE);
        binding.llWaiterCartBar.setVisibility(menuMode ? View.VISIBLE : View.GONE);
        binding.llModeOrders.setVisibility(menuMode ? View.GONE : View.VISIBLE);

        if (menuMode) {
            binding.btnTabMenu.setBackgroundResource(R.drawable.bg_btn_cyan);
            binding.btnTabMenu.setTextColor(ContextCompat.getColor(this, R.color.waiter_cyan_text));
            binding.btnTabOrders.setBackground(null);
            binding.btnTabOrders.setTextColor(ContextCompat.getColor(this, R.color.waiter_muted));
        } else {
            binding.btnTabOrders.setBackgroundResource(R.drawable.bg_btn_cyan);
            binding.btnTabOrders.setTextColor(ContextCompat.getColor(this, R.color.waiter_cyan_text));
            binding.btnTabMenu.setBackground(null);
            binding.btnTabMenu.setTextColor(ContextCompat.getColor(this, R.color.waiter_muted));
        }
    }

    private void setupRecyclerViews() {
        tableAdapter = new WaiterTableAdapter(t -> {
            selectedTable = t;
            binding.tvSelectedTableLabel.setText("Selected Table: " + t.label + " (" + t.floor + ")" + (t.isOccupied() ? " · Add-on mode" : " · New order"));
            tableAdapter.submitData(tables, t.id);
        });
        binding.rvTablesStrip.setLayoutManager(new LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false));
        binding.rvTablesStrip.setAdapter(tableAdapter);

        menuAdapter = new WaiterMenuAdapter(item -> {
            OrderItemModel ex = cart.get(item.id);
            if (ex == null) {
                cart.put(item.id, new OrderItemModel(item.id, item.name, 1, item.pricePkr));
            } else {
                ex.quantity += 1;
            }
            renderCart();
            renderMenu();
        });
        binding.rvWaiterMenu.setLayoutManager(new GridLayoutManager(this, 2));
        binding.rvWaiterMenu.setAdapter(menuAdapter);

        orderAdapter = new WaiterOrderAdapter(new WaiterOrderAdapter.Listener() {
            @Override
            public void onAddMoreItems(OrderModel order) {
                for (TableModel t : tables) {
                    if (t.id.equals(order.tableId)) {
                        selectedTable = t;
                        binding.tvSelectedTableLabel.setText("Add-on Items for Table: " + t.label);
                        tableAdapter.submitData(tables, t.id);
                        break;
                    }
                }
                showMode(true);
            }

            @Override
            public void onTransferTable(OrderModel order) {
                promptTableTransfer(order);
            }

            @Override
            public void onMarkServed(OrderModel order) {
                repository.markOrderServed(order.id)
                        .addOnSuccessListener(v -> Toast.makeText(MainActivity.this, "Marked served", Toast.LENGTH_SHORT).show());
            }
        });
        binding.rvWaiterOrders.setLayoutManager(new LinearLayoutManager(this));
        binding.rvWaiterOrders.setAdapter(orderAdapter);
    }

    private void buildCategoryChips() {
        binding.llWaiterCategories.removeAllViews();
        for (String cat : CATEGORIES) {
            TextView tv = new TextView(this);
            tv.setText(cat);
            tv.setTextSize(12f);
            tv.setPadding(24, 14, 24, 14);
            boolean active = cat.equals(selectedCategory);
            tv.setBackgroundResource(active ? R.drawable.bg_btn_cyan : R.drawable.bg_btn_surface);
            tv.setTextColor(ContextCompat.getColor(this, active ? R.color.waiter_cyan_text : R.color.waiter_muted));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMarginEnd(12);
            tv.setLayoutParams(lp);
            tv.setOnClickListener(v -> {
                selectedCategory = cat;
                buildCategoryChips();
                renderMenu();
            });
            binding.llWaiterCategories.addView(tv);
        }
    }

    private void setupActions() {
        binding.etWaiterSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                searchQuery = s != null ? s.toString().trim().toLowerCase(Locale.US) : "";
                renderMenu();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        binding.btnWaiterClear.setOnClickListener(v -> {
            cart.clear();
            renderCart();
            renderMenu();
        });

        binding.btnWaiterKot.setOnClickListener(v -> {
            if (cart.isEmpty() || selectedTable == null) {
                Toast.makeText(this, "Select a table and items first", Toast.LENGTH_SHORT).show();
                return;
            }
            boolean ok = RawBtKitchenPrinter.printKot(this, "KOT", selectedTable.label, new ArrayList<>(cart.values()));
            Toast.makeText(this, ok ? "KOT sent to RawBT" : "Install RawBT for kitchen printing", Toast.LENGTH_SHORT).show();
        });

        binding.btnWaiterSubmit.setOnClickListener(v -> submitWaiterOrder());
        binding.btnSyncQueue.setOnClickListener(v -> syncPendingOfflineOrders());
        binding.btnWaiterHistory.setOnClickListener(v -> showSalesHistoryDialog());
    }

    private void submitWaiterOrder() {
        if (selectedTable == null) {
            Toast.makeText(this, "Please select a table first", Toast.LENGTH_SHORT).show();
            return;
        }
        if (cart.isEmpty()) {
            Toast.makeText(this, "Add menu items before sending", Toast.LENGTH_SHORT).show();
            return;
        }
        OrderModel activeOrder = findActiveOrderForTable(selectedTable.id);
        String orderId = "wtr_" + System.currentTimeMillis();
        String orderNum = "W-" + (System.currentTimeMillis() % 100000);
        List<OrderItemModel> items = new ArrayList<>(cart.values());
        double total = computeCartTotal();

        RawBtKitchenPrinter.printKot(this, activeOrder != null ? activeOrder.orderNumber : orderNum, selectedTable.label, items);

        repository.submitOrAppendTableOrder(orderId, orderNum, selectedTable, activeOrder, items, deviceAuth.getOrCreateDeviceId())
                .addOnSuccessListener(v -> {
                    Toast.makeText(this, activeOrder != null ? "Add-on items sent to Counter!" : "Table order #" + orderNum + " sent!", Toast.LENGTH_SHORT).show();
                    cart.clear();
                    renderCart();
                    renderMenu();
                })
                .addOnFailureListener(e -> {
                    offlineDb.enqueue(orderId, orderNum, selectedTable.id, selectedTable.label, total, items);
                    refreshOfflineBadge();
                    Toast.makeText(this, "Offline — queued locally & will auto-sync to Counter", Toast.LENGTH_LONG).show();
                    cart.clear();
                    renderCart();
                    renderMenu();
                });
    }

    private void syncPendingOfflineOrders() {
        List<OfflineOrderDatabase.PendingWaiterOrder> pending = offlineDb.getAllPending();
        if (pending.isEmpty()) {
            refreshOfflineBadge();
            return;
        }
        for (OfflineOrderDatabase.PendingWaiterOrder p : pending) {
            TableModel tm = new TableModel();
            tm.id = p.tableId;
            tm.label = p.tableLabel;
            repository.submitOrAppendTableOrder(p.orderId, p.orderNumber, tm, null, p.items, deviceAuth.getOrCreateDeviceId())
                    .addOnSuccessListener(v -> {
                        offlineDb.deleteRow(p.rowId);
                        refreshOfflineBadge();
                    });
        }
    }

    private void refreshOfflineBadge() {
        int c = offlineDb.count();
        binding.btnSyncQueue.setVisibility(c > 0 ? View.VISIBLE : View.GONE);
        binding.btnSyncQueue.setText("Sync (" + c + ")");
    }

    private void promptTableTransfer(OrderModel order) {
        List<TableModel> freeTables = new ArrayList<>();
        List<String> labels = new ArrayList<>();
        for (TableModel t : tables) {
            if (!t.isOccupied()) {
                freeTables.add(t);
                labels.add(t.label + " (" + t.floor + ")");
            }
        }
        if (freeTables.isEmpty()) {
            Toast.makeText(this, "No free tables available for transfer", Toast.LENGTH_SHORT).show();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Transfer " + order.tableLabel + " to:")
                .setItems(labels.toArray(new String[0]), (d, idx) ->
                        repository.transferOrderTable(order, freeTables.get(idx))
                                .addOnSuccessListener(v -> Toast.makeText(this, "Transferred to " + freeTables.get(idx).label, Toast.LENGTH_SHORT).show()))
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void showSalesHistoryDialog() {
        int completedCount = 0;
        double totalSales = 0;
        StringBuilder details = new StringBuilder();
        for (OrderModel o : allOrders) {
            if ("dine_in".equalsIgnoreCase(o.orderType) && "completed".equals(o.status)) {
                completedCount++;
                totalSales += o.totalPkr;
                if (completedCount <= 12) {
                    details.append("#").append(o.orderNumber)
                            .append(" · ").append(o.tableLabel != null ? o.tableLabel : "Table")
                            .append(" · Rs. ").append(String.format(Locale.US, "%,.0f", o.totalPkr))
                            .append("\n");
                }
            }
        }
        String summary = String.format(Locale.US, "Completed Table Orders: %d\nTotal Sales: Rs. %,.0f\n\n%s",
                completedCount, totalSales, details.length() > 0 ? details.toString() : "No completed table orders yet.");

        new AlertDialog.Builder(this)
                .setTitle("Waiter Order & Sales History")
                .setMessage(summary)
                .setPositiveButton("Close", null)
                .show();
    }

    private void attachListeners() {
        listeners.add(repository.listenTables(new WaiterRepository.DataCallback<TableModel>() {
            @Override
            public void onData(List<TableModel> items) {
                tables = items;
                if (selectedTable == null && !tables.isEmpty()) {
                    selectedTable = tables.get(0);
                    binding.tvSelectedTableLabel.setText("Selected Table: " + selectedTable.label + " (" + selectedTable.floor + ")");
                }
                tableAdapter.submitData(tables, selectedTable != null ? selectedTable.id : null);
            }
            @Override public void onError(Exception e) {}
        }));

        listeners.add(repository.listenMenu(new WaiterRepository.DataCallback<MenuItemModel>() {
            @Override public void onData(List<MenuItemModel> items) { menuItems = items; renderMenu(); }
            @Override public void onError(Exception e) {}
        }));

        listeners.add(repository.listenOrders(new WaiterRepository.DataCallback<OrderModel>() {
            @Override
            public void onData(List<OrderModel> items) {
                allOrders = items;
                List<OrderModel> active = new ArrayList<>();
                for (OrderModel o : items) {
                    if (o.isActiveDineIn()) active.add(o);
                }
                binding.btnTabOrders.setText("Orders (" + active.size() + ")");
                orderAdapter.submitList(active);
                binding.tvWaiterOrdersEmpty.setVisibility(active.isEmpty() ? View.VISIBLE : View.GONE);
            }
            @Override public void onError(Exception e) {}
        }));
    }

    private OrderModel findActiveOrderForTable(String tableId) {
        for (OrderModel o : allOrders) {
            if (o.isActiveDineIn() && tableId.equals(o.tableId)) return o;
        }
        return null;
    }

    private void renderMenu() {
        List<MenuItemModel> filtered = new ArrayList<>();
        for (MenuItemModel m : menuItems) {
            if (!"All".equals(selectedCategory) && !selectedCategory.equalsIgnoreCase(m.category)) continue;
            if (!searchQuery.isEmpty() && !m.name.toLowerCase(Locale.US).contains(searchQuery)) continue;
            filtered.add(m);
        }
        Map<String, Integer> q = new HashMap<>();
        for (OrderItemModel it : cart.values()) q.put(it.itemId, it.quantity);
        menuAdapter.submitData(filtered, q);
    }

    private void renderCart() {
        int count = 0;
        for (OrderItemModel it : cart.values()) count += it.quantity;
        binding.tvWaiterCartInfo.setText(count == 0 ? "No items selected" : count + " dish(es) ready");
        binding.tvWaiterCartTotal.setText(String.format(Locale.US, "Rs. %,.0f", computeCartTotal()));
    }

    private double computeCartTotal() {
        double s = 0;
        for (OrderItemModel it : cart.values()) s += it.getLineTotal();
        return s;
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        for (ListenerRegistration r : listeners) r.remove();
        listeners.clear();
    }
}
