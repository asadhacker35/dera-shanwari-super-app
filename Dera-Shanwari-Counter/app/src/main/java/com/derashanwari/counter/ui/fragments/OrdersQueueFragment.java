package com.derashanwari.counter.ui.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.ui.activities.OrderDetailActivity;
import com.derashanwari.counter.ui.adapters.OrderCardAdapter;
import com.derashanwari.counter.utils.CounterStateMachine;
import com.google.android.material.button.MaterialButton;

import java.util.ArrayList;
import java.util.List;

/**
 * Counter Order Queue with 5-stage operational pipeline + History filter:
 * New | Preparing | Ready | On Way | COD Collect | All / History
 */
public class OrdersQueueFragment extends Fragment {

    private CounterRepository repo;
    private OrderCardAdapter adapter;
    private final List<CounterOrderEntity> allOrders = new ArrayList<>();
    private String selectedStage = "all_active";

    private LinearLayout llTabs;
    private TextView tvEmpty;

    private static final String[] STAGE_KEYS = {
            "all_active", CounterStateMachine.STAGE_NEW, CounterStateMachine.STAGE_PREPARING,
            CounterStateMachine.STAGE_READY, CounterStateMachine.STAGE_ON_WAY,
            CounterStateMachine.STAGE_COD_UNPAID, "history"
    };
    private static final int[] STAGE_LABELS = {
            R.string.status_active, R.string.status_new, R.string.status_preparing,
            R.string.status_ready, R.string.status_on_way, R.string.status_cod_collect,
            R.string.status_history
    };

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_orders_queue, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        llTabs = view.findViewById(R.id.llOrderStageTabs);
        tvEmpty = view.findViewById(R.id.tvOrdersEmpty);
        SwipeRefreshLayout swipe = view.findViewById(R.id.swipeOrders);
        RecyclerView rv = view.findViewById(R.id.rvOrdersQueue);

        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new OrderCardAdapter(new OrderCardAdapter.OnOrderInteractionListener() {
            @Override
            public void onOrderClicked(CounterOrderEntity order) {
                Intent i = new Intent(requireContext(), OrderDetailActivity.class);
                i.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, order.id);
                startActivity(i);
            }

            @Override
            public void onQuickAdvanceClicked(CounterOrderEntity order, String nextStatus) {
                String payOverride = "completed".equals(nextStatus) ? "paid" : null;
                repo.updateOrderStatusOfflineFirst(order.id, nextStatus, payOverride, (ok, updated, msg) -> {
                    if (getContext() != null) Toast.makeText(getContext(), msg, Toast.LENGTH_SHORT).show();
                });
            }
        });
        rv.setAdapter(adapter);

        rebuildTabs();

        repo.observeOrders().observe(getViewLifecycleOwner(), list -> {
            allOrders.clear();
            if (list != null) allOrders.addAll(list);
            applyFilter();
        });

        swipe.setOnRefreshListener(() -> repo.refreshAllFromServerAsync((ok, summary) -> {
            swipe.setRefreshing(false);
            if (getContext() != null) Toast.makeText(getContext(), summary, Toast.LENGTH_SHORT).show();
        }));
    }

    private void rebuildTabs() {
        if (getContext() == null) return;
        llTabs.removeAllViews();
        for (int i = 0; i < STAGE_KEYS.length; i++) {
            final String tabKey = STAGE_KEYS[i];
            MaterialButton b = new MaterialButton(requireContext());
            b.setText(STAGE_LABELS[i]);
            b.setAllCaps(false);
            b.setTextSize(11f);
            b.setAlpha(tabKey.equals(selectedStage) ? 1.0f : 0.6f);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            lp.setMarginEnd(6);
            b.setLayoutParams(lp);
            b.setOnClickListener(v -> {
                selectedStage = tabKey;
                rebuildTabs();
                applyFilter();
            });
            llTabs.addView(b);
        }
    }

    private void applyFilter() {
        List<CounterOrderEntity> filtered = new ArrayList<>();
        for (CounterOrderEntity o : allOrders) {
            String stage = CounterStateMachine.resolvePipelineStage(o.status, o.paymentMethod, o.paymentStatus);
            if ("all_active".equals(selectedStage)) {
                if (!CounterStateMachine.STAGE_COMPLETED.equals(stage) && !CounterStateMachine.STAGE_CANCELLED.equals(stage)) {
                    filtered.add(o);
                }
            } else if ("history".equals(selectedStage)) {
                if (CounterStateMachine.STAGE_COMPLETED.equals(stage) || CounterStateMachine.STAGE_CANCELLED.equals(stage)) {
                    filtered.add(o);
                }
            } else if (selectedStage.equals(stage)) {
                filtered.add(o);
            }
        }
        adapter.submitList(filtered);
        tvEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
    }
}
