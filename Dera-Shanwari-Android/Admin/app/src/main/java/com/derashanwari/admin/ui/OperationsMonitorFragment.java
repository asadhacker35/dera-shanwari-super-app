package com.derashanwari.admin.ui;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;

import com.derashanwari.admin.R;
import com.derashanwari.admin.databinding.FragmentOperationsBinding;
import com.derashanwari.admin.models.RiderModel;
import com.derashanwari.admin.models.SosAlertModel;
import com.derashanwari.admin.models.TableModel;
import com.derashanwari.admin.repository.AdminRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class OperationsMonitorFragment extends Fragment {

    private FragmentOperationsBinding binding;
    private AdminRepository repository;
    private final List<ListenerRegistration> listeners = new ArrayList<>();

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        binding = FragmentOperationsBinding.inflate(inflater, container, false);
        repository = new AdminRepository();

        listeners.add(repository.listenSosAlerts(new AdminRepository.DataCallback<SosAlertModel>() {
            @Override public void onData(List<SosAlertModel> items) { renderSos(items); }
            @Override public void onError(Exception e) {}
        }));

        listeners.add(repository.listenTables(new AdminRepository.DataCallback<TableModel>() {
            @Override public void onData(List<TableModel> items) { renderTables(items); }
            @Override public void onError(Exception e) {}
        }));

        listeners.add(repository.listenRiders(new AdminRepository.DataCallback<RiderModel>() {
            @Override public void onData(List<RiderModel> items) { renderRiders(items); }
            @Override public void onError(Exception e) {}
        }));

        return binding.getRoot();
    }

    private void renderSos(List<SosAlertModel> alerts) {
        if (binding == null) return;
        binding.llSosContainer.removeAllViews();
        if (alerts.isEmpty()) {
            binding.llSosContainer.addView(makeInfoRow("No active SOS alerts.", R.color.admin_muted));
            return;
        }
        for (SosAlertModel s : alerts) {
            LinearLayout card = makeCard(true);
            TextView tv = new TextView(requireContext());
            tv.setText("SOS · " + s.riderName + ": " + s.message);
            tv.setTextColor(ContextCompat.getColor(requireContext(), R.color.admin_danger));
            tv.setTextSize(13f);
            card.addView(tv);

            TextView btn = new TextView(requireContext());
            btn.setText("Mark Resolved");
            btn.setTextColor(ContextCompat.getColor(requireContext(), R.color.white));
            btn.setBackgroundResource(R.drawable.bg_button_success);
            btn.setPadding(24, 14, 24, 14);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = 14;
            btn.setLayoutParams(lp);
            btn.setOnClickListener(v -> repository.resolveSosAlert(s.id)
                    .addOnSuccessListener(unused -> Toast.makeText(requireContext(), "SOS resolved", Toast.LENGTH_SHORT).show()));
            card.addView(btn);
            binding.llSosContainer.addView(card);
        }
    }

    private void renderTables(List<TableModel> tables) {
        if (binding == null) return;
        binding.llTablesContainer.removeAllViews();
        if (tables.isEmpty()) {
            binding.llTablesContainer.addView(makeInfoRow("No tables found in Firestore.", R.color.admin_muted));
            return;
        }
        for (TableModel t : tables) {
            LinearLayout card = makeCard(false);
            TextView tv = new TextView(requireContext());
            tv.setText(t.label + " (" + t.floor + ") · " + (t.isOccupied() ? "OCCUPIED" : "AVAILABLE"));
            tv.setTextColor(ContextCompat.getColor(requireContext(), t.isOccupied() ? R.color.admin_warning : R.color.admin_success));
            tv.setTextSize(13f);
            card.addView(tv);
            binding.llTablesContainer.addView(card);
        }
    }

    private void renderRiders(List<RiderModel> riders) {
        if (binding == null) return;
        binding.llRidersContainer.removeAllViews();
        if (riders.isEmpty()) {
            binding.llRidersContainer.addView(makeInfoRow("No registered riders yet.", R.color.admin_muted));
            return;
        }
        for (RiderModel r : riders) {
            LinearLayout card = makeCard(false);
            TextView tv = new TextView(requireContext());
            tv.setText(String.format(Locale.US, "%s (%s) · %s · COD Cash: Rs. %,.0f",
                    r.name, r.phone, r.availability.toUpperCase(Locale.US), r.cashInHandPkr));
            tv.setTextColor(ContextCompat.getColor(requireContext(), R.color.admin_text));
            tv.setTextSize(13f);
            card.addView(tv);
            binding.llRidersContainer.addView(card);
        }
    }

    private LinearLayout makeCard(boolean danger) {
        LinearLayout ll = new LinearLayout(requireContext());
        ll.setOrientation(LinearLayout.VERTICAL);
        ll.setBackgroundResource(danger ? R.drawable.bg_card_danger : R.drawable.bg_card);
        ll.setPadding(32, 26, 32, 26);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = 18;
        ll.setLayoutParams(lp);
        return ll;
    }

    private TextView makeInfoRow(String text, int colorRes) {
        TextView tv = new TextView(requireContext());
        tv.setText(text);
        tv.setTextColor(ContextCompat.getColor(requireContext(), colorRes));
        tv.setTextSize(13f);
        tv.setPadding(8, 8, 8, 8);
        return tv;
    }

    @Override
    public void onDestroyView() {
        super.onDestroyView();
        for (ListenerRegistration r : listeners) r.remove();
        listeners.clear();
        binding = null;
    }
}
