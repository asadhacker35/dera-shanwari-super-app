package com.derashanwari.counter.ui.fragments;

import android.os.Bundle;
import android.text.InputType;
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

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.ui.adapters.OfferCardAdapter;
import com.derashanwari.counter.utils.FormatUtils;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.SetOptions;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Counter Daily Offers Manager (Parity with Web Staff Counter Portal OffersManagerView).
 * Syncs directly with named Firestore collection "dailyOffers".
 */
public class OffersFragment extends Fragment {

    private FirebaseFirestore firestore;
    private OfferCardAdapter adapter;
    private SwipeRefreshLayout swipeRefresh;
    private TextView tvEmpty;
    private TextView tvSubtitle;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_offers, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        firestore = CounterApp.getInstance().getFirestore();

        swipeRefresh = view.findViewById(R.id.swipeOffers);
        tvEmpty = view.findViewById(R.id.tvOffersEmpty);
        tvSubtitle = view.findViewById(R.id.tvOffersSubtitle);
        RecyclerView rv = view.findViewById(R.id.rvOffersList);
        rv.setLayoutManager(new LinearLayoutManager(requireContext()));

        adapter = new OfferCardAdapter(new OfferCardAdapter.OnOfferActionListener() {
            @Override
            public void onToggleOffer(OfferCardAdapter.DailyOfferItem offer) {
                toggleOfferPublished(offer);
            }

            @Override
            public void onEditOffer(OfferCardAdapter.DailyOfferItem offer) {
                showOfferEditorDialog(offer);
            }

            @Override
            public void onDeleteOffer(OfferCardAdapter.DailyOfferItem offer) {
                confirmDeleteOffer(offer);
            }
        });
        rv.setAdapter(adapter);

        view.findViewById(R.id.btnAddOffer).setOnClickListener(v -> showOfferEditorDialog(null));
        swipeRefresh.setOnRefreshListener(this::loadOffers);

        loadOffers();
    }

    private void loadOffers() {
        if (firestore == null) {
            swipeRefresh.setRefreshing(false);
            tvEmpty.setVisibility(View.VISIBLE);
            tvEmpty.setText("Firestore not initialized. Check google-services.json.");
            return;
        }
        swipeRefresh.setRefreshing(true);
        firestore.collection("dailyOffers").get()
                .addOnSuccessListener(snap -> {
                    if (getContext() == null) return;
                    swipeRefresh.setRefreshing(false);
                    List<OfferCardAdapter.DailyOfferItem> list = new ArrayList<>();
                    int liveCount = 0;
                    for (DocumentSnapshot doc : snap.getDocuments()) {
                        OfferCardAdapter.DailyOfferItem item = new OfferCardAdapter.DailyOfferItem();
                        item.id = doc.getId();
                        item.title = doc.getString("title");
                        if (item.title == null || item.title.trim().isEmpty()) {
                            item.title = doc.getString("name");
                        }
                        item.description = doc.getString("description");
                        item.regularPricePkr = readDouble(doc, "regularPricePkr", readDouble(doc, "originalPricePkr", 0));
                        item.discountedPricePkr = readDouble(doc, "discountedPricePkr", readDouble(doc, "pricePkr", 0));
                        Boolean pub = doc.getBoolean("published");
                        Boolean avail = doc.getBoolean("available");
                        Boolean act = doc.getBoolean("active");
                        item.published = !Boolean.FALSE.equals(pub) && !Boolean.FALSE.equals(avail) && !Boolean.FALSE.equals(act);
                        if (item.published) liveCount++;
                        item.badge = doc.getString("badge");
                        list.add(item);
                    }
                    adapter.submitList(list);
                    tvEmpty.setVisibility(list.isEmpty() ? View.VISIBLE : View.GONE);
                    tvSubtitle.setText(list.size() + " offers total • " + liveCount + " live on Customer menu");
                })
                .addOnFailureListener(e -> {
                    if (getContext() == null) return;
                    swipeRefresh.setRefreshing(false);
                    Toast.makeText(getContext(), "Could not load offers: " + e.getMessage(), Toast.LENGTH_LONG).show();
                });
    }

    private void showOfferEditorDialog(@Nullable OfferCardAdapter.DailyOfferItem existing) {
        if (getContext() == null) return;
        LinearLayout form = new LinearLayout(requireContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(44, 24, 44, 12);

        EditText etTitle = new EditText(requireContext());
        etTitle.setHint("Offer Title (e.g. Family Shinwari Platter)");
        if (existing != null && existing.title != null) etTitle.setText(existing.title);
        form.addView(etTitle);

        EditText etDesc = new EditText(requireContext());
        etDesc.setHint("Description (items included)");
        if (existing != null && existing.description != null) etDesc.setText(existing.description);
        form.addView(etDesc);

        EditText etRegular = new EditText(requireContext());
        etRegular.setHint("Regular Price (PKR)");
        etRegular.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        if (existing != null && existing.regularPricePkr > 0) {
            etRegular.setText(String.valueOf((long) existing.regularPricePkr));
        }
        form.addView(etRegular);

        EditText etDiscounted = new EditText(requireContext());
        etDiscounted.setHint("Offer / Discounted Price (PKR)");
        etDiscounted.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        if (existing != null && existing.discountedPricePkr > 0) {
            etDiscounted.setText(String.valueOf((long) existing.discountedPricePkr));
        }
        form.addView(etDiscounted);

        EditText etBadge = new EditText(requireContext());
        etBadge.setHint("Badge (optional, e.g. Today Special)");
        if (existing != null && existing.badge != null) etBadge.setText(existing.badge);
        form.addView(etBadge);

        new AlertDialog.Builder(requireContext())
                .setTitle(existing == null ? "Create Daily Offer" : "Edit Daily Offer")
                .setView(form)
                .setPositiveButton("Save Offer", (d, w) -> {
                    String title = etTitle.getText().toString().trim();
                    String desc = etDesc.getText().toString().trim();
                    double reg = parseDouble(etRegular.getText().toString().trim(), 0);
                    double disc = parseDouble(etDiscounted.getText().toString().trim(), -1);
                    String badge = etBadge.getText().toString().trim();

                    if (title.isEmpty()) {
                        Toast.makeText(requireContext(), "Offer title is required.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    if (disc < 0) {
                        Toast.makeText(requireContext(), "Enter a valid offer price in PKR.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    if (reg < disc) reg = disc;
                    saveOfferToFirestore(existing != null ? existing.id : null, title, desc, reg, disc, badge,
                            existing == null || existing.published);
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void saveOfferToFirestore(
            @Nullable String docId,
            String title,
            String description,
            double regularPrice,
            double discountedPrice,
            String badge,
            boolean published
    ) {
        if (firestore == null) return;
        String id = (docId != null && !docId.trim().isEmpty()) ? docId : ("offer_" + System.currentTimeMillis());
        int discountPct = regularPrice > discountedPrice && regularPrice > 0
                ? (int) Math.round(((regularPrice - discountedPrice) / regularPrice) * 100.0)
                : 0;
        String nowIso = FormatUtils.nowIso();

        Map<String, Object> payload = new HashMap<>();
        payload.put("id", id);
        payload.put("title", title);
        payload.put("description", description);
        payload.put("regularPricePkr", regularPrice);
        payload.put("discountedPricePkr", discountedPrice);
        payload.put("discountPercent", discountPct);
        payload.put("badge", badge);
        payload.put("published", published);
        payload.put("available", published);
        payload.put("active", published);
        payload.put("updatedAt", nowIso);
        if (docId == null) {
            payload.put("createdAt", nowIso);
        }

        firestore.collection("dailyOffers").document(id).set(payload, SetOptions.merge())
                .addOnSuccessListener(v -> {
                    if (getContext() != null) {
                        Toast.makeText(getContext(), "Offer saved & synced.", Toast.LENGTH_SHORT).show();
                        loadOffers();
                    }
                })
                .addOnFailureListener(e -> {
                    if (getContext() != null) {
                        Toast.makeText(getContext(), "Failed to save offer: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                });
    }

    private void toggleOfferPublished(OfferCardAdapter.DailyOfferItem offer) {
        if (firestore == null || offer == null || offer.id == null) return;
        boolean nextState = !offer.published;
        Map<String, Object> patch = new HashMap<>();
        patch.put("title", offer.title != null && !offer.title.isEmpty() ? offer.title : "Daily Offer");
        patch.put("discountedPricePkr", Math.max(0, offer.discountedPricePkr));
        patch.put("published", nextState);
        patch.put("available", nextState);
        patch.put("active", nextState);
        patch.put("updatedAt", FormatUtils.nowIso());

        firestore.collection("dailyOffers").document(offer.id).set(patch, SetOptions.merge())
                .addOnSuccessListener(v -> {
                    if (getContext() != null) {
                        Toast.makeText(getContext(), nextState ? "Offer published." : "Offer paused.", Toast.LENGTH_SHORT).show();
                        loadOffers();
                    }
                })
                .addOnFailureListener(e -> {
                    if (getContext() != null) {
                        Toast.makeText(getContext(), "Update failed: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                });
    }

    private void confirmDeleteOffer(OfferCardAdapter.DailyOfferItem offer) {
        if (getContext() == null || firestore == null || offer == null || offer.id == null) return;
        new AlertDialog.Builder(requireContext())
                .setTitle("Delete Offer?")
                .setMessage("Remove \"" + offer.title + "\" from Daily Offers?")
                .setPositiveButton("Delete", (d, w) ->
                        firestore.collection("dailyOffers").document(offer.id).delete()
                                .addOnSuccessListener(v -> {
                                    if (getContext() != null) {
                                        Toast.makeText(getContext(), "Offer deleted.", Toast.LENGTH_SHORT).show();
                                        loadOffers();
                                    }
                                })
                                .addOnFailureListener(e -> {
                                    if (getContext() != null) {
                                        Toast.makeText(getContext(), "Delete failed: " + e.getMessage(), Toast.LENGTH_LONG).show();
                                    }
                                }))
                .setNegativeButton("Cancel", null)
                .show();
    }

    private static double readDouble(DocumentSnapshot doc, String key, double fallback) {
        Object val = doc.get(key);
        if (val instanceof Number) return ((Number) val).doubleValue();
        if (val instanceof String) {
            return parseDouble((String) val, fallback);
        }
        return fallback;
    }

    private static double parseDouble(String raw, double fallback) {
        if (raw == null || raw.trim().isEmpty()) return fallback;
        try {
            return Double.parseDouble(raw.trim());
        } catch (Exception e) {
            return fallback;
        }
    }
}
