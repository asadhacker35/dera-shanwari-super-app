package com.shanwari.admin.fragments;

import android.content.Intent;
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
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.activities.OrderDetailActivity;
import com.shanwari.admin.adapters.OrderAdapter;
import com.shanwari.admin.models.Order;
import com.shanwari.admin.repositories.OrderRepository;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class OrdersFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final OrderRepository orderRepo = new OrderRepository();
    private final List<Order> allOrders = new ArrayList<>();
    private OrderAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;
    private String selectedFilter = "all";
    private String searchQuery = "";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_list_screen, container, false);
        swipe = v.findViewById(R.id.swipeList);
        txtEmpty = v.findViewById(R.id.txtEmptyState);
        RecyclerView rv = v.findViewById(R.id.recyclerList);
        EditText edtSearch = v.findViewById(R.id.edtSearch);
        edtSearch.setVisibility(View.VISIBLE);
        edtSearch.setHint(R.string.dlg_search_orders);
        v.findViewById(R.id.scrollChips).setVisibility(View.VISIBLE);
        ChipGroup chips = v.findViewById(R.id.chipGroupFilter);

        String[] filters = {"all", "pending", "preparing", "ready", "dispatched", "completed", "cancelled"};
        int[] labels = {R.string.status_all, R.string.status_new, R.string.status_preparing, R.string.status_ready, R.string.status_on_way, R.string.status_completed, R.string.status_cancelled};
        for (int i = 0; i < filters.length; i++) {
            final String fKey = filters[i];
            Chip chip = new Chip(requireContext());
            chip.setText(labels[i]);
            chip.setCheckable(true);
            chip.setChecked(i == 0);
            chip.setOnClickListener(c -> {
                selectedFilter = fKey;
                applyFilter();
            });
            chips.addView(chip);
        }

        adapter = new OrderAdapter(order -> {
            Intent intent = new Intent(requireContext(), OrderDetailActivity.class);
            intent.putExtra(OrderDetailActivity.EXTRA_ORDER, order);
            startActivity(intent);
        });
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setAdapter(adapter);

        edtSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                searchQuery = s == null ? "" : s.toString().trim().toLowerCase(Locale.US);
                applyFilter();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        swipe.setOnRefreshListener(this::loadOrders);
        loadOrders();
        return v;
    }

    @Override
    public void onResume() {
        super.onResume();
        if (!allOrders.isEmpty()) loadOrders();
    }

    @Override
    public void onRefreshRequested() { loadOrders(); }

    private void loadOrders() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        orderRepo.fetchOrders(requireContext(), 200, new OrderRepository.OrdersCallback() {
            @Override
            public void onSuccess(List<Order> orders) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                allOrders.clear();
                allOrders.addAll(orders);
                applyFilter();
            }
            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void applyFilter() {
        List<Order> filtered = new ArrayList<>();
        for (Order o : allOrders) {
            if (!"all".equals(selectedFilter) && !selectedFilter.equalsIgnoreCase(o.status)) continue;
            if (!searchQuery.isEmpty()) {
                String hay = (o.orderNumber + " " + o.customerName + " " + o.customerPhone + " " + o.tableLabel).toLowerCase(Locale.US);
                if (!hay.contains(searchQuery)) continue;
            }
            filtered.add(o);
        }
        adapter.submitList(filtered);
        txtEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
    }
}
