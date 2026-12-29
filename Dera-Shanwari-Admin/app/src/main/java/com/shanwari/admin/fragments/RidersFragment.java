package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;

import com.google.android.material.card.MaterialCardView;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;

/**
 * Admin Riders & COD Monitoring screen matching DemoAdminWorkspace.tsx "Riders & COD" tab.
 */
public class RidersFragment extends Fragment implements MainActivity.RefreshableFragment {
    private LinearLayout listContainer;
    private TextView txtEmpty;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        LinearLayout root = new LinearLayout(requireContext());
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(ContextCompat.getColor(requireContext(), R.color.ds_bg));
        int pad = (int) (14 * getResources().getDisplayMetrics().density);
        root.setPadding(pad, pad, pad, pad);

        TextView eyebrow = new TextView(requireContext());
        eyebrow.setText(R.string.java_fleet_cash_on_delivery);
        eyebrow.setTextSize(11);
        eyebrow.setLetterSpacing(0.06f);
        eyebrow.setTypeface(eyebrow.getTypeface(), android.graphics.Typeface.BOLD);
        eyebrow.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_accent_text));
        root.addView(eyebrow);

        TextView title = new TextView(requireContext());
        title.setText(R.string.java_riders_delivery_monitoring);
        title.setTextSize(20);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        title.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text));
        root.addView(title);

        android.widget.ScrollView scroll = new android.widget.ScrollView(requireContext());
        listContainer = new LinearLayout(requireContext());
        listContainer.setOrientation(LinearLayout.VERTICAL);
        listContainer.setPadding(0, pad, 0, pad);
        scroll.addView(listContainer);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        txtEmpty = new TextView(requireContext());
        txtEmpty.setText(R.string.java_no_rider_records_synced_yet_pull_down_or);
        txtEmpty.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text_subtle));
        txtEmpty.setTextSize(13);
        listContainer.addView(txtEmpty);

        loadRiders();
        return root;
    }

    @Override
    public void onRefreshRequested() {
        loadRiders();
    }

    private void loadRiders() {
        FirebaseFirestore db = AdminApp.getInstance() != null ? AdminApp.getInstance().getFirestore() : null;
        if (db == null) return;
        db.collection("riders").limit(100).get().addOnSuccessListener(snap -> {
            if (!isAdded()) return;
            listContainer.removeAllViews();
            if (snap.isEmpty()) {
                listContainer.addView(txtEmpty);
                return;
            }
            for (DocumentSnapshot doc : snap.getDocuments()) {
                String name = doc.getString("name");
                String phone = doc.getString("phone");
                String vehicle = doc.getString("vehicle");
                boolean online = Boolean.TRUE.equals(doc.getBoolean("online"))
                        || Boolean.TRUE.equals(doc.getBoolean("isOnline"));
                long delivered = doc.getLong("deliveredToday") != null ? doc.getLong("deliveredToday") : 0;
                double codHeld = doc.getDouble("codHeldPkr") != null ? doc.getDouble("codHeldPkr") : 0;
                addRiderCard(name == null ? doc.getId() : name,
                        phone == null ? "" : phone,
                        vehicle == null ? "Delivery Bike" : vehicle,
                        online, delivered, codHeld);
            }
        });
    }

    private void addRiderCard(String name, String phone, String vehicle, boolean online, long delivered, double codHeld) {
        MaterialCardView card = new MaterialCardView(requireContext());
        card.setRadius(16 * getResources().getDisplayMetrics().density);
        card.setCardElevation(0);
        card.setStrokeWidth((int) getResources().getDisplayMetrics().density);
        card.setStrokeColor(ContextCompat.getColor(requireContext(), R.color.ds_border));
        card.setCardBackgroundColor(ContextCompat.getColor(requireContext(), R.color.ds_surface));
        int p = (int) (14 * getResources().getDisplayMetrics().density);
        card.setContentPadding(p, p, p, p);

        LinearLayout inner = new LinearLayout(requireContext());
        inner.setOrientation(LinearLayout.VERTICAL);

        TextView head = new TextView(requireContext());
        head.setText(head.getContext().getString(R.string.java_text_2, name, head.getContext().getString((online ? R.string.java_online : R.string.java_offline_3))));
        head.setTextSize(15);
        head.setTypeface(head.getTypeface(), android.graphics.Typeface.BOLD);
        head.setTextColor(ContextCompat.getColor(requireContext(), online ? R.color.status_success : R.color.ds_text_subtle));
        inner.addView(head);

        TextView sub = new TextView(requireContext());
        sub.setText(vehicle + (phone.isEmpty() ? "" : " · " + phone));
        sub.setTextSize(12);
        sub.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text_muted));
        inner.addView(sub);

        TextView metrics = new TextView(requireContext());
        metrics.setText(metrics.getContext().getString(R.string.java_delivered_cod_held_rs, delivered, Math.round(codHeld)));
        metrics.setTextSize(13);
        metrics.setTypeface(metrics.getTypeface(), android.graphics.Typeface.BOLD);
        metrics.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_accent_text));
        metrics.setPadding(0, (int) (8 * getResources().getDisplayMetrics().density), 0, 0);
        inner.addView(metrics);

        card.addView(inner);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = (int) (10 * getResources().getDisplayMetrics().density);
        listContainer.addView(card, lp);
    }
}
