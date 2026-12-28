package com.derashanwari.waiter.ui.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.DineInOrderEntity;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.ui.activities.TableOrderActivity;
import com.derashanwari.waiter.ui.adapters.DineInOrderAdapter;
import com.derashanwari.waiter.utils.EscPosFormatter;

public class ActiveOrdersFragment extends Fragment {

    private WaiterRepository repository;
    private DineInOrderAdapter adapter;
    private TextView tvEmpty;
    private SwipeRefreshLayout swipe;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_active_orders, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View v, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(v, savedInstanceState);
        repository = WaiterApp.getInstance().getRepository();

        swipe = v.findViewById(R.id.swipeActiveOrders);
        tvEmpty = v.findViewById(R.id.tvEmptyOrders);

        RecyclerView rv = v.findViewById(R.id.rvActiveOrders);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new DineInOrderAdapter(new DineInOrderAdapter.OnOrderActionListener() {
            @Override
            public void onOpenTable(DineInOrderEntity order) {
                Intent i = new Intent(requireContext(), TableOrderActivity.class);
                i.putExtra(TableOrderActivity.EXTRA_TABLE_ID, order.tableId);
                startActivity(i);
            }

            @Override
            public void onMarkServed(DineInOrderEntity order) {
                repository.markOrderServedOfflineFirst(order.id, (ok, msg, updated) ->
                        Toast.makeText(requireContext(), msg, Toast.LENGTH_SHORT).show());
            }

            @Override
            public void onPrintKot(DineInOrderEntity order) {
                repository.printOrderTicketOrBill(order, EscPosFormatter.DOC_KITCHEN_TICKET, true,
                        (dispatched, status, msg, job) ->
                                Toast.makeText(requireContext(), msg, Toast.LENGTH_LONG).show());
            }
        });
        rv.setAdapter(adapter);

        swipe.setOnRefreshListener(() -> {
            repository.triggerSilentSync();
            swipe.postDelayed(() -> swipe.setRefreshing(false), 900);
        });

        repository.observeDineInOrders().observe(getViewLifecycleOwner(), orders -> {
            adapter.submitList(orders);
            tvEmpty.setVisibility(adapter.getItemCount() == 0 ? View.VISIBLE : View.GONE);
        });
    }
}
