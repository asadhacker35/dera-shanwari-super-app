package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.models.DiningTable;
import com.shanwari.admin.models.Order;
import com.shanwari.admin.repositories.OrderRepository;
import com.shanwari.admin.repositories.TableRepository;
import com.shanwari.admin.utils.AnimationUtilsHelper;
import com.shanwari.admin.utils.FormatUtils;
import com.shanwari.admin.views.SimpleBarChartView;

import java.util.Arrays;
import java.util.List;

public class DashboardFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final OrderRepository orderRepo = new OrderRepository();
    private final TableRepository tableRepo = new TableRepository();

    private SwipeRefreshLayout swipe;
    private TextView txtRev, txtDate, txtTotal, txtActive, txtCompleted, txtTables;
    private SimpleBarChartView chartStatus;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        View v = inflater.inflate(R.layout.fragment_dashboard, container, false);
        swipe = v.findViewById(R.id.swipeDashboard);
        txtRev = v.findViewById(R.id.txtDashRevenue);
        txtDate = v.findViewById(R.id.txtDashDate);
        txtTotal = v.findViewById(R.id.txtKpiTotalOrders);
        txtActive = v.findViewById(R.id.txtKpiActiveOrders);
        txtCompleted = v.findViewById(R.id.txtKpiCompletedOrders);
        txtTables = v.findViewById(R.id.txtKpiTables);
        chartStatus = v.findViewById(R.id.chartOrderStatus);

        txtDate.setText(txtDate.getContext().getString(R.string.java_karachi_date, FormatUtils.todayKarachiKey()));
        AnimationUtilsHelper.animateCardEnter(v.findViewById(R.id.cardHero), 0);
        AnimationUtilsHelper.animateCardEnter(v.findViewById(R.id.cardKpiTotal), 50);
        AnimationUtilsHelper.animateCardEnter(v.findViewById(R.id.cardKpiActive), 90);
        AnimationUtilsHelper.animateCardEnter(v.findViewById(R.id.cardKpiCompleted), 130);
        AnimationUtilsHelper.animateCardEnter(v.findViewById(R.id.cardKpiTables), 170);

        v.findViewById(R.id.btnQuickOrders).setOnClickListener(btn -> navigate("orders"));
        v.findViewById(R.id.btnQuickTables).setOnClickListener(btn -> navigate("tables"));
        v.findViewById(R.id.btnQuickMenu).setOnClickListener(btn -> navigate("menu"));
        v.findViewById(R.id.btnQuickFinance).setOnClickListener(btn -> navigate("finance"));

        swipe.setOnRefreshListener(this::loadData);
        loadData();
        return v;
    }

    private void navigate(String module) {
        if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).navigateToModule(module);
    }

    @Override
    public void onRefreshRequested() { loadData(); }

    private void loadData() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        orderRepo.fetchOrders(requireContext(), 150, new OrderRepository.OrdersCallback() {
            @Override
            public void onSuccess(List<Order> orders) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                bindOrders(orders);
            }
            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
        tableRepo.fetchTables(requireContext(), new TableRepository.TablesCallback() {
            @Override
            public void onSuccess(List<DiningTable> tables) {
                if (!isAdded()) return;
                int occ = 0;
                for (DiningTable t : tables) if (t.isOccupied()) occ++;
                txtTables.setText(occ + " / " + tables.size());
            }
            @Override
            public void onError(String message) {}
        });
    }

    private void bindOrders(List<Order> orders) {
        String today = FormatUtils.todayKarachiKey();
        double todayRev = 0;
        int active = 0, completed = 0, pending = 0, preparing = 0, ready = 0, dispatched = 0, cancelled = 0;
        for (Order o : orders) {
            String s = o.status == null ? "pending" : o.status.toLowerCase();
            if (o.createdAt != null && o.createdAt.startsWith(today) && !"cancelled".equals(s)) {
                todayRev += o.totalPkr;
            }
            if (o.isActive()) active++;
            switch (s) {
                case "pending": pending++; break;
                case "accepted":
                case "preparing": preparing++; break;
                case "ready": ready++; break;
                case "dispatched": dispatched++; break;
                case "completed":
                case "delivered": completed++; break;
                case "cancelled": cancelled++; break;
            }
        }
        txtRev.setText(FormatUtils.formatPkr(todayRev));
        txtTotal.setText(String.valueOf(orders.size()));
        txtActive.setText(String.valueOf(active));
        txtCompleted.setText(String.valueOf(completed));

        chartStatus.setEntries(Arrays.asList(
                new SimpleBarChartView.BarEntry(getString(R.string.status_pending), pending, String.valueOf(pending), ContextCompat.getColor(requireContext(), R.color.status_warning)),
                new SimpleBarChartView.BarEntry(getString(R.string.status_preparing), preparing, String.valueOf(preparing), ContextCompat.getColor(requireContext(), R.color.status_info)),
                new SimpleBarChartView.BarEntry(getString(R.string.status_ready), ready, String.valueOf(ready), ContextCompat.getColor(requireContext(), R.color.brand_gold)),
                new SimpleBarChartView.BarEntry(getString(R.string.status_on_way), dispatched, String.valueOf(dispatched), ContextCompat.getColor(requireContext(), R.color.brand_primary)),
                new SimpleBarChartView.BarEntry(getString(R.string.status_completed), completed, String.valueOf(completed), ContextCompat.getColor(requireContext(), R.color.status_success)),
                new SimpleBarChartView.BarEntry(getString(R.string.status_cancelled), cancelled, String.valueOf(cancelled), ContextCompat.getColor(requireContext(), R.color.status_danger))
        ));
    }
}
