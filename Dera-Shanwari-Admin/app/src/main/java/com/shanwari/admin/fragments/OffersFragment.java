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
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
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
import com.google.android.material.switchmaterial.SwitchMaterial;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.adapters.GenericRowAdapter;
import com.shanwari.admin.models.DailyOffer;
import com.shanwari.admin.repositories.OfferRepository;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Daily offers and promotional banners manager backed by Firestore dailyOffers collection.
 */
public class OffersFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final OfferRepository offerRepo = new OfferRepository();
    private final List<DailyOffer> allOffers = new ArrayList<>();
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
        edtSearch.setHint(R.string.dlg_search_offers);

        FloatingActionButton fab = v.findViewById(R.id.fabAdd);
        fab.setVisibility(View.VISIBLE);
        fab.setContentDescription(getString(R.string.dlg_add_offer));
        fab.setOnClickListener(view -> openOfferEditor(null));

        RecyclerView rv = v.findViewById(R.id.recyclerList);
        adapter = new GenericRowAdapter(row -> {
            if (row.payload instanceof DailyOffer) {
                openOfferEditor((DailyOffer) row.payload);
            }
        });
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));
        rv.setAdapter(adapter);

        edtSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { applyFilter(); }
            @Override public void afterTextChanged(Editable s) {}
        });

        swipe.setOnRefreshListener(this::loadOffers);
        loadOffers();
        return v;
    }

    @Override
    public void onRefreshRequested() {
        loadOffers();
    }

    private void loadOffers() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        offerRepo.fetchOffers(new OfferRepository.OffersCallback() {
            @Override
            public void onSuccess(List<DailyOffer> offers) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                allOffers.clear();
                if (offers != null) allOffers.addAll(offers);
                applyFilter();
            }

            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                txtEmpty.setVisibility(View.VISIBLE);
                txtEmpty.setText(FormatUtils.safeText(message, txtEmpty.getContext().getString(R.string.java_unable_to_load_offers)));
                Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void applyFilter() {
        String q = edtSearch.getText() == null ? "" : edtSearch.getText().toString().trim().toLowerCase(Locale.US);
        List<GenericRowAdapter.Row> rows = new ArrayList<>();
        for (DailyOffer o : allOffers) {
            String hay = (o.title + " " + o.description).toLowerCase(Locale.US);
            if (!q.isEmpty() && !hay.contains(q)) continue;

            String discount = "percent".equalsIgnoreCase(o.discountType)
                    ? (Math.round(o.discountValue) + "% OFF")
                    : (FormatUtils.formatPkr(o.discountValue) + " OFF");

            StringBuilder sub = new StringBuilder(discount);
            if (!o.description.isEmpty()) sub.append(" · ").append(o.description);
            if (!o.validUntil.isEmpty()) sub.append("\nValid until: ").append(o.validUntil);

            rows.add(new GenericRowAdapter.Row(
                    FormatUtils.safeText(o.title, "Untitled Offer"),
                    sub.toString(),
                    o.active ? "ACTIVE" : "PAUSED",
                    o.active ? R.color.status_success_bg : R.color.status_neutral_bg,
                    o.active ? R.color.status_success : R.color.status_neutral,
                    o
            ));
        }

        adapter.submitList(rows);
        if (rows.isEmpty()) {
            txtEmpty.setVisibility(View.VISIBLE);
            txtEmpty.setText((q.isEmpty() ? txtEmpty.getContext().getString(R.string.java_no_daily_offers_created_yet_tap_to_add) : txtEmpty.getContext().getString(R.string.java_no_offers_match, q)));
        } else {
            txtEmpty.setVisibility(View.GONE);
        }
    }

    private void openOfferEditor(@Nullable DailyOffer existing) {
        if (!isAdded()) return;
        boolean isNew = existing == null;
        DailyOffer draft = isNew ? new DailyOffer() : existing;

        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        ScrollView scroll = new ScrollView(requireContext());
        LinearLayout form = new LinearLayout(requireContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(pad, pad / 2, pad, pad / 2);
        scroll.addView(form);

        EditText edtTitle = makeInput("Offer Title", draft.title, InputType.TYPE_CLASS_TEXT);
        EditText edtDesc = makeInput("Description", draft.description, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        EditText edtValue = makeInput("Discount Value (number)", draft.discountValue > 0 ? String.valueOf(draft.discountValue) : "", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText edtBanner = makeInput("Banner Image URL (https://...)", draft.bannerUrl, InputType.TYPE_TEXT_VARIATION_URI);
        EditText edtValidUntil = makeInput("Valid Until (YYYY-MM-DD)", draft.validUntil, InputType.TYPE_CLASS_TEXT);

        RadioGroup rgType = new RadioGroup(requireContext());
        rgType.setOrientation(LinearLayout.HORIZONTAL);
        RadioButton rbPercent = new RadioButton(requireContext());
        rbPercent.setText(R.string.java_percent);
        rbPercent.setId(View.generateViewId());
        RadioButton rbFixed = new RadioButton(requireContext());
        rbFixed.setText(R.string.java_fixed_pkr);
        rbFixed.setId(View.generateViewId());
        rgType.addView(rbPercent);
        rgType.addView(rbFixed);
        if ("fixed".equalsIgnoreCase(draft.discountType)) rbFixed.setChecked(true);
        else rbPercent.setChecked(true);

        SwitchMaterial switchActive = new SwitchMaterial(requireContext());
        switchActive.setText(R.string.java_offer_active);
        switchActive.setChecked(draft.active);

        form.addView(edtTitle);
        form.addView(edtDesc);
        form.addView(rgType);
        form.addView(edtValue);
        form.addView(edtBanner);
        form.addView(edtValidUntil);
        form.addView(switchActive);

        AlertDialog.Builder b = new AlertDialog.Builder(requireContext())
                .setTitle(isNew ? R.string.dlg_new_daily_offer : R.string.dlg_edit_offer)
                .setView(scroll)
                .setNegativeButton(R.string.dlg_cancel, null)
                .setPositiveButton(R.string.dlg_save, null);

        if (!isNew) {
            b.setNeutralButton(draft.active ? R.string.dlg_pause : R.string.dlg_activate, (d, w) -> {
                offerRepo.toggleActive(draft.id, !draft.active, new OfferRepository.SaveCallback() {
                    @Override
                    public void onSuccess() {
                        if (!isAdded()) return;
                        Toast.makeText(requireContext(), (!draft.active ? R.string.java_offer_activated : R.string.java_offer_paused), Toast.LENGTH_SHORT).show();
                        loadOffers();
                    }

                    @Override
                    public void onError(String message) {
                        if (!isAdded()) return;
                        Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
                    }
                });
            });
        }

        AlertDialog dialog = b.create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(btn -> {
            String title = edtTitle.getText().toString().trim();
            if (title.isEmpty()) {
                edtTitle.setError(getString(R.string.dlg_title_required));
                return;
            }
            double value = 0;
            String rawVal = edtValue.getText().toString().trim();
            if (!rawVal.isEmpty()) {
                try {
                    value = Double.parseDouble(rawVal);
                } catch (NumberFormatException e) {
                    edtValue.setError(getString(R.string.dlg_enter_valid_number));
                    return;
                }
            }
            if (value < 0) {
                edtValue.setError(getString(R.string.dlg_discount_not_negative));
                return;
            }
            String banner = edtBanner.getText().toString().trim();
            if (!banner.isEmpty() && !banner.toLowerCase(Locale.US).startsWith("https://")) {
                edtBanner.setError(getString(R.string.dlg_use_https_url));
                return;
            }

            DailyOffer toSave = new DailyOffer();
            toSave.id = draft.id;
            toSave.title = title;
            toSave.description = edtDesc.getText().toString().trim();
            toSave.discountType = rbFixed.isChecked() ? "fixed" : "percent";
            toSave.discountValue = value;
            toSave.bannerUrl = banner;
            toSave.validUntil = edtValidUntil.getText().toString().trim();
            toSave.active = switchActive.isChecked();

            offerRepo.saveOffer(toSave, new OfferRepository.SaveCallback() {
                @Override
                public void onSuccess() {
                    if (!isAdded()) return;
                    dialog.dismiss();
                    Toast.makeText(requireContext(), R.string.java_offer_saved, Toast.LENGTH_SHORT).show();
                    loadOffers();
                }

                @Override
                public void onError(String message) {
                    if (!isAdded()) return;
                    Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
                }
            });
        }));
        dialog.show();
    }

    private EditText makeInput(String hint, String value, int inputType) {
        EditText edt = new EditText(requireContext());
        edt.setHint(hint);
        edt.setText(value == null ? "" : value);
        edt.setInputType(inputType);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = Math.round(8 * getResources().getDisplayMetrics().density);
        edt.setLayoutParams(lp);
        return edt;
    }
}
