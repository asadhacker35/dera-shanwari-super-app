package com.derashanwari.counter.ui.activities;

import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.data.local.MenuItemEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.ui.adapters.CartLineAdapter;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;
import com.derashanwari.counter.utils.TableStateResolver;
import com.google.android.material.button.MaterialButton;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Complete Offline-First Dine-In Table Order & Billing Screen.
 * Supports starting new table orders, adding items + Half/Full/KG variants from cached Room menu,
 * editing quantities, Mark Served, Bump Kitchen, Transfer Table, Reserve/Unreserve Table,
 * printing KOT / Add-On KOT / Table Bill via RawBT offline, conflict review, and settling with discount.
 */
public class TableDetailActivity extends AppCompatActivity {

    public static final String EXTRA_TABLE_ID = "extra_table_id";

    private static final String[] BUMP_REASONS = new String[]{
            "Customer waiting",
            "Priority VIP table",
            "Re-fire kitchen ticket",
            "Delayed food check"
    };

    private CounterRepository repo;
    private String tableId;
    private DiningTableEntity currentTable;
    private CounterOrderEntity activeOrder;
    private final List<MenuItemEntity> cachedMenu = new ArrayList<>();
    private final List<DiningTableEntity> allTables = new ArrayList<>();
    private final List<CartLineAdapter.CartLine> cartLines = new ArrayList<>();
    private CartLineAdapter cartAdapter;

    private TextView tvTitle;
    private TextView tvStatusPill;
    private TextView tvConflictAlert;
    private TextView tvRunningTotal;
    private MaterialButton btnReserve;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_table_detail);

        repo = CounterApp.getInstance().getRepository();
        tableId = getIntent().getStringExtra(EXTRA_TABLE_ID);
        if (tableId == null || tableId.trim().isEmpty()) {
            finish();
            return;
        }

        tvTitle = findViewById(R.id.tvTableDetailTitle);
        tvStatusPill = findViewById(R.id.tvTableStatusPill);
        tvConflictAlert = findViewById(R.id.tvTableConflictAlert);
        tvRunningTotal = findViewById(R.id.tvTableRunningTotal);
        btnReserve = findViewById(R.id.btnTableReserve);

        RecyclerView rvItems = findViewById(R.id.rvTableItems);
        rvItems.setLayoutManager(new LinearLayoutManager(this));
        cartAdapter = new CartLineAdapter((pos, delta) -> {
            if (pos < 0 || pos >= cartLines.size()) return;
            CartLineAdapter.CartLine line = cartLines.get(pos);
            line.quantity += delta;
            if (line.quantity <= 0) {
                cartLines.remove(pos);
            }
            cartAdapter.submitList(cartLines);
            updateTotalLabel();
        });
        rvItems.setAdapter(cartAdapter);

        findViewById(R.id.btnTableBack).setOnClickListener(v -> finish());
        findViewById(R.id.btnTableAddItem).setOnClickListener(v -> showAddMenuItemDialog());
        findViewById(R.id.btnTableSaveAndKot).setOnClickListener(v -> saveTableOrderAndPrint(true));
        findViewById(R.id.btnTablePrintKot).setOnClickListener(v -> printActiveTableOrder(EscPosFormatter.DOC_KITCHEN_TICKET));
        findViewById(R.id.btnTablePrintBill).setOnClickListener(v -> printActiveTableOrder(EscPosFormatter.DOC_TABLE_BILL));
        findViewById(R.id.btnTableSettleFree).setOnClickListener(v -> showSettleDialog());
        findViewById(R.id.btnTableMarkServed).setOnClickListener(v -> markTableOrderReadyOrServed());
        findViewById(R.id.btnTableBump).setOnClickListener(v -> showBumpDialog());
        findViewById(R.id.btnTableTransfer).setOnClickListener(v -> showTransferTableDialog());
        btnReserve.setOnClickListener(v -> toggleReserveTable());

        tvConflictAlert.setOnClickListener(v -> showConflictResolutionDialog());

        repo.observeMenuItems().observe(this, items -> {
            cachedMenu.clear();
            if (items != null) cachedMenu.addAll(items);
        });

        repo.observeTables().observe(this, tables -> {
            allTables.clear();
            if (tables != null) allTables.addAll(tables);
        });

        repo.observeTableById(tableId).observe(this, table -> {
            currentTable = table;
            if (table != null) {
                tvTitle.setText(TableStateResolver.formatTableDisplayLabel(table.tableNumber, table.label));
                tvStatusPill.setText(table.status != null ? table.status.toUpperCase(Locale.US) : "AVAILABLE");
                boolean isReserved = TableStateResolver.TABLE_RESERVED.equalsIgnoreCase(table.status);
                btnReserve.setText(isReserved ? "Unreserve" : "Reserve");
                if (table.hasConflict) {
                    tvConflictAlert.setVisibility(View.VISIBLE);
                    tvConflictAlert.setText("SYNC CONFLICT: " + table.conflictMessage + " (Tap to review)");
                } else {
                    tvConflictAlert.setVisibility(View.GONE);
                }
            }
        });

        repo.observeOrders().observe(this, orders -> {
            if (orders == null) return;
            CounterOrderEntity found = null;
            for (CounterOrderEntity o : orders) {
                if (tableId.equals(o.tableId)
                        && !"completed".equalsIgnoreCase(o.status)
                        && !"cancelled".equalsIgnoreCase(o.status)) {
                    found = o;
                    break;
                }
            }
            if (found != null && (activeOrder == null || !found.id.equals(activeOrder.id) || found.orderRevision != activeOrder.orderRevision)) {
                activeOrder = found;
                loadCartFromOrder(found);
            }
        });
    }

    private void loadCartFromOrder(CounterOrderEntity order) {
        cartLines.clear();
        try {
            JSONArray arr = new JSONArray(order.itemsJson == null || order.itemsJson.isEmpty() ? "[]" : order.itemsJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                CartLineAdapter.CartLine l = new CartLineAdapter.CartLine();
                l.itemId = obj.optString("id", obj.optString("itemId", "item-" + i));
                l.name = obj.optString("name", "Item");
                l.variant = obj.optString("variant", "");
                l.unitPricePkr = obj.optDouble("price", 0);
                l.quantity = Math.max(1, obj.optInt("quantity", 1));
                cartLines.add(l);
            }
        } catch (Exception ignored) {}
        cartAdapter.submitList(cartLines);
        updateTotalLabel();
    }

    private void showAddMenuItemDialog() {
        if (cachedMenu.isEmpty()) {
            if (repo.getNetworkMonitor().isOnline()) {
                Toast.makeText(this, "Syncing menu from cloud...", Toast.LENGTH_SHORT).show();
                repo.refreshAllFromServerAsync((ok, summary) ->
                        Toast.makeText(this, summary, Toast.LENGTH_SHORT).show());
            } else {
                Toast.makeText(this, "No menu items cached yet. Sync once while online.", Toast.LENGTH_LONG).show();
            }
            return;
        }
        String[] labels = new String[cachedMenu.size()];
        for (int i = 0; i < cachedMenu.size(); i++) {
            MenuItemEntity m = cachedMenu.get(i);
            labels[i] = m.name + " — " + FormatUtils.formatPkr(m.pricePkr)
                    + (m.available ? "" : " [Out of stock]");
        }
        new AlertDialog.Builder(this)
                .setTitle("Add Item to " + (currentTable != null ? currentTable.label : "Table"))
                .setItems(labels, (d, which) -> {
                    MenuItemEntity chosen = cachedMenu.get(which);
                    if (!chosen.available) {
                        Toast.makeText(this, chosen.name + " is currently unavailable.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    chooseVariantOrAdd(chosen);
                })
                .setNegativeButton("Close", null)
                .show();
    }

    private void chooseVariantOrAdd(MenuItemEntity item) {
        try {
            if (item.variantsJson != null && !item.variantsJson.trim().isEmpty()) {
                JSONArray variants = new JSONArray(item.variantsJson);
                if (variants.length() > 0) {
                    String[] labels = new String[variants.length()];
                    for (int i = 0; i < variants.length(); i++) {
                        JSONObject v = variants.getJSONObject(i);
                        labels[i] = v.optString("label", "Option") + " — " + FormatUtils.formatPkr(v.optDouble("pricePkr", item.pricePkr));
                    }
                    new AlertDialog.Builder(this)
                            .setTitle(item.name)
                            .setItems(labels, (d, which) -> {
                                JSONObject chosen = variants.optJSONObject(which);
                                if (chosen != null) {
                                    addOrIncrementCart(item.id, item.name, chosen.optString("label", ""), chosen.optDouble("pricePkr", item.pricePkr));
                                }
                            })
                            .show();
                    return;
                }
            }
        } catch (Exception ignored) {}
        addOrIncrementCart(item.id, item.name, "", item.pricePkr);
    }

    private void addOrIncrementCart(String id, String name, String variant, double price) {
        String key = id + "::" + variant;
        for (CartLineAdapter.CartLine l : cartLines) {
            if (l.key().equals(key)) {
                l.quantity++;
                cartAdapter.submitList(cartLines);
                updateTotalLabel();
                return;
            }
        }
        CartLineAdapter.CartLine nl = new CartLineAdapter.CartLine();
        nl.itemId = id;
        nl.name = name;
        nl.variant = variant;
        nl.unitPricePkr = price;
        nl.quantity = 1;
        cartLines.add(nl);
        cartAdapter.submitList(cartLines);
        updateTotalLabel();
    }

    private double computeSubtotal() {
        double sum = 0;
        for (CartLineAdapter.CartLine l : cartLines) sum += l.lineTotal();
        return sum;
    }

    private void updateTotalLabel() {
        tvRunningTotal.setText("Running Bill (" + cartLines.size() + " lines): " + FormatUtils.formatPkr(computeSubtotal()));
    }

    private String serializeCartJson() {
        JSONArray arr = new JSONArray();
        for (CartLineAdapter.CartLine l : cartLines) {
            try {
                JSONObject jo = new JSONObject();
                jo.put("id", l.itemId);
                jo.put("name", l.name);
                jo.put("variant", l.variant);
                jo.put("price", l.unitPricePkr);
                jo.put("quantity", l.quantity);
                jo.put("lineTotal", l.lineTotal());
                arr.put(jo);
            } catch (Exception ignored) {}
        }
        return arr.toString();
    }

    private void saveTableOrderAndPrint(boolean printKot) {
        if (cartLines.isEmpty()) {
            Toast.makeText(this, "Add at least one menu item first.", Toast.LENGTH_SHORT).show();
            return;
        }
        String itemsJson = serializeCartJson();
        double subtotal = computeSubtotal();
        String tableLabel = currentTable != null
                ? TableStateResolver.formatTableDisplayLabel(currentTable.tableNumber, currentTable.label)
                : "Table";

        if (activeOrder == null) {
            repo.createOrderOfflineFirst(
                    "dine_in", "counter_pos", tableId, tableLabel, 2,
                    tableLabel + " Guest", "", "", "", null, null,
                    "cash", "unpaid", subtotal, 0, 0, 0, itemsJson, "", null,
                    (ok, order, msg) -> {
                        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
                        if (ok && order != null) {
                            activeOrder = order;
                            if (printKot) {
                                repo.getPrinterManager().enqueueAndPrintOrder(
                                        this, order, EscPosFormatter.DOC_KITCHEN_TICKET, false,
                                        (job, pMsg) -> Toast.makeText(this, pMsg, Toast.LENGTH_SHORT).show());
                            }
                        }
                    });
        } else {
            repo.updateOrderItemsOfflineFirst(activeOrder.id, itemsJson, subtotal, activeOrder.discountPkr, activeOrder.notes,
                    (ok, order, msg) -> {
                        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
                        if (ok && order != null) {
                            activeOrder = order;
                            if (printKot) {
                                repo.getPrinterManager().enqueueAndPrintOrder(
                                        this, order, EscPosFormatter.DOC_KITCHEN_ADDON, false,
                                        (job, pMsg) -> Toast.makeText(this, pMsg, Toast.LENGTH_SHORT).show());
                            }
                        }
                    });
        }
    }

    private void markTableOrderReadyOrServed() {
        if (activeOrder == null) {
            Toast.makeText(this, "Save the table order first.", Toast.LENGTH_SHORT).show();
            return;
        }
        String nextStatus = "ready".equalsIgnoreCase(activeOrder.status) ? "delivered" : "ready";
        repo.updateOrderStatusOfflineFirst(activeOrder.id, nextStatus, null,
                (ok, updated, msg) -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    private void showBumpDialog() {
        if (activeOrder == null) {
            Toast.makeText(this, "No active table order to bump.", Toast.LENGTH_SHORT).show();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Bump Kitchen Ticket")
                .setItems(BUMP_REASONS, (d, which) ->
                        repo.bumpOrderOfflineFirst(activeOrder.id, BUMP_REASONS[which],
                                (ok, updated, msg) -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()))
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void showTransferTableDialog() {
        if (activeOrder == null) {
            Toast.makeText(this, "Start and save an order before transferring.", Toast.LENGTH_SHORT).show();
            return;
        }
        List<DiningTableEntity> freeTables = new ArrayList<>();
        for (DiningTableEntity t : allTables) {
            boolean occupied = TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(t.status) || t.activeOrderId != null;
            if (!t.id.equals(tableId) && !occupied) {
                freeTables.add(t);
            }
        }
        if (freeTables.isEmpty()) {
            Toast.makeText(this, "No free dining tables available for transfer.", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] labels = new String[freeTables.size()];
        for (int i = 0; i < freeTables.size(); i++) {
            DiningTableEntity t = freeTables.get(i);
            labels[i] = TableStateResolver.formatTableDisplayLabel(t.tableNumber, t.label) + " (" + t.seats + " seats)";
        }
        new AlertDialog.Builder(this)
                .setTitle("Transfer Order to Free Table")
                .setItems(labels, (d, which) -> {
                    DiningTableEntity target = freeTables.get(which);
                    repo.transferTableOfflineFirst(tableId, target.id, (ok, order, msg) -> {
                        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
                        if (ok) finish();
                    });
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void toggleReserveTable() {
        if (currentTable == null) return;
        boolean currentlyReserved = TableStateResolver.TABLE_RESERVED.equalsIgnoreCase(currentTable.status);
        repo.toggleReserveTableOfflineFirst(tableId, !currentlyReserved,
                (ok, order, msg) -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    private void printActiveTableOrder(String docType) {
        if (activeOrder == null) {
            Toast.makeText(this, "Save the table order first before printing.", Toast.LENGTH_SHORT).show();
            return;
        }
        repo.getPrinterManager().enqueueAndPrintOrder(this, activeOrder, docType, false,
                (job, msg) -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    private void showSettleDialog() {
        double subtotal = activeOrder != null ? activeOrder.subtotalPkr : computeSubtotal();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(44, 24, 44, 12);

        TextView tvInfo = new TextView(this);
        tvInfo.setText("Bill Subtotal: " + FormatUtils.formatPkr(subtotal));
        tvInfo.setPadding(0, 0, 0, 12);
        box.addView(tvInfo);

        String[] methods = new String[]{"cash", "easypaisa", "jazzcash", "bank_transfer", "card"};
        Spinner spMethod = new Spinner(this);
        spMethod.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item,
                new String[]{"Cash", "EasyPaisa", "JazzCash", "Bank Transfer", "Card"}));
        box.addView(spMethod);

        EditText etDiscount = new EditText(this);
        etDiscount.setHint("Optional Discount (PKR)");
        etDiscount.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        if (activeOrder != null && activeOrder.discountPkr > 0) {
            etDiscount.setText(String.valueOf((long) activeOrder.discountPkr));
        }
        box.addView(etDiscount);

        new AlertDialog.Builder(this)
                .setTitle("Settle & Free Table")
                .setView(box)
                .setPositiveButton("Settle & Print Bill", (d, w) -> {
                    String method = methods[Math.max(0, spMethod.getSelectedItemPosition())];
                    double discount = 0;
                    try {
                        String raw = etDiscount.getText().toString().trim();
                        if (!raw.isEmpty()) discount = Math.max(0, Double.parseDouble(raw));
                    } catch (Exception ignored) {}

                    repo.settleAndReleaseTableWithDiscountOfflineFirst(tableId, method, discount, (ok, order, msg) -> {
                        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
                        if (ok) {
                            if (order != null) {
                                repo.getPrinterManager().enqueueAndPrintOrder(
                                        this, order, EscPosFormatter.DOC_TABLE_BILL, false, null);
                            }
                            finish();
                        }
                    });
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void showConflictResolutionDialog() {
        if (currentTable == null) return;
        new AlertDialog.Builder(this)
                .setTitle("Table Offline Sync Conflict")
                .setMessage(currentTable.conflictMessage + "\n\nBoth orders remain safely saved in Room/Orders Queue. Mark this table conflict reviewed?")
                .setPositiveButton("Acknowledge & Clear Alert", (d, w) ->
                        repo.clearTableConflictFlag(tableId, () ->
                                Toast.makeText(this, "Conflict alert cleared.", Toast.LENGTH_SHORT).show()))
                .setNegativeButton("Keep Flag", null)
                .show();
    }
}
