package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.adapters.TableAdapter;
import com.shanwari.admin.models.DiningTable;
import com.shanwari.admin.repositories.TableRepository;
import com.shanwari.admin.utils.FormatUtils;

import java.util.List;

public class TablesFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final TableRepository tableRepo = new TableRepository();
    private TableAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_list_screen, container, false);
        swipe = v.findViewById(R.id.swipeList);
        txtEmpty = v.findViewById(R.id.txtEmptyState);
        RecyclerView rv = v.findViewById(R.id.recyclerList);
        adapter = new TableAdapter(this::onTableClicked);
        rv.setLayoutManager(new GridLayoutManager(requireContext(), 2));
        rv.setAdapter(adapter);
        swipe.setOnRefreshListener(this::loadTables);
        loadTables();
        return v;
    }

    @Override
    public void onRefreshRequested() { loadTables(); }

    private void loadTables() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        tableRepo.fetchTables(requireContext(), new TableRepository.TablesCallback() {
            @Override
            public void onSuccess(List<DiningTable> tables) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                adapter.submitList(tables);
                txtEmpty.setVisibility(tables.isEmpty() ? View.VISIBLE : View.GONE);
            }
            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void onTableClicked(DiningTable t) {
        String msg = "Status: " + (t.isOccupied() ? "OCCUPIED" : "FREE")
                + "\nFloor: " + t.floorName
                + "\nSeats: " + t.seats
                + (t.activeBillPkr > 0 ? "\nActive Bill: " + FormatUtils.formatPkr(t.activeBillPkr) : "");
        AlertDialog.Builder b = new AlertDialog.Builder(requireContext())
                .setTitle(getString(R.string.dlg_table, FormatUtils.safeText(t.label, t.tableCode)))
                .setMessage(msg)
                .setNegativeButton(R.string.dlg_close, null);
        if (t.isOccupied()) {
            b.setPositiveButton(R.string.dlg_release_table, (d, w) -> confirmRelease(t));
        }
        b.show();
    }

    private void confirmRelease(DiningTable t) {
        new AlertDialog.Builder(requireContext())
                .setTitle(R.string.dlg_release_table_q)
                .setMessage(getString(R.string.dlg_release_table_msg, t.label))
                .setPositiveButton(R.string.dlg_release, (d, w) -> tableRepo.freeTable(requireContext(), t.id, new TableRepository.ActionCallback() {
                    @Override public void onSuccess(String message) {
                        Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
                        loadTables();
                    }
                    @Override public void onError(String message) {
                        Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show();
                    }
                }))
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }
}
