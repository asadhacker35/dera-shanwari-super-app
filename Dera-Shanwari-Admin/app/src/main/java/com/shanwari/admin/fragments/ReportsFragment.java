package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;

import com.google.android.material.card.MaterialCardView;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.data.local.AdminDatabase;
import com.shanwari.admin.data.local.CachedPayloadEntity;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Admin Reports & Business Intelligence screen matching DemoAdminWorkspace.tsx "Reports" tab.
 */
public class ReportsFragment extends Fragment implements MainActivity.RefreshableFragment {
    private TextView txtGross;
    private TextView txtSettled;
    private TextView txtCompleted;
    private TextView txtAvg;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        ScrollView scroll = new ScrollView(requireContext());
        scroll.setBackgroundColor(ContextCompat.getColor(requireContext(), R.color.ds_bg));
        int pad = (int) (14 * getResources().getDisplayMetrics().density);

        LinearLayout root = new LinearLayout(requireContext());
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad, pad, pad, pad);

        TextView eyebrow = new TextView(requireContext());
        eyebrow.setText(R.string.java_business_intelligence);
        eyebrow.setTextSize(11);
        eyebrow.setLetterSpacing(0.06f);
        eyebrow.setTypeface(eyebrow.getTypeface(), android.graphics.Typeface.BOLD);
        eyebrow.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_accent_text));
        root.addView(eyebrow);

        TextView title = new TextView(requireContext());
        title.setText(R.string.java_department_daily_sales_report);
        title.setTextSize(20);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        title.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text));
        root.addView(title);

        MaterialCardView kpi = new MaterialCardView(requireContext());
        kpi.setRadius(16 * getResources().getDisplayMetrics().density);
        kpi.setCardElevation(0);
        kpi.setStrokeWidth((int) getResources().getDisplayMetrics().density);
        kpi.setStrokeColor(ContextCompat.getColor(requireContext(), R.color.ds_border));
        kpi.setCardBackgroundColor(ContextCompat.getColor(requireContext(), R.color.ds_surface));
        kpi.setContentPadding(pad, pad, pad, pad);
        LinearLayout.LayoutParams klp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        klp.topMargin = pad;

        LinearLayout inner = new LinearLayout(requireContext());
        inner.setOrientation(LinearLayout.VERTICAL);
        txtGross = addStatRow(inner, "GROSS SALES", "Rs 0", R.color.ds_text);
        txtSettled = addStatRow(inner, "SETTLED PAYMENTS", "Rs 0", R.color.status_success);
        txtCompleted = addStatRow(inner, "COMPLETED ORDERS", "0", R.color.ds_text);
        txtAvg = addStatRow(inner, "AVG ORDER VALUE", "Rs 0", R.color.ds_accent);
        kpi.addView(inner);
        root.addView(kpi, klp);

        scroll.addView(root);
        computeFromCache();
        return scroll;
    }

    private TextView addStatRow(LinearLayout parent, String label, String val, int colorRes) {
        TextView l = new TextView(requireContext());
        l.setText(label);
        l.setTextSize(11);
        l.setLetterSpacing(0.06f);
        l.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text_subtle));
        l.setPadding(0, (int) (8 * getResources().getDisplayMetrics().density), 0, 0);
        parent.addView(l);

        TextView v = new TextView(requireContext());
        v.setText(val);
        v.setTextSize(20);
        v.setTypeface(v.getTypeface(), android.graphics.Typeface.BOLD);
        v.setTextColor(ContextCompat.getColor(requireContext(), colorRes));
        parent.addView(v);
        return v;
    }

    @Override
    public void onRefreshRequested() {
        computeFromCache();
    }

    private void computeFromCache() {
        AdminDatabase.IO_EXECUTOR.execute(() -> {
            CachedPayloadEntity cached = AdminDatabase.getInstance(requireContext()).adminDao().getCacheSync("orders");
            double gross = 0;
            double settled = 0;
            int completed = 0;
            int total = 0;
            if (cached != null && cached.jsonPayload != null) {
                try {
                    JSONArray arr = new JSONArray(cached.jsonPayload);
                    total = arr.length();
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o == null) continue;
                        double t = o.optDouble("totalPkr", 0);
                        gross += t;
                        settled += o.optDouble("paidPkr", 0);
                        String st = o.optString("status", "").toLowerCase();
                        if ("completed".equals(st) || "delivered".equals(st)) completed++;
                    }
                } catch (Throwable ignored) {}
            }
            final double fGross = gross;
            final double fSettled = settled;
            final int fCompleted = completed;
            final double fAvg = total > 0 ? gross / total : 0;
            if (isAdded()) {
                requireActivity().runOnUiThread(() -> {
                    txtGross.setText(txtGross.getContext().getString(R.string.java_rs, Math.round(fGross)));
                    txtSettled.setText(txtSettled.getContext().getString(R.string.java_rs, Math.round(fSettled)));
                    txtCompleted.setText(String.valueOf(fCompleted));
                    txtAvg.setText(txtAvg.getContext().getString(R.string.java_rs, Math.round(fAvg)));
                });
            }
        });
    }
}
