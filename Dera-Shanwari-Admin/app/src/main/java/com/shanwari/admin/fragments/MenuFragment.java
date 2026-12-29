package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.floatingactionbutton.FloatingActionButton;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.adapters.MenuItemAdapter;
import com.shanwari.admin.models.MenuItem;
import com.shanwari.admin.repositories.MenuRepository;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class MenuFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final MenuRepository menuRepo = new MenuRepository();
    private final List<MenuItem> allItems = new ArrayList<>();
    private MenuItemAdapter adapter;
    private SwipeRefreshLayout swipe;
    private TextView txtEmpty;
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
        edtSearch.setHint(R.string.dlg_search_dishes);

        FloatingActionButton fab = v.findViewById(R.id.fabAdd);
        fab.setVisibility(View.VISIBLE);
        fab.setOnClickListener(btn -> openDishDialog(null));

        adapter = new MenuItemAdapter(new MenuItemAdapter.Listener() {
            @Override
            public void onEdit(MenuItem item) { openDishDialog(item); }
            @Override
            public void onToggleAvailable(MenuItem item, boolean available) {
                item.available = available;
                menuRepo.toggleAvailability(item.id, available, new MenuRepository.SaveCallback() {
                    @Override public void onSuccess() {}
                    @Override public void onError(String message) {
                        Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
                    }
                });
            }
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

        swipe.setOnRefreshListener(this::loadMenu);
        loadMenu();
        return v;
    }

    @Override
    public void onRefreshRequested() { loadMenu(); }

    private void loadMenu() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        menuRepo.fetchMenuItems(new MenuRepository.ItemsCallback() {
            @Override
            public void onSuccess(List<MenuItem> items) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                allItems.clear();
                allItems.addAll(items);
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
        List<MenuItem> out = new ArrayList<>();
        for (MenuItem m : allItems) {
            if (!searchQuery.isEmpty()) {
                String hay = (m.name + " " + m.categoryName + " " + m.primaryCategory).toLowerCase(Locale.US);
                if (!hay.contains(searchQuery)) continue;
            }
            out.add(m);
        }
        adapter.submitList(out);
        txtEmpty.setVisibility(out.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void openDishDialog(@Nullable MenuItem existing) {
        LinearLayout form = new LinearLayout(requireContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(48, 24, 48, 8);

        EditText edtName = makeField("Dish Name", existing != null ? existing.name : "", InputType.TYPE_CLASS_TEXT);
        EditText edtCat = makeField("Category (e.g. Karahi, BBQ, Tandoor)", existing != null ? existing.categoryName : "Pakistani Food", InputType.TYPE_CLASS_TEXT);
        EditText edtPrice = makeField("Base Price (PKR)", existing != null ? String.valueOf((int) existing.pricePkr) : "", InputType.TYPE_CLASS_NUMBER);
        EditText edtHalf = makeField("Half Variant PKR (optional)", existing != null && existing.halfPricePkr > 0 ? String.valueOf((int) existing.halfPricePkr) : "", InputType.TYPE_CLASS_NUMBER);
        EditText edtFull = makeField("Full Variant PKR (optional)", existing != null && existing.fullPricePkr > 0 ? String.valueOf((int) existing.fullPricePkr) : "", InputType.TYPE_CLASS_NUMBER);
        EditText edtKg = makeField("KG Variant PKR (optional)", existing != null && existing.kgPricePkr > 0 ? String.valueOf((int) existing.kgPricePkr) : "", InputType.TYPE_CLASS_NUMBER);
        EditText edtDesc = makeField("Description", existing != null ? existing.description : "", InputType.TYPE_CLASS_TEXT);
        EditText edtImg = makeField("Image HTTPS URL (optional)", existing != null ? existing.imageUrl : "", InputType.TYPE_TEXT_VARIATION_URI);

        form.addView(edtName); form.addView(edtCat); form.addView(edtPrice);
        form.addView(edtHalf); form.addView(edtFull); form.addView(edtKg);
        form.addView(edtDesc); form.addView(edtImg);

        new AlertDialog.Builder(requireContext())
                .setTitle(existing == null ? R.string.dlg_add_dish : R.string.dlg_edit_dish)
                .setView(form)
                .setPositiveButton(R.string.dlg_save, (d, w) -> {
                    MenuItem item = existing != null ? existing : new MenuItem();
                    item.name = edtName.getText().toString().trim();
                    item.categoryName = edtCat.getText().toString().trim();
                    item.pricePkr = parseDouble(edtPrice.getText().toString());
                    item.halfPricePkr = parseDouble(edtHalf.getText().toString());
                    item.fullPricePkr = parseDouble(edtFull.getText().toString());
                    item.kgPricePkr = parseDouble(edtKg.getText().toString());
                    item.description = edtDesc.getText().toString().trim();
                    item.imageUrl = edtImg.getText().toString().trim();
                    if (item.name.isEmpty()) {
                        Toast.makeText(getContext(), R.string.java_dish_name_is_required, Toast.LENGTH_SHORT).show();
                        return;
                    }
                    menuRepo.saveMenuItem(item, new MenuRepository.SaveCallback() {
                        @Override public void onSuccess() {
                            Toast.makeText(getContext(), R.string.java_dish_saved, Toast.LENGTH_SHORT).show();
                            loadMenu();
                        }
                        @Override public void onError(String message) {
                            Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show();
                        }
                    });
                })
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    private EditText makeField(String hint, String value, int inputType) {
        EditText e = new EditText(requireContext());
        e.setHint(hint);
        e.setText(value);
        e.setInputType(inputType);
        return e;
    }

    private double parseDouble(String s) {
        try { return Double.parseDouble(s.trim()); } catch (Exception e) { return 0; }
    }
}
