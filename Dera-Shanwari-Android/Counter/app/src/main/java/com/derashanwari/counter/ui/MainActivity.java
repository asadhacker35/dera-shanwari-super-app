package com.derashanwari.counter.ui;

import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.derashanwari.counter.R;
import com.derashanwari.counter.adapters.BumpChipAdapter;
import com.derashanwari.counter.adapters.MenuGridAdapter;
import com.derashanwari.counter.auth.DeviceAuthorizationManager;
import com.derashanwari.counter.databinding.ActivityMainBinding;
import com.derashanwari.counter.models.MenuItemModel;
import com.derashanwari.counter.models.OrderItemModel;
import com.derashanwari.counter.models.OrderModel;
import com.derashanwari.counter.models.TableModel;
import com.derashanwari.counter.offline.OfflineSyncDatabase;
import com.derashanwari.counter.printing.RawBtPrinterService;
import com.derashanwari.counter.repository.CounterRepository;
import com.google.firebase.firestore.ListenerRegistration;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends AppCompatActivity {

    private static final String[] CATEGORIES = {"All", "Pakistani Food", "BBQ", "Fast Food", "Tandoor", "Bar Food"};

    private ActivityMainBinding binding;
    private CounterRepository repository;
    private DeviceAuthorizationManager deviceAuth;
    private OfflineSyncDatabase offlineDb;

    private MenuGridAdapter menuAdapter;
    private BumpChipAdapter bumpAdapter;
    private final List<ListenerRegistration> listeners = new ArrayList<>();

    private List<MenuItemModel> allMenu = new ArrayList<>();
    private List<TableModel> allTables = new ArrayList<>();
    private List<OrderModel> allOrders = new ArrayList<>();
    private final Map<String, OrderItemModel> cart = new LinkedHashMap<>();

    private String selectedChannel = "dine_in";
    private String selectedCategory = "All";
    private String searchQuery = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        repository = new CounterRepository();
        deviceAuth = new DeviceAuthorizationManager(this);
        offlineDb = new OfflineSyncDatabase(this);

        setupHeaderAndNav();
        setupChannelSwitcher();
        setupRecyclerViews();
        buildCategoryChips();
        setupCartActions();

        // Direct dashboard entry — silent private device check (no Google Sign-In screen)
        deviceAuth.verifyOrRegisterDevice((authorized, deviceId, msg) -> {
            if (authorized) {
                binding.tvDeviceBanner.setVisibility(View.GONE);
                binding.tvConnectionBadge.setText("Authorized · Live Sync");
                binding.tvConnectionBadge.setTextColor(ContextCompat.getColor(this, R.color.pos_green));
            } else {
                binding.tvDeviceBanner.setVisibility(View.VISIBLE);
                binding.tvDeviceBanner.setText(msg);
                binding.tvConnectionBadge.setText("Pending Approval · Local POS");
                binding.tvConnectionBadge.setTextColor(ContextCompat.getColor(this, R.color.pos_yellow));
            }
        });

        attachFirestoreListeners();
    }

    private void setupHeaderAndNav() {
        binding.btnHeaderTables.setOnClickListener(v ->
                startActivity(new Intent(this, TablesActivity.class)));
        binding.btnHeaderOrders.setOnClickListener(v ->
                startActivity(new Intent(this, OrdersPipelineActivity.class)));
        binding.btnHeaderProfile.setOnClickListener(v ->
                startActivity(new Intent(this, ProfilePrinterActivity.class)));

        binding.etMenuSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                searchQuery = s != null ? s.toString().trim().toLowerCase(Locale.US) : "";
                renderMenu();
            }
            @Override public void afterTextChanged(Editable s) {}
        });
    }

    private void setupChannelSwitcher() {
        binding.btnChDineIn.setOnClickListener(v -> setChannel("dine_in"));
        binding.btnChTakeaway.setOnClickListener(v -> setChannel("takeaway"));
        binding.btnChDelivery.setOnClickListener(v -> setChannel("delivery"));
    }

    private void setChannel(String channel) {
        selectedChannel = channel;
        styleChannelButton(binding.btnChDineIn, "dine_in".equals(channel));
        styleChannelButton(binding.btnChTakeaway, "takeaway".equals(channel));
        styleChannelButton(binding.btnChDelivery, "delivery".equals(channel));

        binding.llTableSelector.setVisibility("dine_in".equals(channel) ? View.VISIBLE : View.GONE);
        binding.llCustomerFields.setVisibility("dine_in".equals(channel) ? View.GONE : View.VISIBLE);
        binding.etDeliveryAddress.setVisibility("delivery".equals(channel) ? View.VISIBLE : View.GONE);
    }

    private void styleChannelButton(TextView tv, boolean active) {
        if (active) {
            tv.setBackgroundResource(R.drawable.bg_btn_orange);
            tv.setTextColor(ContextCompat.getColor(this, R.color.white));
        } else {
            tv.setBackground(null);
            tv.setTextColor(ContextCompat.getColor(this, R.color.pos_muted));
        }
    }

    private void setupRecyclerViews() {
        menuAdapter = new MenuGridAdapter(item -> {
            OrderItemModel existing = cart.get(item.id);
            if (existing == null) {
                cart.put(item.id, new OrderItemModel(item.id, item.name, 1, item.pricePkr));
            } else {
                existing.quantity += 1;
            }
            renderCart();
            renderMenu();
        });
        binding.rvMenuGrid.setLayoutManager(new GridLayoutManager(this, 2));
        binding.rvMenuGrid.setAdapter(menuAdapter);

        bumpAdapter = new BumpChipAdapter(this::confirmBumpTable);
        binding.rvBumpStrip.setLayoutManager(new LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false));
        binding.rvBumpStrip.setAdapter(bumpAdapter);
    }

    private void buildCategoryChips() {
        binding.llCategoryChips.removeAllViews();
        for (String cat : CATEGORIES) {
            TextView chip = new TextView(this);
            chip.setText(cat);
            chip.setTextSize(12f);
            chip.setPadding(26, 14, 26, 14);
            boolean active = cat.equals(selectedCategory);
            chip.setBackgroundResource(active ? R.drawable.bg_pill_orange : R.drawable.bg_btn_surface);
            chip.setTextColor(ContextCompat.getColor(this, active ? R.color.white : R.color.pos_muted));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMarginEnd(14);
            chip.setLayoutParams(lp);
            chip.setOnClickListener(v -> {
                selectedCategory = cat;
                buildCategoryChips();
                renderMenu();
            });
            binding.llCategoryChips.addView(chip);
        }
    }

    private void setupCartActions() {
        binding.btnClearCart.setOnClickListener(v -> {
            cart.clear();
            renderCart();
            renderMenu();
        });

        binding.btnKotPrint.setOnClickListener(v -> {
            if (cart.isEmpty()) {
                Toast.makeText(this, "Add items before printing KOT", Toast.LENGTH_SHORT).show();
                return;
            }
            String target = resolveTargetLabel();
            boolean ok = RawBtPrinterService.printKitchenTicket(
                    this, "DRAFT", target, new ArrayList<>(cart.values()), deviceAuth.getPaperWidthMm());
            Toast.makeText(this, ok ? "KOT sent to RawBT" : "Install RawBT app to print", Toast.LENGTH_SHORT).show();
        });

        binding.btnBillPrint.setOnClickListener(v -> {
            if (cart.isEmpty()) {
                Toast.makeText(this, "Cart is empty", Toast.LENGTH_SHORT).show();
                return;
            }
            OrderModel draft = new OrderModel();
            draft.orderNumber = "POS-" + (System.currentTimeMillis() % 10000);
            draft.orderType = selectedChannel;
            draft.tableLabel = "dine_in".equals(selectedChannel) ? resolveTargetLabel() : null;
            draft.customerName = binding.etCustomerName.getText().toString().trim();
            draft.items = new ArrayList<>(cart.values());
            draft.totalPkr = calculateCartTotal();
            boolean ok = RawBtPrinterService.printCustomerBill(this, draft, deviceAuth.getPaperWidthMm());
            Toast.makeText(this, ok ? "Bill sent to RawBT" : "Install RawBT app to print", Toast.LENGTH_SHORT).show();
        });

        binding.btnSendOrder.setOnClickListener(v -> submitOrder());
    }

    private void submitOrder() {
        if (cart.isEmpty()) {
            Toast.makeText(this, "Add at least one menu item", Toast.LENGTH_SHORT).show();
            return;
        }
        TableModel selectedTable = null;
        if ("dine_in".equals(selectedChannel) && !allTables.isEmpty()) {
            int pos = binding.spinnerTable.getSelectedItemPosition();
            if (pos >= 0 && pos < allTables.size()) {
                selectedTable = allTables.get(pos);
            }
        }
        String orderId = "ctr_" + System.currentTimeMillis();
        String orderNum = "DS-" + (System.currentTimeMillis() % 100000);
        List<OrderItemModel> itemList = new ArrayList<>(cart.values());
        double total = calculateCartTotal();
        String custName = binding.etCustomerName.getText().toString().trim();
        String custPhone = binding.etCustomerPhone.getText().toString().trim();
        String address = binding.etDeliveryAddress.getText().toString().trim();

        String targetLabel = selectedTable != null ? selectedTable.label : selectedChannel.toUpperCase(Locale.US);
        RawBtPrinterService.printKitchenTicket(this, orderNum, targetLabel, itemList, deviceAuth.getPaperWidthMm());

        repository.createCounterOrder(orderId, orderNum, selectedChannel, selectedTable,
                        custName, custPhone, address, itemList, total, deviceAuth.getOrCreateDeviceId())
                .addOnSuccessListener(v -> {
                    Toast.makeText(this, "Order #" + orderNum + " sent!", Toast.LENGTH_SHORT).show();
                    cart.clear();
                    renderCart();
                    renderMenu();
                })
                .addOnFailureListener(e -> {
                    try {
                        JSONObject offline = new JSONObject();
                        offline.put("orderNumber", orderNum);
                        offline.put("orderType", selectedChannel);
                        offline.put("totalPkr", total);
                        offlineDb.enqueueOrder(orderId, offline);
                    } catch (Exception ignored) {}
                    Toast.makeText(this, "Saved offline (#" + orderNum + ") — will auto-sync", Toast.LENGTH_LONG).show();
                    cart.clear();
                    renderCart();
                    renderMenu();
                });
    }

    private void attachFirestoreListeners() {
        listeners.add(repository.listenMenu(new CounterRepository.DataCallback<MenuItemModel>() {
            @Override public void onData(List<MenuItemModel> items) { allMenu = items; renderMenu(); }
            @Override public void onError(Exception e) {}
        }));
        listeners.add(repository.listenTables(new CounterRepository.DataCallback<TableModel>() {
            @Override public void onData(List<TableModel> items) {
                allTables = items;
                updateTableSpinnerAndBump();
            }
            @Override public void onError(Exception e) {}
        }));
        listeners.add(repository.listenOrders(new CounterRepository.DataCallback<OrderModel>() {
            @Override public void onData(List<OrderModel> items) {
                allOrders = items;
                updateHeaderBadges();
            }
            @Override public void onError(Exception e) {}
        }));
    }

    private void updateTableSpinnerAndBump() {
        List<String> labels = new ArrayList<>();
        List<TableModel> occupied = new ArrayList<>();
        for (TableModel t : allTables) {
            labels.add(t.label + " (" + t.floor + ")" + (t.isOccupied() ? " [BUSY]" : ""));
            if (t.isOccupied()) occupied.add(t);
        }
        ArrayAdapter<String> spinnerAdapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, labels);
        binding.spinnerTable.setAdapter(spinnerAdapter);
        bumpAdapter.submitList(occupied);
        binding.btnHeaderTables.setText("T (" + occupied.size() + ")");
    }

    private void updateHeaderBadges() {
        int nonTableActive = 0;
        for (OrderModel o : allOrders) {
            if (!o.isTableOrder() && !"completed".equals(o.status) && !"cancelled".equals(o.status)) {
                nonTableActive++;
            }
        }
        binding.btnHeaderOrders.setText("Orders (" + nonTableActive + ")");
    }

    private void confirmBumpTable(TableModel table) {
        String[] reasons = {"Guest left early", "Item unavailable", "Duplicate order", "Kitchen delay"};
        new AlertDialog.Builder(this)
                .setTitle("Bump " + table.label + " Incomplete?")
                .setItems(reasons, (d, idx) -> {
                    if (table.activeOrderId != null && !table.activeOrderId.isEmpty()) {
                        repository.bumpOrderIncomplete(table.activeOrderId, reasons[idx], table.id)
                                .addOnSuccessListener(v -> Toast.makeText(this, table.label + " bumped & freed", Toast.LENGTH_SHORT).show());
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void renderMenu() {
        List<MenuItemModel> filtered = new ArrayList<>();
        for (MenuItemModel m : allMenu) {
            if (!"All".equals(selectedCategory) && !selectedCategory.equalsIgnoreCase(m.category)) continue;
            if (!searchQuery.isEmpty() && !m.name.toLowerCase(Locale.US).contains(searchQuery)) continue;
            filtered.add(m);
        }
        Map<String, Integer> qtyMap = new HashMap<>();
        for (OrderItemModel it : cart.values()) qtyMap.put(it.itemId, it.quantity);
        menuAdapter.submitData(filtered, qtyMap);
    }

    private void renderCart() {
        int count = 0;
        for (OrderItemModel it : cart.values()) count += it.quantity;
        double total = calculateCartTotal();
        binding.tvCartSummary.setText(count == 0 ? "Cart empty" : count + " item(s) selected");
        binding.tvCartTotal.setText(String.format(Locale.US, "Rs. %,.0f", total));
    }

    private double calculateCartTotal() {
        double sum = 0;
        for (OrderItemModel it : cart.values()) sum += it.getLineTotal();
        return sum;
    }

    private String resolveTargetLabel() {
        if ("dine_in".equals(selectedChannel) && !allTables.isEmpty()) {
            int idx = binding.spinnerTable.getSelectedItemPosition();
            if (idx >= 0 && idx < allTables.size()) return allTables.get(idx).label;
        }
        return selectedChannel.toUpperCase(Locale.US);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        for (ListenerRegistration r : listeners) r.remove();
        listeners.clear();
    }
}
