package com.shanwari.admin.fragments;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.adapters.GenericRowAdapter;
import com.shanwari.admin.models.CustomerRecord;
import com.shanwari.admin.repositories.CustomerRepository;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Customer directory merging Firestore customer profiles with Supabase order history summaries.
 */
public class CustomersFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final CustomerRepository customerRepo = new CustomerRepository();
    private final List<CustomerRecord> allCustomers = new ArrayList<>();
    private GenericRowAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;
    private EditText edtSearch;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_list_screen, container, false);
        swipe = v.findViewById(R.id.swipeList);
        txtEmpty = v.findViewById(R.id.txtEmptyState);
        edtSearch = v.findViewById(R.id.edtSearch);
        edtSearch.setVisibility(View.VISIBLE);
        edtSearch.setHint(R.string.dlg_search_customer);

        RecyclerView rv = v.findViewById(R.id.recyclerList);
        adapter = new GenericRowAdapter(row -> {
            if (row.payload instanceof CustomerRecord) {
                showCustomerDialog((CustomerRecord) row.payload);
            }
        });
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setAdapter(adapter);

        edtSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { applyFilter(); }
            @Override public void afterTextChanged(Editable s) {}
        });

        swipe.setOnRefreshListener(this::loadCustomers);
        loadCustomers();
        return v;
    }

    @Override
    public void onRefreshRequested() {
        loadCustomers();
    }

    private void loadCustomers() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        customerRepo.fetchCustomers(requireContext(), new CustomerRepository.CustomersCallback() {
            @Override
            public void onSuccess(List<CustomerRecord> customers) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                allCustomers.clear();
                if (customers != null) {
                    allCustomers.addAll(customers);
                    Collections.sort(allCustomers, (a, b) -> Double.compare(b.totalSpentPkr, a.totalSpentPkr));
                }
                applyFilter();
            }

            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                txtEmpty.setVisibility(View.VISIBLE);
                txtEmpty.setText(FormatUtils.safeText(message, txtEmpty.getContext().getString(R.string.java_unable_to_load_customers)));
                Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void applyFilter() {
        String q = edtSearch.getText() == null ? "" : edtSearch.getText().toString().trim().toLowerCase(Locale.US);
        List<GenericRowAdapter.Row> rows = new ArrayList<>();
        for (CustomerRecord c : allCustomers) {
            String hay = (c.name + " " + c.phone + " " + c.email + " " + c.address).toLowerCase(Locale.US);
            if (!q.isEmpty() && !hay.contains(q)) continue;

            StringBuilder sub = new StringBuilder();
            if (!c.phone.isEmpty()) sub.append(c.phone);
            if (!c.email.isEmpty()) {
                if (sub.length() > 0) sub.append(" · ");
                sub.append(c.email);
            }
            if (sub.length() > 0) sub.append("\n");
            sub.append(c.totalOrders).append(c.totalOrders == 1 ? " order" : " orders");
            if (c.totalSpentPkr > 0) {
                sub.append(" · ").append(FormatUtils.formatPkr(c.totalSpentPkr));
            }
            if (!c.lastOrderAt.isEmpty()) {
                sub.append(" · Last ").append(FormatUtils.formatIsoShort(c.lastOrderAt));
            }

            boolean repeat = c.totalOrders >= 3;
            String badge = c.totalOrders > 0 ? (c.totalOrders + " ORD") : "NEW";
            int bgRes = repeat ? R.color.status_success_bg : R.color.status_info_bg;
            int textRes = repeat ? R.color.status_success : R.color.status_info;

            rows.add(new GenericRowAdapter.Row(
                    FormatUtils.safeText(c.name, getString(R.string.dlg_customer)),
                    sub.toString(),
                    badge,
                    bgRes,
                    textRes,
                    c
            ));
        }

        adapter.submitList(rows);
        if (rows.isEmpty()) {
            txtEmpty.setVisibility(View.VISIBLE);
            txtEmpty.setText((q.isEmpty() ? txtEmpty.getContext().getString(R.string.java_no_customer_records_found) : txtEmpty.getContext().getString(R.string.java_no_customers_match, q)));
        } else {
            txtEmpty.setVisibility(View.GONE);
        }
    }

    private void showCustomerDialog(CustomerRecord c) {
        if (!isAdded()) return;
        StringBuilder msg = new StringBuilder();
        if (!c.phone.isEmpty()) msg.append("Phone: ").append(c.phone).append("\n");
        if (!c.email.isEmpty()) msg.append("Email: ").append(c.email).append("\n");
        if (!c.address.isEmpty()) msg.append("Address: ").append(c.address).append("\n");
        msg.append("Total Orders: ").append(c.totalOrders).append("\n");
        msg.append("Total Spend: ").append(FormatUtils.formatPkr(c.totalSpentPkr));
        if (!c.lastOrderAt.isEmpty()) {
            msg.append("\nLast Order: ").append(FormatUtils.formatIsoShort(c.lastOrderAt));
        }

        AlertDialog.Builder b = new AlertDialog.Builder(requireContext())
                .setTitle(FormatUtils.safeText(c.name, getString(R.string.dlg_customer)))
                .setMessage(msg.toString())
                .setNegativeButton(R.string.dlg_close, null);

        String dial = FormatUtils.sanitizePhone(c.phone);
        if (!dial.isEmpty()) {
            b.setPositiveButton(R.string.dlg_call, (d, w) -> {
                Intent intent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + dial));
                try {
                    startActivity(intent);
                } catch (Exception e) {
                    Toast.makeText(requireContext(), R.string.java_no_dialer_app_available, Toast.LENGTH_SHORT).show();
                }
            });
        }
        b.show();
    }
}
