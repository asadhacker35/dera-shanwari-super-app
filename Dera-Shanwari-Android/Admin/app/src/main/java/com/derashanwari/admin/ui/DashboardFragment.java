package com.derashanwari.admin.ui;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;

import com.derashanwari.admin.databinding.FragmentDashboardBinding;
import com.derashanwari.admin.models.DeviceAuthModel;
import com.derashanwari.admin.models.OrderModel;
import com.derashanwari.admin.models.SosAlertModel;
import com.derashanwari.admin.models.TableModel;
import com.derashanwari.admin.repository.AdminRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class DashboardFragment extends Fragment {

    private FragmentDashboardBinding binding;
    private AdminRepository repository;
    private final List<ListenerRegistration> listeners = new ArrayList<>();

    private List<OrderModel> orders = new ArrayList<>();
    private List<TableModel> tables = new ArrayList<>();
    private List<SosAlertModel> sosAlerts = new ArrayList<>();
    private List<DeviceAuthModel> devices = new ArrayList<>();

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        binding = FragmentDashboardBinding.inflate(inflater, container, false);
        repository = new AdminRepository();
        binding.swipeRefresh.setOnRefreshListener(() -> {
            renderMetrics();
            binding.swipeRefresh.setRefreshing(false);
        });
        attachListeners();
        return binding.getRoot();
    }

    private void attachListeners() {
        listeners.add(repository.listenOrders(new AdminRepository.DataCallback<OrderModel>() {
            @Override public void onData(List<OrderModel> items) { orders = items; renderMetrics(); }
            @Override public void onError(Exception e) {}
        }));
        listeners.add(repository.listenTables(new AdminRepository.DataCallback<TableModel>() {
            @Override public void onData(List<TableModel> items) { tables = items; renderMetrics(); }
            @Override public void onError(Exception e) {}
        }));
        listeners.add(repository.listenSosAlerts(new AdminRepository.DataCallback<SosAlertModel>() {
            @Override public void onData(List<SosAlertModel> items) { sosAlerts = items; renderMetrics(); }
            @Override public void onError(Exception e) {}
        }));
        listeners.add(repository.listenDevices(new AdminRepository.DataCallback<DeviceAuthModel>() {
            @Override public void onData(List<DeviceAuthModel> items) { devices = items; renderMetrics(); }
            @Override public void onError(Exception e) {}
        }));
    }

    private void renderMetrics() {
        if (binding == null) return;
        double salesTotal = 0;
        double pendingCod = 0;
        int activeOrders = 0;
        int bumpedCount = 0;
        int dineInCount = 0;
        int takeawayCount = 0;
        int deliveryCount = 0;

        for (OrderModel o : orders) {
            if (!"cancelled".equals(o.status)) {
                salesTotal += o.totalPkr;
            }
            if (o.isActive()) activeOrders++;
            if (o.bumpedIncomplete) bumpedCount++;
            if ("cod".equalsIgnoreCase(o.paymentMethod) && !"received_at_counter".equals(o.codCollectionStatus) && !"cancelled".equals(o.status)) {
                pendingCod += o.totalPkr;
            }
            if ("dine_in".equals(o.orderType)) dineInCount++;
            else if ("takeaway".equals(o.orderType)) takeawayCount++;
            else if ("delivery".equals(o.orderType)) deliveryCount++;
        }

        int occupiedTables = 0;
        for (TableModel t : tables) {
            if (t.isOccupied()) occupiedTables++;
        }

        int pendingDevices = 0;
        for (DeviceAuthModel d : devices) {
            if (!d.authorized && !"revoked".equalsIgnoreCase(d.status)) pendingDevices++;
        }

        binding.tvKpiSales.setText(String.format(Locale.US, "Rs. %,.0f", salesTotal));
        binding.tvKpiActiveOrders.setText(String.valueOf(activeOrders));
        binding.tvKpiOpenTables.setText(occupiedTables + " / " + tables.size());
        binding.tvKpiPendingCod.setText(String.format(Locale.US, "Rs. %,.0f", pendingCod));
        binding.tvKpiBumped.setText(String.valueOf(bumpedCount));
        binding.tvKpiSos.setText(String.valueOf(sosAlerts.size()));

        binding.tvChannelBreakdown.setText(String.format(
                Locale.US,
                "Dine-In: %d orders  |  Takeaway: %d  |  Delivery: %d\nTotal Monitored Orders: %d\nConnected Android Devices: %d",
                dineInCount, takeawayCount, deliveryCount, orders.size(), devices.size()
        ));

        if (pendingDevices > 0) {
            binding.cardPendingDevicesBanner.setVisibility(View.VISIBLE);
            binding.tvPendingDevicesText.setText(pendingDevices + " new staff Android device(s) waiting for Super Admin approval in Staff & Devices.");
        } else {
            binding.cardPendingDevicesBanner.setVisibility(View.GONE);
        }
    }

    @Override
    public void onDestroyView() {
        super.onDestroyView();
        for (ListenerRegistration r : listeners) r.remove();
        listeners.clear();
        binding = null;
    }
}
