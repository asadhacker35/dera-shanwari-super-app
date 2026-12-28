package com.derashanwari.counter.ui.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.ui.activities.TableDetailActivity;
import com.derashanwari.counter.ui.adapters.TableCardAdapter;
import com.derashanwari.counter.utils.TableStateResolver;

import java.util.ArrayList;
import java.util.List;

public class TablesFragment extends Fragment {

    private CounterRepository repo;
    private TableCardAdapter adapter;
    private final List<DiningTableEntity> allTables = new ArrayList<>();
    private final List<CounterOrderEntity> allOrders = new ArrayList<>();
    private String filterMode = "all";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_tables, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        SwipeRefreshLayout swipe = view.findViewById(R.id.swipeTables);
        RecyclerView rv = view.findViewById(R.id.rvTablesGrid);
        rv.setLayoutManager(new GridLayoutManager(requireContext(), 2));

        adapter = new TableCardAdapter(table -> {
            Intent i = new Intent(requireContext(), TableDetailActivity.class);
            i.putExtra(TableDetailActivity.EXTRA_TABLE_ID, table.id);
            startActivity(i);
        });
        rv.setAdapter(adapter);

        view.findViewById(R.id.btnTablesFilterAll).setOnClickListener(v -> { filterMode = "all"; applyFilter(); });
        view.findViewById(R.id.btnTablesFilterOccupied).setOnClickListener(v -> { filterMode = "occupied"; applyFilter(); });
        view.findViewById(R.id.btnTablesFilterFree).setOnClickListener(v -> { filterMode = "available"; applyFilter(); });

        repo.observeTables().observe(getViewLifecycleOwner(), list -> {
            allTables.clear();
            if (list != null) allTables.addAll(list);
            applyFilter();
        });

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

    private void applyFilter() {
        List<DiningTableEntity> filtered = new ArrayList<>();
        for (DiningTableEntity t : allTables) {
            boolean isOccupied = TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(t.status) || t.activeOrderId != null;
            if ("occupied".equals(filterMode) && !isOccupied) continue;
            if ("available".equals(filterMode) && isOccupied) continue;
            filtered.add(t);
        }
        adapter.submitData(filtered, allOrders);
    }
}
