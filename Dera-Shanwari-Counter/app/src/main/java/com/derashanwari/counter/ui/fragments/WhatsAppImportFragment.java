package com.derashanwari.counter.ui.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.MenuItemEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;
import com.derashanwari.counter.utils.WhatsAppOrderParser;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Offline-Capable WhatsApp Order Importer.
 * Parses pasted WhatsApp text against cached Room menu items, flags uncertain/unresolved items,
 * prevents duplicate imports using deterministic messageFingerprint, saves to Room, prints KOT via RawBT,
 * and syncs automatically to Admin/Supabase.
 */
public class WhatsAppImportFragment extends Fragment {

    private CounterRepository repo;
    private final List<MenuItemEntity> cachedMenu = new ArrayList<>();
    private WhatsAppOrderParser.ParsedWhatsAppOrder lastParsed;

    private EditText etRawText;
    private LinearLayout llPreviewCard;
    private TextView tvWarning;
    private EditText etCustomerName;
    private EditText etCustomerPhone;
    private EditText etAddress;
    private TextView tvParsedItems;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_whatsapp_import, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        etRawText = view.findViewById(R.id.etWhatsAppText);
        llPreviewCard = view.findViewById(R.id.llWhatsAppPreviewCard);
        tvWarning = view.findViewById(R.id.tvWhatsAppWarning);
        etCustomerName = view.findViewById(R.id.etWaCustomerName);
        etCustomerPhone = view.findViewById(R.id.etWaCustomerPhone);
        etAddress = view.findViewById(R.id.etWaAddress);
        tvParsedItems = view.findViewById(R.id.tvWaParsedItems);

        repo.observeMenuItems().observe(getViewLifecycleOwner(), items -> {
            cachedMenu.clear();
            if (items != null) cachedMenu.addAll(items);
        });

        view.findViewById(R.id.btnParseWhatsApp).setOnClickListener(v -> runParse());
        view.findViewById(R.id.btnClearWhatsApp).setOnClickListener(v -> {
            etRawText.setText("");
            lastParsed = null;
            llPreviewCard.setVisibility(View.GONE);
        });
        view.findViewById(R.id.btnWaSaveOrder).setOnClickListener(v -> saveParsedOrder(false));
        view.findViewById(R.id.btnWaSaveAndPrint).setOnClickListener(v -> saveParsedOrder(true));
    }

    private void runParse() {
        String raw = etRawText.getText() != null ? etRawText.getText().toString().trim() : "";
        if (raw.isEmpty()) {
            Toast.makeText(requireContext(), "Paste a WhatsApp message first.", Toast.LENGTH_SHORT).show();
            return;
        }
        List<WhatsAppOrderParser.CatalogItem> catalog = buildCatalogFromMenu();
        lastParsed = WhatsAppOrderParser.parse(raw, catalog);

        llPreviewCard.setVisibility(View.VISIBLE);
        etCustomerName.setText(lastParsed.customerName);
        etCustomerPhone.setText(lastParsed.customerPhone);
        etAddress.setText(!lastParsed.deliveryAddress.isEmpty() ? lastParsed.deliveryAddress : lastParsed.tableHint);

        if (lastParsed.unresolvedCount > 0) {
            tvWarning.setVisibility(View.VISIBLE);
            tvWarning.setText(lastParsed.unresolvedCount + " item(s) could not be matched cleanly to the cached menu. Verify before saving — no prices were invented.");
        } else if (lastParsed.items.isEmpty()) {
            tvWarning.setVisibility(View.VISIBLE);
            tvWarning.setText("No menu items detected. Check format (e.g. '2x Chicken Karahi') or sync menu first.");
        } else {
            tvWarning.setVisibility(View.GONE);
        }

        StringBuilder sb = new StringBuilder();
        sb.append("Order Type: ").append(lastParsed.orderType.toUpperCase()).append('\n');
        for (WhatsAppOrderParser.ParsedLineItem item : lastParsed.items) {
            sb.append(item.resolved ? "[OK] " : "[CHECK] ")
                    .append(item.quantity).append("x ").append(item.matchedName);
            if (item.matchedVariant != null && !item.matchedVariant.isEmpty()) {
                sb.append(" (").append(item.matchedVariant).append(")");
            }
            sb.append(" — ")
                    .append(item.resolved ? FormatUtils.formatPkr(item.unitPricePkr * item.quantity) : "UNRESOLVED")
                    .append('\n');
        }
        sb.append("\nEstimated Subtotal: ").append(FormatUtils.formatPkr(lastParsed.estimatedSubtotalPkr));
        tvParsedItems.setText(sb.toString());
    }

    private List<WhatsAppOrderParser.CatalogItem> buildCatalogFromMenu() {
        List<WhatsAppOrderParser.CatalogItem> catalog = new ArrayList<>();
        for (MenuItemEntity m : cachedMenu) {
            boolean addedVariant = false;
            try {
                if (m.variantsJson != null && !m.variantsJson.trim().isEmpty()) {
                    JSONArray arr = new JSONArray(m.variantsJson);
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject v = arr.optJSONObject(i);
                        if (v == null) continue;
                        catalog.add(new WhatsAppOrderParser.CatalogItem(
                                m.id, m.name, v.optDouble("pricePkr", m.pricePkr), v.optString("label", "")));
                        addedVariant = true;
                    }
                }
            } catch (Exception ignored) {}
            if (!addedVariant) {
                catalog.add(new WhatsAppOrderParser.CatalogItem(m.id, m.name, m.pricePkr, ""));
            }
        }
        return catalog;
    }

    private void saveParsedOrder(boolean printKot) {
        if (lastParsed == null || lastParsed.items.isEmpty()) {
            Toast.makeText(requireContext(), "Parse a valid WhatsApp order first.", Toast.LENGTH_SHORT).show();
            return;
        }
        JSONArray itemsArr = new JSONArray();
        double subtotal = 0;
        for (WhatsAppOrderParser.ParsedLineItem it : lastParsed.items) {
            try {
                JSONObject jo = new JSONObject();
                jo.put("id", it.matchedItemId != null ? it.matchedItemId : "wa-custom");
                jo.put("name", it.matchedName);
                jo.put("variant", it.matchedVariant != null ? it.matchedVariant : "");
                jo.put("price", it.unitPricePkr);
                jo.put("quantity", it.quantity);
                jo.put("lineTotal", it.unitPricePkr * it.quantity);
                if (!it.resolved) jo.put("notes", "Verify manual price/item");
                itemsArr.put(jo);
                subtotal += it.unitPricePkr * it.quantity;
            } catch (Exception ignored) {}
        }

        double deliveryFee = "delivery".equals(lastParsed.orderType) ? repo.getPrefs().getDefaultDeliveryFeePkr() : 0;
        String custName = etCustomerName.getText() != null ? etCustomerName.getText().toString().trim() : "";
        String custPhone = etCustomerPhone.getText() != null ? etCustomerPhone.getText().toString().trim() : "";
        String addr = etAddress.getText() != null ? etAddress.getText().toString().trim() : "";

        repo.createOrderOfflineFirst(
                lastParsed.orderType,
                "whatsapp",
                null,
                lastParsed.tableHint,
                0,
                custName.isEmpty() ? "WhatsApp Customer" : custName,
                custPhone,
                addr,
                lastParsed.mapUrl,
                lastParsed.lat,
                lastParsed.lng,
                "cod",
                "unpaid",
                subtotal,
                0,
                deliveryFee,
                0,
                itemsArr.toString(),
                lastParsed.notes,
                lastParsed.fingerprint,
                (ok, order, msg) -> {
                    if (getContext() == null) return;
                    Toast.makeText(getContext(), msg, Toast.LENGTH_LONG).show();
                    if (ok && order != null) {
                        etRawText.setText("");
                        llPreviewCard.setVisibility(View.GONE);
                        lastParsed = null;
                        if (printKot) {
                            repo.getPrinterManager().enqueueAndPrintOrder(
                                    getContext(), order, EscPosFormatter.DOC_KITCHEN_TICKET, false,
                                    (job, pMsg) -> {
                                        if (getContext() != null) Toast.makeText(getContext(), pMsg, Toast.LENGTH_SHORT).show();
                                    });
                        }
                    }
                }
        );
    }
}
