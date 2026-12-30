package com.derashanwari.waiter.ui.activities;

import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.DineInOrderEntity;
import com.derashanwari.waiter.data.local.DiningTableEntity;
import com.derashanwari.waiter.data.local.MenuCategoryEntity;
import com.derashanwari.waiter.data.local.MenuItemEntity;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.ui.adapters.MenuGridAdapter;
import com.derashanwari.waiter.ui.adapters.OrderLineAdapter;
import com.derashanwari.waiter.utils.EscPosFormatter;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterPermissions;
import com.derashanwari.waiter.utils.WaiterTableResolver;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Core Waiter Dine-In Table Order Activity.
 * - Opens free or occupied dining tables immediately from Room cache (100% offline-ready).
 * - Adds dishes (with Half/Full/KG variant picker), adjusts quantities, edits cooking notes.
 * - Saves locally FIRST, prints Kitchen KOT / Add-On KOT via RawBT immediately, queues background sync.
 * - Allows Mark Served, Bump Kitchen, and Permitted Table Bill printing.
 * - STRICT BUSINESS RULE: ZERO button or mechanism to free, close, or release a dining table.
 */
public class TableOrderActivity extends AppCompatActivity {

    public static final String EXTRA_TABLE_ID = "extra_table_id";
    private static final String[] SPICE_LEVELS = {"Medium", "Mild", "Spicy", "Extra Spicy"};

    private WaiterRepository repository;
    private String tableId;
    private DiningTableEntity currentTable;
    private DineInOrderEntity currentOrder;
    private WaiterSessionEntity currentSession;

    private TextView tvTableTitle, tvTableOrderMeta, tvOrderSyncBadge, tvTableConflictBanner;
    private TextView tvGuestCount, tvOrderSubtotal, tvEmptyCartHint, tvEmptyMenuHint;
    private Spinner spinnerSpice;
    private EditText etOrderNotes, etMenuSearch;
    private ChipGroup chipGroupCategories;
    private LinearLayout layoutActiveOrderActions, layoutEmptyMenu;
    private MaterialButton btnMarkServed, btnBumpKitchen, btnPrintTableBill, btnSaveOnly, btnSaveAndPrintKot, btnRefreshMenu;

    private OrderLineAdapter orderLineAdapter;
    private MenuGridAdapter menuGridAdapter;

    private final List<OrderLineAdapter.OrderLineItem> orderLines = new ArrayList<>();
    private final List<MenuItemEntity> allMenuItems = new ArrayList<>();
    private String selectedCategoryId = "ALL";
    private String selectedCategoryName = "";
    private String searchQuery = "";
    private int guestCount = 2;
    private boolean autoMenuSyncRequested = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_table_order);

        repository = WaiterApp.getInstance().getRepository();
        tableId = getIntent().getStringExtra(EXTRA_TABLE_ID);
        if (tableId == null || tableId.trim().isEmpty()) {
            finish();
            return;
        }

        bindViews();
        setupRecyclerViews();
        setupListeners();
        observeMenuAndCategories();
        loadTableData();
    }

    private void bindViews() {
        tvTableTitle = findViewById(R.id.tvTableTitle);
        tvTableOrderMeta = findViewById(R.id.tvTableOrderMeta);
        tvOrderSyncBadge = findViewById(R.id.tvOrderSyncBadge);
        tvTableConflictBanner = findViewById(R.id.tvTableConflictBanner);
        tvGuestCount = findViewById(R.id.tvGuestCount);
        tvOrderSubtotal = findViewById(R.id.tvOrderSubtotal);
        tvEmptyCartHint = findViewById(R.id.tvEmptyCartHint);
        tvEmptyMenuHint = findViewById(R.id.tvEmptyMenuHint);
        spinnerSpice = findViewById(R.id.spinnerSpice);
        etOrderNotes = findViewById(R.id.etOrderNotes);
        etMenuSearch = findViewById(R.id.etMenuSearch);
        chipGroupCategories = findViewById(R.id.chipGroupCategories);
        layoutActiveOrderActions = findViewById(R.id.layoutActiveOrderActions);
        layoutEmptyMenu = findViewById(R.id.layoutEmptyMenu);
        btnMarkServed = findViewById(R.id.btnMarkServed);
        btnBumpKitchen = findViewById(R.id.btnBumpKitchen);
        btnPrintTableBill = findViewById(R.id.btnPrintTableBill);
        btnSaveOnly = findViewById(R.id.btnSaveOnly);
        btnSaveAndPrintKot = findViewById(R.id.btnSaveAndPrintKot);
        btnRefreshMenu = findViewById(R.id.btnRefreshMenu);

        ArrayAdapter<String> spiceAdapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, SPICE_LEVELS);
        spiceAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinnerSpice.setAdapter(spiceAdapter);
    }

    private void setupRecyclerViews() {
        RecyclerView rvLines = findViewById(R.id.rvOrderLines);
        rvLines.setLayoutManager(new LinearLayoutManager(this));
        orderLineAdapter = new OrderLineAdapter(new OrderLineAdapter.OnLineActionListener() {
            @Override
            public void onIncrement(int position) {
                if (position >= 0 && position < orderLines.size()) {
                    orderLines.get(position).quantity += 1;
                    refreshCartUi();
                }
            }

            @Override
            public void onDecrement(int position) {
                if (position >= 0 && position < orderLines.size()) {
                    OrderLineAdapter.OrderLineItem line = orderLines.get(position);
                    if (line.quantity > 1) {
                        line.quantity -= 1;
                        refreshCartUi();
                    } else if (WaiterPermissions.canRemoveOrderItem(line.isUnsentDraft,
                            currentSession != null && currentSession.canRemoveSyncedItems)) {
                        orderLines.remove(position);
                        refreshCartUi();
                    } else {
                        Toast.makeText(TableOrderActivity.this,
                                "Sent kitchen items cannot be removed without Counter/Admin permission.",
                                Toast.LENGTH_SHORT).show();
                    }
                }
            }

            @Override
            public void onRemove(int position) {
                if (position >= 0 && position < orderLines.size()) {
                    OrderLineAdapter.OrderLineItem line = orderLines.get(position);
                    if (WaiterPermissions.canRemoveOrderItem(line.isUnsentDraft,
                            currentSession != null && currentSession.canRemoveSyncedItems)) {
                        orderLines.remove(position);
                        refreshCartUi();
                    }
                }
            }

            @Override
            public void onEditNote(int position) {
                if (position >= 0 && position < orderLines.size()) {
                    showItemNoteDialog(orderLines.get(position));
                }
            }
        });
        rvLines.setAdapter(orderLineAdapter);

        RecyclerView rvMenu = findViewById(R.id.rvMenuGrid);
        rvMenu.setLayoutManager(new GridLayoutManager(this, 2));
        menuGridAdapter = new MenuGridAdapter(this, this::handleMenuItemTap);
        rvMenu.setAdapter(menuGridAdapter);
    }

    private void setupListeners() {
        findViewById(R.id.btnBack).setOnClickListener(v -> finish());

        findViewById(R.id.btnGuestMinus).setOnClickListener(v -> {
            if (guestCount > 1) {
                guestCount -= 1;
                tvGuestCount.setText(String.valueOf(guestCount));
            }
        });
        findViewById(R.id.btnGuestPlus).setOnClickListener(v -> {
            if (guestCount < 50) {
                guestCount += 1;
                tvGuestCount.setText(String.valueOf(guestCount));
            }
        });

        etMenuSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                searchQuery = s == null ? "" : s.toString().trim().toLowerCase(Locale.US);
                applyMenuFilter();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        btnSaveOnly.setOnClickListener(v -> saveOrder(false));
        btnSaveAndPrintKot.setOnClickListener(v -> saveOrder(true));

        btnMarkServed.setOnClickListener(v -> {
            if (currentOrder == null) return;
            repository.markOrderServedOfflineFirst(currentOrder.id, (ok, msg, updated) -> {
                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
                if (ok && updated != null) {
                    currentOrder = updated;
                    bindOrderHeader();
                }
            });
        });

        btnBumpKitchen.setOnClickListener(v -> {
            if (currentOrder == null) return;
            repository.bumpOrderToKitchenOfflineFirst(currentOrder.id, "Guest waiting", (ok, msg, updated) -> {
                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
                if (ok && updated != null) {
                    currentOrder = updated;
                    etOrderNotes.setText(updated.notes);
                }
            });
        });

        btnPrintTableBill.setOnClickListener(v -> {
            if (currentOrder == null) return;
            repository.printOrderTicketOrBill(currentOrder, EscPosFormatter.DOC_TABLE_BILL, false,
                    (dispatched, status, msg, job) -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
        });

        btnRefreshMenu.setOnClickListener(v -> {
            selectedCategoryId = "ALL";
            selectedCategoryName = "";
            searchQuery = "";
            if (etMenuSearch.getText() != null && etMenuSearch.getText().length() > 0) {
                etMenuSearch.setText("");
            }
            Toast.makeText(this, "Syncing latest menu...", Toast.LENGTH_SHORT).show();
            repository.triggerSilentSync();
            applyMenuFilter();
        });
    }

    private void loadTableData() {
        repository.loadTableAndOrder(tableId, (ok, msg, bundle) -> {
            if (!ok || bundle == null || bundle.table == null) {
                Toast.makeText(this, "Table unavailable in local cache.", Toast.LENGTH_SHORT).show();
                finish();
                return;
            }
            currentTable = bundle.table;
            currentOrder = bundle.activeOrder;
            currentSession = bundle.session;

            tvTableTitle.setText(WaiterTableResolver.formatTableLabel(currentTable.tableNumber, currentTable.label));
            orderLineAdapter.setCanRemoveSyncedItems(currentSession != null && currentSession.canRemoveSyncedItems);

            if (currentTable.hasConflict && currentTable.conflictMessage != null) {
                tvTableConflictBanner.setVisibility(View.VISIBLE);
                tvTableConflictBanner.setText("OFFLINE CONFLICT: " + currentTable.conflictMessage);
            } else {
                tvTableConflictBanner.setVisibility(View.GONE);
            }

            if (currentOrder != null) {
                guestCount = Math.max(1, currentOrder.guestCount);
                etOrderNotes.setText(currentOrder.notes == null ? "" : currentOrder.notes);
                selectSpinnerSpice(currentOrder.spiceLevel);
                parseExistingOrderLines(currentOrder.itemsJson);
            } else {
                guestCount = Math.max(1, currentTable.guestCount > 0 ? currentTable.guestCount : 2);
            }
            tvGuestCount.setText(String.valueOf(guestCount));
            bindOrderHeader();
            refreshCartUi();
        });
    }

    private void bindOrderHeader() {
        if (currentOrder == null) {
            tvTableOrderMeta.setText("Free Table • Start New Dine-In Order");
            tvOrderSyncBadge.setText("NEW");
            layoutActiveOrderActions.setVisibility(View.GONE);
            btnSaveAndPrintKot.setText("Save & Print KOT");
        } else {
            String statusTxt = currentOrder.isServed ? "Served" : FormatUtils.humanizeOrderStatus(currentOrder.status);
            tvTableOrderMeta.setText(currentOrder.orderNumber + " • " + statusTxt + " • Rev " + currentOrder.orderRevision);
            tvOrderSyncBadge.setText(FormatUtils.humanizeSyncState(currentOrder.syncState));
            layoutActiveOrderActions.setVisibility(View.VISIBLE);
            btnMarkServed.setEnabled(!currentOrder.isServed);
            btnMarkServed.setText(currentOrder.isServed ? "Served" : "Mark Served");

            boolean canBill = WaiterPermissions.canPrintTableBill(
                    currentSession == null || currentSession.active,
                    currentSession != null && currentSession.canPrintBills
            );
            btnPrintTableBill.setVisibility(canBill ? View.VISIBLE : View.GONE);
            btnSaveAndPrintKot.setText(hasUnsentDraftItems() ? "Add-On & Print KOT" : "Update & Print KOT");
        }
    }

    private void observeMenuAndCategories() {
        repository.observeCategories().observe(this, cats -> {
            chipGroupCategories.removeAllViews();
            addCategoryChip("ALL", "All Dishes", "ALL".equals(selectedCategoryId));
            if (cats != null) {
                for (MenuCategoryEntity c : cats) {
                    addCategoryChip(c.id, c.name, c.id.equals(selectedCategoryId));
                }
            }
        });

        repository.observeMenuItems().observe(this, items -> {
            allMenuItems.clear();
            if (items != null) allMenuItems.addAll(items);
            if (allMenuItems.isEmpty() && !autoMenuSyncRequested) {
                autoMenuSyncRequested = true;
                repository.triggerSilentSync();
            }
            applyMenuFilter();
        });
    }

    private void addCategoryChip(String catId, String label, boolean checked) {
        Chip chip = new Chip(this);
        chip.setText(label);
        chip.setCheckable(true);
        chip.setChecked(checked);
        chip.setOnClickListener(v -> {
            selectedCategoryId = catId;
            selectedCategoryName = "ALL".equals(catId) ? "" : label;
            for (int i = 0; i < chipGroupCategories.getChildCount(); i++) {
                View child = chipGroupCategories.getChildAt(i);
                if (child instanceof Chip) {
                    ((Chip) child).setChecked(child == chip);
                }
            }
            applyMenuFilter();
        });
        chipGroupCategories.addView(chip);
    }

    private void applyMenuFilter() {
        List<MenuItemEntity> filtered = new ArrayList<>();
        for (MenuItemEntity m : allMenuItems) {
            boolean catMatch = "ALL".equals(selectedCategoryId)
                    || (m.categoryId != null && selectedCategoryId.equalsIgnoreCase(m.categoryId))
                    || (!selectedCategoryName.isEmpty() && m.categoryName != null
                    && selectedCategoryName.equalsIgnoreCase(m.categoryName.trim()));
            boolean qMatch = searchQuery.isEmpty()
                    || (m.name != null && m.name.toLowerCase(Locale.US).contains(searchQuery))
                    || (m.categoryName != null && m.categoryName.toLowerCase(Locale.US).contains(searchQuery));
            if (catMatch && qMatch) {
                filtered.add(m);
            }
        }
        menuGridAdapter.submitList(filtered);
        if (layoutEmptyMenu != null) {
            if (filtered.isEmpty()) {
                layoutEmptyMenu.setVisibility(View.VISIBLE);
                if (tvEmptyMenuHint != null) {
                    tvEmptyMenuHint.setText(allMenuItems.isEmpty()
                            ? "Menu not cached yet. Tap Sync Menu Now to load dishes."
                            : "No dishes match this category or search.");
                }
            } else {
                layoutEmptyMenu.setVisibility(View.GONE);
            }
        }
    }

    private void handleMenuItemTap(MenuItemEntity item) {
        try {
            JSONArray variants = new JSONArray(item.variantsJson == null || item.variantsJson.trim().isEmpty() ? "[]" : item.variantsJson);
            if (variants.length() > 0) {
                String[] labels = new String[variants.length()];
                for (int i = 0; i < variants.length(); i++) {
                    JSONObject v = variants.optJSONObject(i);
                    String lbl = v != null ? v.optString("label", "Option") : "Option";
                    double pr = v != null ? v.optDouble("pricePkr", item.pricePkr) : item.pricePkr;
                    labels[i] = lbl + " — " + FormatUtils.formatPkr(pr);
                }
                new AlertDialog.Builder(this)
                        .setTitle(item.name)
                        .setItems(labels, (d, which) -> {
                            JSONObject chosen = variants.optJSONObject(which);
                            if (chosen != null) {
                                addMenuLine(item, chosen.optString("label", ""), chosen.optDouble("pricePkr", item.pricePkr));
                            }
                        })
                        .show();
                return;
            }
        } catch (Exception ignored) {
        }
        addMenuLine(item, "", item.pricePkr);
    }

    private void addMenuLine(MenuItemEntity item, String variant, double pricePkr) {
        for (OrderLineAdapter.OrderLineItem line : orderLines) {
            if (line.isUnsentDraft
                    && item.id.equals(line.menuItemId)
                    && (variant == null ? "" : variant).equals(line.variant == null ? "" : line.variant)) {
                line.quantity += 1;
                refreshCartUi();
                return;
            }
        }
        OrderLineAdapter.OrderLineItem nl = new OrderLineAdapter.OrderLineItem();
        nl.menuItemId = item.id;
        nl.name = item.name;
        nl.variant = variant == null ? "" : variant;
        nl.unitPricePkr = pricePkr;
        nl.quantity = 1;
        nl.notes = "";
        nl.isUnsentDraft = true;
        orderLines.add(nl);
        refreshCartUi();
    }

    private void showItemNoteDialog(OrderLineAdapter.OrderLineItem line) {
        EditText input = new EditText(this);
        input.setHint("e.g., No onion, extra butter, well done");
        input.setText(line.notes == null ? "" : line.notes);
        new AlertDialog.Builder(this)
                .setTitle("Cooking Note — " + line.name)
                .setView(input)
                .setPositiveButton("Save", (d, w) -> {
                    line.notes = input.getText().toString().trim();
                    refreshCartUi();
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void refreshCartUi() {
        double total = 0;
        for (OrderLineAdapter.OrderLineItem l : orderLines) {
            total += l.getLineTotal();
        }
        tvOrderSubtotal.setText(FormatUtils.formatPkr(total));
        tvEmptyCartHint.setVisibility(orderLines.isEmpty() ? View.VISIBLE : View.GONE);
        orderLineAdapter.submitList(orderLines);
        bindOrderHeader();
    }

    private boolean hasUnsentDraftItems() {
        for (OrderLineAdapter.OrderLineItem l : orderLines) {
            if (l.isUnsentDraft) return true;
        }
        return false;
    }

    private void saveOrder(boolean printKotNow) {
        if (orderLines.isEmpty()) {
            Toast.makeText(this, "Please add at least one dish to this table.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            JSONArray fullArr = new JSONArray();
            JSONArray draftArr = new JSONArray();
            for (OrderLineAdapter.OrderLineItem l : orderLines) {
                JSONObject o = new JSONObject();
                o.put("menuItemId", l.menuItemId);
                o.put("name", l.name);
                o.put("variant", l.variant == null ? "" : l.variant);
                o.put("price", l.unitPricePkr);
                o.put("quantity", l.quantity);
                o.put("lineTotal", l.getLineTotal());
                o.put("notes", l.notes == null ? "" : l.notes);
                fullArr.put(o);
                if (l.isUnsentDraft) {
                    draftArr.put(o);
                }
            }

            boolean isAddOn = (currentOrder != null && draftArr.length() > 0);
            String spice = spinnerSpice.getSelectedItem() != null ? spinnerSpice.getSelectedItem().toString() : "Medium";
            String notes = etOrderNotes.getText().toString().trim();
            repository.saveDineInTableOrderOfflineFirst(
                    tableId,
                    guestCount,
                    spice,
                    notes,
                    fullArr,
                    isAddOn ? draftArr : null,
                    isAddOn,
                    printKotNow,
                    (ok, msg, savedOrder) -> {
                        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
                        if (ok && savedOrder != null) {
                            currentOrder = savedOrder;
                            for (OrderLineAdapter.OrderLineItem l : orderLines) {
                                l.isUnsentDraft = false;
                            }
                            refreshCartUi();
                        }
                    }
            );
        } catch (Exception e) {
            Toast.makeText(this, "Could not prepare order payload: " + e.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private void parseExistingOrderLines(String itemsJson) {
        orderLines.clear();
        try {
            JSONArray arr = new JSONArray(itemsJson == null || itemsJson.trim().isEmpty() ? "[]" : itemsJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                OrderLineAdapter.OrderLineItem l = new OrderLineAdapter.OrderLineItem();
                l.menuItemId = obj.optString("menuItemId", obj.optString("id", ""));
                l.name = obj.optString("name", "Dish");
                l.variant = obj.optString("variant", "");
                l.unitPricePkr = obj.optDouble("price", obj.optDouble("unitPricePkr", 0));
                l.quantity = Math.max(1, obj.optInt("quantity", 1));
                l.notes = obj.optString("notes", "");
                l.isUnsentDraft = false;
                orderLines.add(l);
            }
        } catch (Exception ignored) {
        }
    }

    private void selectSpinnerSpice(String spice) {
        if (spice == null) return;
        for (int i = 0; i < SPICE_LEVELS.length; i++) {
            if (SPICE_LEVELS[i].equalsIgnoreCase(spice.trim())) {
                spinnerSpice.setSelection(i);
                return;
            }
        }
    }
}
