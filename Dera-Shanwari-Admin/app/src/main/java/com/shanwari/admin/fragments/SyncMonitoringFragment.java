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

import com.google.android.material.button.MaterialButton;
import com.google.android.material.card.MaterialCardView;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.data.local.AdminDao;
import com.shanwari.admin.data.local.AdminDatabase;
import com.shanwari.admin.data.local.SyncHistoryEntity;
import com.shanwari.admin.sync.SyncScheduler;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Admin Operational & Sync Monitoring screen showing pending queue, conflicts, and sync history.
 */
public class SyncMonitoringFragment extends Fragment implements MainActivity.RefreshableFragment {
    private TextView txtSummary;
    private LinearLayout historyContainer;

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
        eyebrow.setText(R.string.java_sync_monitoring);
        eyebrow.setTextSize(11);
        eyebrow.setLetterSpacing(0.06f);
        eyebrow.setTypeface(eyebrow.getTypeface(), android.graphics.Typeface.BOLD);
        eyebrow.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_accent_text));
        root.addView(eyebrow);

        TextView title = new TextView(requireContext());
        title.setText(R.string.java_offline_queue_sync_history);
        title.setTextSize(20);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        title.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text));
        root.addView(title);

        txtSummary = new TextView(requireContext());
        txtSummary.setText(R.string.java_loading_queue_status);
        txtSummary.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text_muted));
        txtSummary.setPadding(0, pad / 2, 0, pad / 2);
        root.addView(txtSummary);

        MaterialButton btnSyncNow = new MaterialButton(requireContext());
        btnSyncNow.setText(R.string.java_sync_queue_now);
        btnSyncNow.setAllCaps(false);
        btnSyncNow.setCornerRadius((int) (12 * getResources().getDisplayMetrics().density));
        btnSyncNow.setBackgroundColor(ContextCompat.getColor(requireContext(), R.color.brand_primary));
        btnSyncNow.setTextColor(ContextCompat.getColor(requireContext(), R.color.on_brand_primary));
        btnSyncNow.setOnClickListener(v -> {
            SyncScheduler.enqueueImmediateSync(requireContext());
            loadState();
        });
        root.addView(btnSyncNow);

        historyContainer = new LinearLayout(requireContext());
        historyContainer.setOrientation(LinearLayout.VERTICAL);
        historyContainer.setPadding(0, pad, 0, pad);
        root.addView(historyContainer);

        scroll.addView(root);
        loadState();
        return scroll;
    }

    @Override
    public void onRefreshRequested() {
        loadState();
    }

    private void loadState() {
        AdminDatabase.IO_EXECUTOR.execute(() -> {
            AdminDao dao = AdminDatabase.getInstance(requireContext()).adminDao();
            int pending = dao.countPendingOpsSync();
            int conflicts = dao.countConflictOpsSync();
            List<SyncHistoryEntity> hist = dao.getSyncHistorySync();
            if (!isAdded()) return;
            requireActivity().runOnUiThread(() -> {
                txtSummary.setText(txtSummary.getContext().getString(R.string.java_pending_ops_conflicts, pending, conflicts));
                historyContainer.removeAllViews();
                if (hist == null || hist.isEmpty()) {
                    TextView empty = new TextView(requireContext());
                    empty.setText(R.string.java_no_sync_events_recorded_yet);
                    empty.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text_subtle));
                    historyContainer.addView(empty);
                    return;
                }
                SimpleDateFormat fmt = new SimpleDateFormat("HH:mm:ss dd MMM", Locale.US);
                for (SyncHistoryEntity h : hist) {
                    MaterialCardView card = new MaterialCardView(requireContext());
                    card.setRadius(12 * getResources().getDisplayMetrics().density);
                    card.setCardElevation(0);
                    card.setStrokeWidth((int) getResources().getDisplayMetrics().density);
                    card.setStrokeColor(ContextCompat.getColor(requireContext(), R.color.ds_border));
                    card.setCardBackgroundColor(ContextCompat.getColor(requireContext(), R.color.ds_surface));
                    int p = (int) (12 * getResources().getDisplayMetrics().density);
                    card.setContentPadding(p, p, p, p);

                    TextView row = new TextView(requireContext());
                    row.setText(h.action + " [" + h.status + "]\n" + h.detail + "\n" + fmt.format(new Date(h.timestampMs)));
                    row.setTextSize(12);
                    row.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text));
                    card.addView(row);

                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    lp.bottomMargin = (int) (8 * getResources().getDisplayMetrics().density);
                    historyContainer.addView(card, lp);
                }
            });
        });
    }
}
