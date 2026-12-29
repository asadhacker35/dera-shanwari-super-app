package com.derashanwari.waiter.ui.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.DineInOrderEntity;
import com.derashanwari.waiter.data.local.DiningTableEntity;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.data.repository.WaiterRepository;
import com.derashanwari.waiter.ui.activities.TableOrderActivity;
import com.derashanwari.waiter.ui.adapters.TableCardAdapter;
import com.derashanwari.waiter.utils.WaiterTableResolver;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class TablesFragment extends Fragment {

    private static final String[] FILTER_KEYS = {
            "ALL", "FREE", "OCCUPIED", "READY", "NOT_SERVED", "SERVED", "MINE"
    };
    private static final int[] FILTER_LABELS = {
            R.string.status_all_tables, R.string.status_free, R.string.status_occupied,
            R.string.status_ready_to_serve, R.string.status_not_served,
            R.string.status_served, R.string.status_my_tables
    };

    private WaiterRepository repository;
    private TableCardAdapter adapter;
    private TextView tvEmpty;
    private SwipeRefreshLayout swipe;
    private ChipGroup chipGroup;

    private String selectedFilter = "ALL";
    private List<DiningTableEntity> allTables = new ArrayList<>();
    private List<DineInOrderEntity> allOrders = new ArrayList<>();
    private WaiterSessionEntity currentSession;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_tables, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View v, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(v, savedInstanceState);
        repository = WaiterApp.getInstance().getRepository();

        swipe = v.findViewById(R.id.swipeTables);
        tvEmpty = v.findViewById(R.id.tvEmptyTables);
        chipGroup = v.findViewById(R.id.chipGroupTableFilter);

        RecyclerView rv = v.findViewById(R.id.rvTables);
        rv.setLayoutManager(new GridLayoutManager(requireContext(), 2));
        adapter = new TableCardAdapter(table -> {
            Intent intent = new Intent(requireContext(), TableOrderActivity.class);
            intent.putExtra(TableOrderActivity.EXTRA_TABLE_ID, table.id);
            startActivity(intent);
        });
        rv.setAdapter(adapter);

        buildFilterChips();

        swipe.setOnRefreshListener(() -> {
            repository.triggerSilentSync();
            swipe.postDelayed(() -> swipe.setRefreshing(false), 900);
        });

        repository.observeSession().observe(getViewLifecycleOwner(), s -> {
            currentSession = s;
            applyFilter();
        });
        repository.observeTables().observe(getViewLifecycleOwner(), tables -> {
            allTables = tables == null ? new ArrayList<>() : tables;
            applyFilter();
        });
        repository.observeDineInOrders().observe(getViewLifecycleOwner(), orders -> {
            allOrders = orders == null ? new ArrayList<>() : orders;
            applyFilter();
        });
    }

    private void buildFilterChips() {
        chipGroup.removeAllViews();
        for (int i = 0; i < FILTER_KEYS.length; i++) {
            final String filterKey = FILTER_KEYS[i];
            Chip chip = new Chip(requireContext());
            chip.setText(FILTER_LABELS[i]);
            chip.setCheckable(true);
            chip.setChecked(filterKey.equals(selectedFilter));
            chip.setOnClickListener(v -> {
                selectedFilter = filterKey;
                for (int i = 0; i < chipGroup.getChildCount(); i++) {
                    View c = chipGroup.getChildAt(i);
                    if (c instanceof Chip) ((Chip) c).setChecked(c == chip);
                }
                applyFilter();
            });
            chipGroup.addView(chip);
        }
    }

    private void applyFilter() {
        Map<String, DineInOrderEntity> byId = new HashMap<>();
        Map<String, DineInOrderEntity> byTable = new HashMap<>();
        for (DineInOrderEntity o : allOrders) {
            byId.put(o.id, o);
            if (o.serverOrderId != null) byId.put(o.serverOrderId, o);
            if (o.tableId != null && !"completed".equalsIgnoreCase(o.status) && !"cancelled".equalsIgnoreCase(o.status)) {
                byTable.put(o.tableId, o);
            }
        }

        String myEmail = currentSession != null && currentSession.email != null ? currentSession.email : "";
        List<DiningTableEntity> filtered = new ArrayList<>();
        for (DiningTableEntity t : allTables) {
            DineInOrderEntity ord = (t.activeOrderId != null && !t.activeOrderId.isEmpty()) ? byId.get(t.activeOrderId) : null;
            if (ord == null) ord = byTable.get(t.id);

            String vis = WaiterTableResolver.resolveVisualStatus(t.status, ord != null ? ord.id : t.activeOrderId, ord != null ? ord.status : null);
            String srv = WaiterTableResolver.resolveServingStatus(vis, ord != null ? ord.status : null, ord != null && ord.isServed);

            boolean match;
            switch (selectedFilter) {
                case "FREE": match = WaiterTableResolver.TABLE_FREE.equals(vis); break;
                case "OCCUPIED": match = WaiterTableResolver.TABLE_OCCUPIED.equals(vis); break;
                case "READY": match = WaiterTableResolver.SERVING_READY_TO_SERVE.equals(srv); break;
                case "NOT_SERVED": match = WaiterTableResolver.SERVING_NOT_SERVED.equals(srv); break;
                case "SERVED": match = WaiterTableResolver.SERVING_SERVED.equals(srv); break;
                case "MINE": match = !myEmail.isEmpty() && myEmail.equalsIgnoreCase(t.assignedWaiterEmail); break;
                default: match = true; break;
            }
            if (match) filtered.add(t);
        }

        adapter.submitData(filtered, allOrders);
        tvEmpty.setVisibility(filtered.isEmpty() ? View.VISIBLE : View.GONE);
    }
}
