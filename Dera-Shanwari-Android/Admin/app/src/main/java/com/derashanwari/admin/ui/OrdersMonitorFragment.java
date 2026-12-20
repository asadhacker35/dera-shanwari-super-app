package com.derashanwari.admin.ui;

import android.app.AlertDialog;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.derashanwari.admin.R;
import com.derashanwari.admin.adapters.AdminOrderAdapter;
import com.derashanwari.admin.databinding.FragmentOrdersBinding;
import com.derashanwari.admin.models.OrderModel;
import com.derashanwari.admin.repository.AdminRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class OrdersMonitorFragment extends Fragment {

    private static final String[] FILTERS = {"All", "Pending", "Preparing", "Ready", "Dispatched", "Completed", "Bumped"};

    private FragmentOrdersBinding binding;
    private AdminRepository repository;
    private AdminOrderAdapter adapter;
    private ListenerRegistration registration;

    private List<OrderModel> allOrders = new ArrayList<>();
    private String selectedFilter = "All";
    private String searchQuery = "";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        binding = FragmentOrdersBinding.inflate(inflater, container, false);
        repository = new AdminRepository();
        adapter = new AdminOrderAdapter(this::showManageOrderDialog);

        binding.rvAdminOrders.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvAdminOrders.setAdapter(adapter);

        buildFilterChips();
        binding.etOrderSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                searchQuery = s != null ? s.toString().trim().toLowerCase(Locale.US) : "";
                applyFilters();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        registration = repository.listenOrders(new AdminRepository.DataCallback<OrderModel>() {
            @Override
            public void onData(List<OrderModel> items) {
                allOrders = items;
                applyFilters();
            }

            @Override
            public void onError(Exception e) {
                if (getContext() != null) {
                    Toast.makeText(getContext(), "Failed to load orders: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            }
        });

        return binding.getRoot();
    }

    private void buildFilterChips() {
        binding.llStageFilters.removeAllViews();
        for (String f : FILTERS) {
            TextView chip = new TextView(requireContext());
            chip.setText(f);
            chip.setTextSize(12f);
            chip.setPadding(28, 14, 28, 14);
            boolean active = f.equals(selectedFilter);
            chip.setBackgroundResource(active ? R.drawable.bg_chip_active : R.drawable.bg_chip_inactive);
            chip.setTextColor(ContextCompat.getColor(requireContext(), active ? R.color.white : R.color.admin_text));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMarginEnd(14);
            chip.setLayoutParams(lp);
            chip.setOnClickListener(v -> {
                selectedFilter = f;
                buildFilterChips();
                applyFilters();
            });
            binding.llStageFilters.addView(chip);
        }
    }

    private void applyFilters() {
        if (binding == null) return;
        List<OrderModel> filtered = new ArrayList<>();
        for (OrderModel o : allOrders) {
            boolean stageMatch;
            if ("All".equals(selectedFilter)) {
                stageMatch = true;
            } else if ("Bumped".equals(selectedFilter)) {
                stageMatch = o.bumpedIncomplete;
            } else {
                stageMatch = selectedFilter.equalsIgnoreCase(o.status);
            }
            if (!stageMatch) continue;

            if (!searchQuery.isEmpty()) {
                String hay = (o.orderNumber + " " + (o.customerName != null ? o.customerName : "") +
                        " " + (o.customerPhone != null ? o.customerPhone : "") +
                        " " + (o.tableLabel != null ? o.tableLabel : "")).toLowerCase(Locale.US);
                if (!hay.contains(searchQuery)) continue;
            }
            filtered.add(o);
        }
        adapter.submitList(filtered);
        binding.tvOrdersEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void showManageOrderDialog(OrderModel order) {
        List<String> actions = new ArrayList<>();
        actions.add("Mark Preparing");
        actions.add("Mark Ready");
        actions.add("Mark Completed");
        if ("pending_verification".equals(order.paymentVerificationStatus)) {
            actions.add("Verify Online Payment");
        }
        if (order.bumpedIncomplete) {
            actions.add("Resolve Bumped Exception");
        }
        actions.add("Cancel Order (Override)");

        new AlertDialog.Builder(requireContext())
                .setTitle("Order #" + order.orderNumber)
                .setItems(actions.toArray(new String[0]), (d, idx) -> {
                    String choice = actions.get(idx);
                    if ("Mark Preparing".equals(choice)) {
                        repository.updateOrderStatus(order.id, "preparing");
                    } else if ("Mark Ready".equals(choice)) {
                        repository.updateOrderStatus(order.id, "ready");
                    } else if ("Mark Completed".equals(choice)) {
                        repository.updateOrderStatus(order.id, "completed");
                    } else if ("Verify Online Payment".equals(choice)) {
                        repository.verifyOnlinePayment(order.id, order.totalPkr);
                    } else if ("Resolve Bumped Exception".equals(choice)) {
                        repository.resolveBumpedOrder(order.id, "Resolved by Super Admin on Android");
                    } else if ("Cancel Order (Override)".equals(choice)) {
                        repository.updateOrderStatus(order.id, "cancelled");
                    }
                    Toast.makeText(requireContext(), "Updated #" + order.orderNumber, Toast.LENGTH_SHORT).show();
                })
                .setNegativeButton("Close", null)
                .show();
    }

    @Override
    public void onDestroyView() {
        super.onDestroyView();
        if (registration != null) registration.remove();
        binding = null;
    }
}
