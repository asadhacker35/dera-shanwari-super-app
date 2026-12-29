package com.derashanwari.counter.ui.activities;

import android.os.Bundle;
import android.view.View;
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

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Complete Offline-First Dine-In Table Order & Billing Screen.
 * Supports starting new table orders, adding items from cached Room menu, editing quantities,
 * printing KOT / Add-On KOT / Table Bill via RawBT offline, conflict review, and settling/freeing table.
 */
public class TableDetailActivity extends AppCompatActivity {

    public static final String EXTRA_TABLE_ID = "extra_table_id";

    private CounterRepository repo;
    private String tableId;
    private DiningTableEntity currentTable;
    private CounterOrderEntity activeOrder;
    private final List<MenuItemEntity> cachedMenu = new ArrayList<>();
    private final List<CartLineAdapter.CartLine> cartLines = new ArrayList<>();
    private CartLineAdapter cartAdapter;

    private TextView tvTitle;
    private TextView tvStatusPill;
    private TextView tvConflictAlert;
    private TextView tvRunningTotal;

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

        tvConflictAlert.setOnClickListener(v -> showConflictResolutionDialog());

        repo.observeMenuItems().observe(this, items -> {
            cachedMenu.clear();
            if (items != null) cachedMenu.addAll(items);
        });

        repo.observeTableById(tableId).observe(this, table -> {
            currentTable = table;
            if (table != null) {
                tvTitle.setText(TableStateResolver.formatTableDisplayLabel(table.tableNumber, table.label));
                tvStatusPill.setText((table.status != null ? table.status.toUpperCase(Locale.US) : tvStatusPill.getContext().getString(R.string.java_available)));
                if (table.hasConflict) {
                    tvConflictAlert.setVisibility(View.VISIBLE);
                    tvConflictAlert.setText(tvConflictAlert.getContext().getString(R.string.java_sync_conflict_tap_to_review, table.conflictMessage));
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
            Toast.makeText(this, R.string.java_no_menu_items_cached_yet_sync_once_while, Toast.LENGTH_LONG).show();
            return;
        }
        String[] labels = new String[cachedMenu.size()];
        for (int i = 0; i < cachedMenu.size(); i++) {
            MenuItemEntity m = cachedMenu.get(i);
            labels[i] = m.name + " — " + FormatUtils.formatPkr(m.pricePkr);
        }
        new AlertDialog.Builder(this)
                .setTitle(getString(R.string.dlg_add_item_to, currentTable != null ? currentTable.label : getString(R.string.dlg_table)))
                .setItems(labels, (d, which) -> {
                    MenuItemEntity chosen = cachedMenu.get(which);
                    addOrIncrementCart(chosen.id, chosen.name, "", chosen.pricePkr);
                })
                .setNegativeButton(R.string.dlg_close, null)
                .show();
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
        tvRunningTotal.setText(tvRunningTotal.getContext().getString(R.string.java_running_bill_lines, cartLines.size(), FormatUtils.formatPkr(computeSubtotal())));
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
            Toast.makeText(this, R.string.java_add_at_least_one_menu_item_first, Toast.LENGTH_SHORT).show();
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

    private void printActiveTableOrder(String docType) {
        if (activeOrder == null) {
            Toast.makeText(this, R.string.java_save_the_table_order_first_before_printing, Toast.LENGTH_SHORT).show();
            return;
        }
        repo.getPrinterManager().enqueueAndPrintOrder(this, activeOrder, docType, false,
                (job, msg) -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    private void showSettleDialog() {
        double total = activeOrder != null ? activeOrder.totalPkr : computeSubtotal();
        String[] methods = new String[]{"Cash", "JazzCash", "Easypaisa", "Bank Transfer", "Card"};
        new AlertDialog.Builder(this)
                .setTitle(getString(R.string.dlg_settle_free_table, FormatUtils.formatPkr(total)))
                .setItems(methods, (d, which) -> {
                    String method = methods[which].toLowerCase(Locale.US).replace(" ", "_");
                    repo.settleAndReleaseTableOfflineFirst(tableId, method, total, (ok, order, msg) -> {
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
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    private void showConflictResolutionDialog() {
        if (currentTable == null) return;
        new AlertDialog.Builder(this)
                .setTitle(R.string.dlg_table_conflict)
                .setMessage(getString(R.string.dlg_table_conflict_msg, currentTable.conflictMessage))
                .setPositiveButton(R.string.dlg_ack_clear_alert, (d, w) ->
                        repo.clearTableConflictFlag(tableId, () ->
                                Toast.makeText(this, R.string.java_conflict_alert_cleared, Toast.LENGTH_SHORT).show()))
                .setNegativeButton(R.string.dlg_keep_flag, null)
                .show();
    }
}
