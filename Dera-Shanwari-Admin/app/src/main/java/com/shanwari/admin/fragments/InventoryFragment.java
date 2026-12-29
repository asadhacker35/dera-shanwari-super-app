package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.floatingactionbutton.FloatingActionButton;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.adapters.GenericRowAdapter;
import com.shanwari.admin.models.InventoryItem;
import com.shanwari.admin.repositories.InventoryRepository;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Kitchen inventory & low-stock monitor backed by Firestore inventoryItems collection.
 */
public class InventoryFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final InventoryRepository inventoryRepo = new InventoryRepository();
    private final List<InventoryItem> allItems = new ArrayList<>();
    private GenericRowAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;
    private TextView txtBanner;
    private EditText edtSearch;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_list_screen, container, false);
        swipe = v.findViewById(R.id.swipeList);
        txtEmpty = v.findViewById(R.id.txtEmptyState);
        txtBanner = v.findViewById(R.id.txtListBanner);
        edtSearch = v.findViewById(R.id.edtSearch);
        edtSearch.setVisibility(View.VISIBLE);
        edtSearch.setHint(R.string.dlg_search_inventory);

        FloatingActionButton fab = v.findViewById(R.id.fabAdd);
        fab.setVisibility(View.VISIBLE);
        fab.setContentDescription(getString(R.string.dlg_add_inventory_item));
        fab.setOnClickListener(view -> openInventoryEditor(null));

        RecyclerView rv = v.findViewById(R.id.recyclerList);
        adapter = new GenericRowAdapter(row -> {
            if (row.payload instanceof InventoryItem) {
                openInventoryEditor((InventoryItem) row.payload);
            }
        });
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setAdapter(adapter);

        edtSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { applyFilter(); }
            @Override public void afterTextChanged(Editable s) {}
        });

        swipe.setOnRefreshListener(this::loadInventory);
        loadInventory();
        return v;
    }

    @Override
    public void onRefreshRequested() {
        loadInventory();
    }

    private void loadInventory() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        inventoryRepo.fetchInventory(new InventoryRepository.InventoryCallback() {
            @Override
            public void onSuccess(List<InventoryItem> items) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                allItems.clear();
                if (items != null) {
                    allItems.addAll(items);
                    Collections.sort(allItems, (a, b) -> {
                        if (a.isLowStock() != b.isLowStock()) return a.isLowStock() ? -1 : 1;
                        return a.name.compareToIgnoreCase(b.name);
                    });
                }
                applyFilter();
            }

            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                txtEmpty.setVisibility(View.VISIBLE);
                txtEmpty.setText(FormatUtils.safeText(message, txtEmpty.getContext().getString(R.string.java_unable_to_load_inventory)));
                Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void applyFilter() {
        String q = edtSearch.getText() == null ? "" : edtSearch.getText().toString().trim().toLowerCase(Locale.US);
        int lowCount = 0;
        List<GenericRowAdapter.Row> rows = new ArrayList<>();
        for (InventoryItem item : allItems) {
            if (item.isLowStock()) lowCount++;
            String hay = (item.name + " " + item.category + " " + item.unit).toLowerCase(Locale.US);
            if (!q.isEmpty() && !hay.contains(q)) continue;

            boolean low = item.isLowStock();
            String sub = FormatUtils.safeText(item.category, "Kitchen Stock")
                    + " · Min " + formatQty(item.minThreshold) + " " + item.unit
                    + (item.costPerUnitPkr > 0 ? ("\nUnit cost: " + FormatUtils.formatPkr(item.costPerUnitPkr)) : "");
            String badge = formatQty(item.currentStock) + " " + item.unit + (low ? " LOW" : "");

            rows.add(new GenericRowAdapter.Row(
                    FormatUtils.safeText(item.name, "Stock Item"),
                    sub,
                    badge,
                    low ? R.color.status_danger_bg : R.color.status_success_bg,
                    low ? R.color.status_danger : R.color.status_success,
                    item
            ));
        }

        if (lowCount > 0) {
            txtBanner.setVisibility(View.VISIBLE);
            txtBanner.setText(txtBanner.getContext().getString(R.string.java_at_or_below_minimum_stock_threshold, lowCount, txtBanner.getContext().getString((lowCount == 1 ? R.string.java_item_is : R.string.java_items_are))));
        } else {
            txtBanner.setVisibility(View.GONE);
        }

        adapter.submitList(rows);
        if (rows.isEmpty()) {
            txtEmpty.setVisibility(View.VISIBLE);
            txtEmpty.setText((q.isEmpty() ? txtEmpty.getContext().getString(R.string.java_no_inventory_items_found_tap_to_add_stock) : txtEmpty.getContext().getString(R.string.java_no_items_match, q)));
        } else {
            txtEmpty.setVisibility(View.GONE);
        }
    }

    private void openInventoryEditor(@Nullable InventoryItem existing) {
        if (!isAdded()) return;
        boolean isNew = existing == null;
        InventoryItem draft = isNew ? new InventoryItem() : existing;

        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        ScrollView scroll = new ScrollView(requireContext());
        LinearLayout form = new LinearLayout(requireContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(pad, pad / 2, pad, pad / 2);
        scroll.addView(form);

        EditText edtName = makeInput("Item Name", draft.name, InputType.TYPE_CLASS_TEXT);
        EditText edtCategory = makeInput("Category (e.g., Meat, Spices)", draft.category, InputType.TYPE_CLASS_TEXT);
        EditText edtUnit = makeInput("Unit (kg, pcs, ltr)", draft.unit, InputType.TYPE_CLASS_TEXT);
        EditText edtStock = makeInput("Current Stock", isNew ? "" : formatQty(draft.currentStock), InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText edtMin = makeInput("Low-Stock Threshold", formatQty(draft.minThreshold), InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText edtCost = makeInput("Cost Per Unit (PKR)", draft.costPerUnitPkr > 0 ? String.valueOf(draft.costPerUnitPkr) : "", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);

        form.addView(edtName);
        form.addView(edtCategory);
        form.addView(edtUnit);
        form.addView(edtStock);
        form.addView(edtMin);
        form.addView(edtCost);

        AlertDialog dialog = new AlertDialog.Builder(requireContext())
                .setTitle(isNew ? R.string.dlg_add_inventory_item_title : R.string.dlg_update_stock)
                .setView(scroll)
                .setNegativeButton(R.string.dlg_cancel, null)
                .setPositiveButton(R.string.dlg_save, null)
                .create();

        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(btn -> {
            String name = edtName.getText().toString().trim();
            if (name.isEmpty()) {
                edtName.setError(getString(R.string.dlg_name_required));
                return;
            }
            double stock = parseDoubleOrDefault(edtStock.getText().toString(), 0);
            double min = parseDoubleOrDefault(edtMin.getText().toString(), 2);
            double cost = parseDoubleOrDefault(edtCost.getText().toString(), 0);

            InventoryItem toSave = new InventoryItem();
            toSave.id = draft.id;
            toSave.name = name;
            toSave.category = FormatUtils.safeText(edtCategory.getText().toString(), "Kitchen Stock");
            toSave.unit = FormatUtils.safeText(edtUnit.getText().toString(), "kg");
            toSave.currentStock = Math.max(0, stock);
            toSave.minThreshold = Math.max(0, min);
            toSave.costPerUnitPkr = Math.max(0, cost);

            inventoryRepo.saveItem(toSave, new InventoryRepository.SaveCallback() {
                @Override
                public void onSuccess() {
                    if (!isAdded()) return;
                    dialog.dismiss();
                    Toast.makeText(requireContext(), R.string.java_inventory_saved, Toast.LENGTH_SHORT).show();
                    loadInventory();
                }

                @Override
                public void onError(String message) {
                    if (!isAdded()) return;
                    Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
                }
            });
        }));
        dialog.show();
    }

    private EditText makeInput(String hint, String value, int inputType) {
        EditText edt = new EditText(requireContext());
        edt.setHint(hint);
        edt.setText(value == null ? "" : value);
        edt.setInputType(inputType);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = Math.round(8 * getResources().getDisplayMetrics().density);
        edt.setLayoutParams(lp);
        return edt;
    }

    private double parseDoubleOrDefault(String raw, double fallback) {
        if (raw == null || raw.trim().isEmpty()) return fallback;
        try {
            return Double.parseDouble(raw.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private String formatQty(double value) {
        if (Math.abs(value - Math.rint(value)) < 0.001) {
            return String.valueOf((long) Math.rint(value));
        }
        return String.format(Locale.US, "%.2f", value);
    }
}
