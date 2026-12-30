package com.derashanwari.counter.ui.fragments;

import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.data.local.MenuCategoryEntity;
import com.derashanwari.counter.data.local.MenuItemEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.ui.adapters.CartLineAdapter;
import com.derashanwari.counter.ui.adapters.MenuGridAdapter;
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
 * Rapid Offline-First Counter POS Screen.
 * Loads categories, menu items, variants, and locally cached product photos straight from Room.
 * Supports single-tap item addition, Half/Full/KG variant chooser, customer/payment/discount details,
 * cart editing, Takeaway / Dine-In / Delivery modes, and 1-tap Save & Print via RawBT offline.
 */
public class PosMenuFragment extends Fragment {

    private CounterRepository repo;
    private MenuGridAdapter menuAdapter;
    private final List<MenuItemEntity> allMenuItems = new ArrayList<>();
    private final List<MenuCategoryEntity> allCategories = new ArrayList<>();
    private final List<DiningTableEntity> allTables = new ArrayList<>();
    private final List<CartLineAdapter.CartLine> cart = new ArrayList<>();

    private String selectedOrderType = "takeaway";
    private String selectedCategoryId = "ALL";
    private String selectedCategoryName = "ALL";
    private String searchQuery = "";
    private String selectedTableId = null;
    private String selectedTableLabel = null;

    // Optional POS customer/payment metadata (Parity with Web Counter POS)
    private String customerName = "";
    private String customerPhone = "";
    private String deliveryAddress = "";
    private String paymentMethod = "cash";
    private double discountPkr = 0;
    private String orderNotes = "";
    private boolean autoSyncTriggered = false;

    private LinearLayout llCategoryChips;
    private LinearLayout llEmptyMenu;
    private TextView tvEmptyMessage;
    private TextView tvCartSummary;
    private MaterialButton btnTakeaway;
    private MaterialButton btnDineIn;
    private MaterialButton btnDelivery;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_pos_menu, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        llCategoryChips = view.findViewById(R.id.llCategoryChips);
        llEmptyMenu = view.findViewById(R.id.llPosEmptyMenu);
        tvEmptyMessage = view.findViewById(R.id.tvPosEmptyMessage);
        tvCartSummary = view.findViewById(R.id.tvCartSummary);
        btnTakeaway = view.findViewById(R.id.btnTypeTakeaway);
        btnDineIn = view.findViewById(R.id.btnTypeDineIn);
        btnDelivery = view.findViewById(R.id.btnTypeDelivery);

        RecyclerView rvMenu = view.findViewById(R.id.rvPosMenu);
        rvMenu.setLayoutManager(new GridLayoutManager(requireContext(), 2));
        menuAdapter = new MenuGridAdapter(requireContext(), this::onMenuItemTapped);
        rvMenu.setAdapter(menuAdapter);

        EditText etSearch = view.findViewById(R.id.etPosSearch);
        etSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                searchQuery = s != null ? s.toString().trim().toLowerCase(Locale.US) : "";
                applyMenuFilter();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        btnTakeaway.setOnClickListener(v -> selectOrderType("takeaway"));
        btnDineIn.setOnClickListener(v -> {
            selectOrderType("dine_in");
            showTablePickerIfNeeded();
        });
        btnDelivery.setOnClickListener(v -> selectOrderType("delivery"));

        view.findViewById(R.id.btnPosSyncMenu).setOnClickListener(v -> {
            Toast.makeText(requireContext(), "Syncing live menu from cloud...", Toast.LENGTH_SHORT).show();
            repo.refreshAllFromServerAsync((ok, summary) -> {
                if (getContext() != null) Toast.makeText(getContext(), summary, Toast.LENGTH_SHORT).show();
            });
        });

        view.findViewById(R.id.btnPosCustomerDetails).setOnClickListener(v -> showCustomerAndPaymentDialog());
        view.findViewById(R.id.btnViewCart).setOnClickListener(v -> showCartEditorDialog());
        view.findViewById(R.id.btnSaveOnly).setOnClickListener(v -> submitOrder(false));
        view.findViewById(R.id.btnSaveAndPrint).setOnClickListener(v -> submitOrder(true));

        repo.observeCategories().observe(getViewLifecycleOwner(), cats -> {
            allCategories.clear();
            if (cats != null) allCategories.addAll(cats);
            rebuildCategoryChips();
        });

        repo.observeMenuItems().observe(getViewLifecycleOwner(), items -> {
            allMenuItems.clear();
            if (items != null) allMenuItems.addAll(items);
            if (allMenuItems.isEmpty() && !autoSyncTriggered && repo.getNetworkMonitor().isOnline()) {
                autoSyncTriggered = true;
                repo.refreshAllFromServerAsync(null);
            }
            applyMenuFilter();
        });

        repo.observeTables().observe(getViewLifecycleOwner(), tables -> {
            allTables.clear();
            if (tables != null) allTables.addAll(tables);
        });

        selectOrderType("takeaway");
        updateCartBar();
    }

    private void selectOrderType(String type) {
        selectedOrderType = type;
        if (!"dine_in".equals(type)) {
            selectedTableId = null;
            selectedTableLabel = null;
        }
        btnTakeaway.setAlpha("takeaway".equals(type) ? 1.0f : 0.6f);
        btnDineIn.setAlpha("dine_in".equals(type) ? 1.0f : 0.6f);
        btnDelivery.setAlpha("delivery".equals(type) ? 1.0f : 0.6f);
        updateCartBar();
    }

    private void showTablePickerIfNeeded() {
        if (allTables.isEmpty()) {
            Toast.makeText(requireContext(), "No tables cached yet. Sync once while online.", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] labels = new String[allTables.size()];
        for (int i = 0; i < allTables.size(); i++) {
            DiningTableEntity t = allTables.get(i);
            labels[i] = TableStateResolver.formatTableDisplayLabel(t.tableNumber, t.label)
                    + " (" + (t.status != null ? t.status.toUpperCase(Locale.US) : "FREE") + ")";
        }
        new AlertDialog.Builder(requireContext())
                .setTitle("Select Dining Table")
                .setItems(labels, (d, which) -> {
                    DiningTableEntity t = allTables.get(which);
                    selectedTableId = t.id;
                    selectedTableLabel = TableStateResolver.formatTableDisplayLabel(t.tableNumber, t.label);
                    updateCartBar();
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void rebuildCategoryChips() {
        if (getContext() == null) return;
        llCategoryChips.removeAllViews();
        addCategoryChip("ALL", "All Menu");
        for (MenuCategoryEntity c : allCategories) {
            addCategoryChip(c.id, c.name);
        }
    }

    private void addCategoryChip(String id, String label) {
        MaterialButton chip = new MaterialButton(requireContext());
        chip.setText(label);
        chip.setAllCaps(false);
        chip.setTextSize(11f);
        chip.setAlpha(id.equals(selectedCategoryId) ? 1.0f : 0.65f);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.setMarginEnd(6);
        chip.setLayoutParams(lp);
        chip.setOnClickListener(v -> {
            selectedCategoryId = id;
            selectedCategoryName = label;
            rebuildCategoryChips();
            applyMenuFilter();
        });
        llCategoryChips.addView(chip);
    }

    private void applyMenuFilter() {
        List<MenuItemEntity> filtered = new ArrayList<>();
        for (MenuItemEntity item : allMenuItems) {
            if (!"ALL".equals(selectedCategoryId)) {
                boolean matchCat = selectedCategoryId.equals(item.categoryId)
                        || (item.categoryName != null && item.categoryName.equalsIgnoreCase(selectedCategoryId))
                        || (item.categoryName != null && selectedCategoryName != null
                        && item.categoryName.equalsIgnoreCase(selectedCategoryName));
                if (!matchCat) continue;
            }
            if (!searchQuery.isEmpty()) {
                String hay = ((item.name != null ? item.name : "") + " "
                        + (item.categoryName != null ? item.categoryName : "")).toLowerCase(Locale.US);
                if (!hay.contains(searchQuery)) continue;
            }
            filtered.add(item);
        }
        menuAdapter.submitList(filtered);

        if (filtered.isEmpty()) {
            llEmptyMenu.setVisibility(View.VISIBLE);
            tvEmptyMessage.setText(allMenuItems.isEmpty()
                    ? "No menu items cached yet.\nTap Sync Menu Now to pull live menu."
                    : "No dishes match this category/search.");
        } else {
            llEmptyMenu.setVisibility(View.GONE);
        }
    }

    private void onMenuItemTapped(MenuItemEntity item) {
        if (!item.available) {
            Toast.makeText(requireContext(), item.name + " is currently marked unavailable.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            if (item.variantsJson != null && !item.variantsJson.trim().isEmpty()) {
                JSONArray variants = new JSONArray(item.variantsJson);
                if (variants.length() > 0) {
                    String[] labels = new String[variants.length()];
                    for (int i = 0; i < variants.length(); i++) {
                        JSONObject v = variants.getJSONObject(i);
                        labels[i] = v.optString("label", "Option") + " — " + FormatUtils.formatPkr(v.optDouble("pricePkr", item.pricePkr));
                    }
                    new AlertDialog.Builder(requireContext())
                            .setTitle(item.name)
                            .setItems(labels, (d, which) -> {
                                JSONObject chosen = variants.optJSONObject(which);
                                if (chosen != null) {
                                    addItemToCart(item.id, item.name, chosen.optString("label", ""), chosen.optDouble("pricePkr", item.pricePkr));
                                }
                            })
                            .show();
                    return;
                }
            }
        } catch (Exception ignored) {}

        addItemToCart(item.id, item.name, "", item.pricePkr);
    }

    private void addItemToCart(String id, String name, String variant, double price) {
        String key = id + "::" + variant;
        for (CartLineAdapter.CartLine l : cart) {
            if (l.key().equals(key)) {
                l.quantity++;
                updateCartBar();
                return;
            }
        }
        CartLineAdapter.CartLine nl = new CartLineAdapter.CartLine();
        nl.itemId = id;
        nl.name = name;
        nl.variant = variant;
        nl.unitPricePkr = price;
        nl.quantity = 1;
        cart.add(nl);
        updateCartBar();
    }

    private double computeCartSubtotal() {
        double sum = 0;
        for (CartLineAdapter.CartLine l : cart) sum += l.lineTotal();
        return sum;
    }

    private int computeTotalQty() {
        int q = 0;
        for (CartLineAdapter.CartLine l : cart) q += l.quantity;
        return q;
    }

    private void updateCartBar() {
        String prefix = "dine_in".equals(selectedOrderType) && selectedTableLabel != null
                ? (selectedTableLabel + " • ")
                : (selectedOrderType.toUpperCase(Locale.US) + " • ");
        if (cart.isEmpty()) {
            tvCartSummary.setText(prefix + "Tap menu items to add");
        } else {
            double deliveryFee = "delivery".equals(selectedOrderType) ? repo.getPrefs().getDefaultDeliveryFeePkr() : 0;
            double total = Math.max(0, computeCartSubtotal() - discountPkr + deliveryFee);
            tvCartSummary.setText(prefix + computeTotalQty() + " items • " + FormatUtils.formatPkr(total)
                    + (discountPkr > 0 ? " (-" + (int) discountPkr + ")" : ""));
        }
    }

    private void showCustomerAndPaymentDialog() {
        if (getContext() == null) return;
        ScrollView sv = new ScrollView(requireContext());
        LinearLayout form = new LinearLayout(requireContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(44, 24, 44, 12);
        sv.addView(form);

        EditText etName = new EditText(requireContext());
        etName.setHint("Customer Name (optional)");
        etName.setText(customerName);
        form.addView(etName);

        EditText etPhone = new EditText(requireContext());
        etPhone.setHint("Phone (e.g. 0300-1234567)");
        etPhone.setInputType(InputType.TYPE_CLASS_PHONE);
        etPhone.setText(customerPhone);
        form.addView(etPhone);

        EditText etAddress = new EditText(requireContext());
        etAddress.setHint("Delivery Address (for Delivery)");
        etAddress.setText(deliveryAddress);
        form.addView(etAddress);

        String[] methods = new String[]{"cash", "easypaisa", "jazzcash", "bank_transfer", "card"};
        Spinner spMethod = new Spinner(requireContext());
        spMethod.setAdapter(new ArrayAdapter<>(requireContext(), android.R.layout.simple_spinner_dropdown_item,
                new String[]{"Cash", "EasyPaisa", "JazzCash", "Bank Transfer", "Card"}));
        for (int i = 0; i < methods.length; i++) {
            if (methods[i].equalsIgnoreCase(paymentMethod)) {
                spMethod.setSelection(i);
                break;
            }
        }
        form.addView(spMethod);

        EditText etDiscount = new EditText(requireContext());
        etDiscount.setHint("Discount PKR (0)");
        etDiscount.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        if (discountPkr > 0) etDiscount.setText(String.valueOf((long) discountPkr));
        form.addView(etDiscount);

        EditText etNotes = new EditText(requireContext());
        etNotes.setHint("Kitchen / Order Notes");
        etNotes.setText(orderNotes);
        form.addView(etNotes);

        new AlertDialog.Builder(requireContext())
                .setTitle("Customer, Payment & Discount")
                .setView(sv)
                .setPositiveButton("Apply", (d, w) -> {
                    customerName = etName.getText().toString().trim();
                    customerPhone = etPhone.getText().toString().trim();
                    deliveryAddress = etAddress.getText().toString().trim();
                    paymentMethod = methods[Math.max(0, spMethod.getSelectedItemPosition())];
                    orderNotes = etNotes.getText().toString().trim();
                    try {
                        String ds = etDiscount.getText().toString().trim();
                        discountPkr = ds.isEmpty() ? 0 : Math.max(0, Double.parseDouble(ds));
                    } catch (Exception ignored) {
                        discountPkr = 0;
                    }
                    updateCartBar();
                })
                .setNeutralButton("Clear", (d, w) -> {
                    customerName = "";
                    customerPhone = "";
                    deliveryAddress = "";
                    paymentMethod = "cash";
                    discountPkr = 0;
                    orderNotes = "";
                    updateCartBar();
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void showCartEditorDialog() {
        if (cart.isEmpty()) {
            Toast.makeText(requireContext(), "Cart is empty.", Toast.LENGTH_SHORT).show();
            return;
        }
        RecyclerView rv = new RecyclerView(requireContext());
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setPadding(24, 16, 24, 16);
        CartLineAdapter[] adapterRef = new CartLineAdapter[1];
        adapterRef[0] = new CartLineAdapter((pos, delta) -> {
            if (pos < 0 || pos >= cart.size()) return;
            cart.get(pos).quantity += delta;
            if (cart.get(pos).quantity <= 0) cart.remove(pos);
            adapterRef[0].submitList(cart);
            updateCartBar();
        });
        adapterRef[0].submitList(cart);
        rv.setAdapter(adapterRef[0]);

        new AlertDialog.Builder(requireContext())
                .setTitle("Edit POS Cart (" + FormatUtils.formatPkr(computeCartSubtotal()) + ")")
                .setView(rv)
                .setPositiveButton("Done", null)
                .setNeutralButton("Clear Cart", (d, w) -> {
                    cart.clear();
                    updateCartBar();
                })
                .show();
    }

    private void submitOrder(boolean printAfterSave) {
        if (cart.isEmpty()) {
            Toast.makeText(requireContext(), "Add items to the cart first.", Toast.LENGTH_SHORT).show();
            return;
        }
        if ("dine_in".equals(selectedOrderType) && (selectedTableId == null || selectedTableId.isEmpty())) {
            showTablePickerIfNeeded();
            return;
        }

        double subtotal = computeCartSubtotal();
        double deliveryFee = "delivery".equals(selectedOrderType) ? repo.getPrefs().getDefaultDeliveryFeePkr() : 0;
        double finalTotal = Math.max(0, subtotal - discountPkr + deliveryFee);
        JSONArray itemsArr = new JSONArray();
        for (CartLineAdapter.CartLine l : cart) {
            try {
                JSONObject jo = new JSONObject();
                jo.put("id", l.itemId);
                jo.put("name", l.name);
                jo.put("variant", l.variant);
                jo.put("price", l.unitPricePkr);
                jo.put("quantity", l.quantity);
                jo.put("lineTotal", l.lineTotal());
                itemsArr.put(jo);
            } catch (Exception ignored) {}
        }

        String payStatus = "dine_in".equals(selectedOrderType) ? "unpaid" : "paid";
        double paidAmount = "dine_in".equals(selectedOrderType) ? 0 : finalTotal;
        String finalCustomerName = !customerName.isEmpty()
                ? customerName
                : ("dine_in".equals(selectedOrderType) && selectedTableLabel != null
                        ? (selectedTableLabel + " Guest")
                        : "Counter Customer");

        repo.createOrderOfflineFirst(
                selectedOrderType,
                "counter_pos",
                selectedTableId,
                selectedTableLabel,
                "dine_in".equals(selectedOrderType) ? 2 : 0,
                finalCustomerName,
                customerPhone,
                deliveryAddress,
                "",
                null,
                null,
                paymentMethod,
                payStatus,
                subtotal,
                discountPkr,
                deliveryFee,
                paidAmount,
                itemsArr.toString(),
                orderNotes,
                null,
                (ok, order, msg) -> {
                    if (getContext() == null) return;
                    Toast.makeText(getContext(), msg, Toast.LENGTH_SHORT).show();
                    if (ok && order != null) {
                        cart.clear();
                        customerName = "";
                        customerPhone = "";
                        deliveryAddress = "";
                        discountPkr = 0;
                        orderNotes = "";
                        updateCartBar();
                        if (printAfterSave) {
                            String docType = "dine_in".equals(order.orderType)
                                    ? EscPosFormatter.DOC_KITCHEN_TICKET
                                    : EscPosFormatter.DOC_COUNTER_POS;
                            repo.getPrinterManager().enqueueAndPrintOrder(
                                    getContext(), order, docType, false,
                                    (job, pMsg) -> {
                                        if (getContext() != null) {
                                            Toast.makeText(getContext(), pMsg, Toast.LENGTH_SHORT).show();
                                        }
                                    });
                        }
                    }
                }
        );
    }
}
