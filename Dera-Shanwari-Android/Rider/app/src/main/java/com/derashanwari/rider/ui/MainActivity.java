package com.derashanwari.rider.ui;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.view.View;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.derashanwari.rider.R;
import com.derashanwari.rider.adapters.RiderAssignmentAdapter;
import com.derashanwari.rider.auth.DeviceAuthorizationManager;
import com.derashanwari.rider.databinding.ActivityMainBinding;
import com.derashanwari.rider.models.RiderAssignmentModel;
import com.derashanwari.rider.repository.RiderRepository;
import com.google.firebase.firestore.ListenerRegistration;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    private static final int REQ_LOCATION = 402;

    private ActivityMainBinding binding;
    private RiderRepository repository;
    private DeviceAuthorizationManager deviceAuth;
    private RiderAssignmentAdapter adapter;
    private ListenerRegistration orderListener;

    private List<RiderAssignmentModel> allDeliveries = new ArrayList<>();
    private boolean showingHistory = false;
    private boolean available = true;
    private boolean liveLocationActive = false;
    private LocationManager locationManager;
    private LocationListener locationListener;
    private Location lastKnownLocation;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        repository = new RiderRepository();
        deviceAuth = new DeviceAuthorizationManager(this);
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);

        adapter = new RiderAssignmentAdapter(this::openOrderDetail);
        binding.rvRiderOrders.setLayoutManager(new LinearLayoutManager(this));
        binding.rvRiderOrders.setAdapter(adapter);

        setupControls();

        // Direct dashboard launch — silent private device authorization (no Google Sign-In wall)
        deviceAuth.verifyOrRegisterDevice((authorized, deviceId, msg) -> {
            if (authorized) {
                binding.tvRiderBanner.setVisibility(View.GONE);
                binding.tvRiderDeviceState.setText("Authorized · " + deviceId);
                binding.tvRiderDeviceState.setTextColor(ContextCompat.getColor(this, R.color.rider_emerald));
            } else {
                binding.tvRiderBanner.setVisibility(View.VISIBLE);
                binding.tvRiderBanner.setText(msg);
                binding.tvRiderDeviceState.setText("Pending Approval · " + deviceId);
                binding.tvRiderDeviceState.setTextColor(ContextCompat.getColor(this, R.color.rider_amber));
            }
        });

        orderListener = repository.listenDeliveryOrders(new RiderRepository.DataCallback<RiderAssignmentModel>() {
            @Override
            public void onData(List<RiderAssignmentModel> items) {
                allDeliveries = items;
                renderDashboard();
            }

            @Override
            public void onError(Exception e) {}
        });
    }

    private void setupControls() {
        binding.btnAvailabilityToggle.setOnClickListener(v -> {
            available = !available;
            String state = available ? "available" : "busy";
            binding.btnAvailabilityToggle.setText(available ? "AVAILABLE" : "BUSY");
            binding.btnAvailabilityToggle.setTextColor(ContextCompat.getColor(
                    this, available ? R.color.rider_emerald : R.color.rider_amber));
            repository.updateAvailability(deviceAuth.getOrCreateDeviceId(), state);
        });

        binding.btnSos.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle("Trigger Rider SOS Alert?")
                .setMessage("This immediately notifies Dera Shanwari Admin & Counter.")
                .setPositiveButton("SEND SOS", (d, w) -> {
                    Double lat = lastKnownLocation != null ? lastKnownLocation.getLatitude() : null;
                    Double lng = lastKnownLocation != null ? lastKnownLocation.getLongitude() : null;
                    repository.triggerSosAlert(deviceAuth.getOrCreateDeviceId(), "Rider requested urgent assistance", lat, lng)
                            .addOnSuccessListener(unused -> Toast.makeText(this, "SOS Alert sent to Admin!", Toast.LENGTH_LONG).show());
                })
                .setNegativeButton("Cancel", null)
                .show());

        binding.btnTabAssigned.setOnClickListener(v -> {
            showingHistory = false;
            updateTabs();
            renderDashboard();
        });

        binding.btnTabHistory.setOnClickListener(v -> {
            showingHistory = true;
            updateTabs();
            renderDashboard();
        });

        binding.btnShareLocationOnce.setOnClickListener(v -> shareSingleLocationSnapshot());
        binding.btnToggleLiveLocation.setOnClickListener(v -> toggleLiveLocationSharing());
    }

    private void updateTabs() {
        if (!showingHistory) {
            binding.btnTabAssigned.setBackgroundResource(R.drawable.bg_btn_blue);
            binding.btnTabAssigned.setTextColor(ContextCompat.getColor(this, R.color.white));
            binding.btnTabHistory.setBackground(null);
            binding.btnTabHistory.setTextColor(ContextCompat.getColor(this, R.color.rider_muted));
        } else {
            binding.btnTabHistory.setBackgroundResource(R.drawable.bg_btn_blue);
            binding.btnTabHistory.setTextColor(ContextCompat.getColor(this, R.color.white));
            binding.btnTabAssigned.setBackground(null);
            binding.btnTabAssigned.setTextColor(ContextCompat.getColor(this, R.color.rider_muted));
        }
    }

    private void renderDashboard() {
        int activeCount = 0;
        double cashToHandover = 0;
        int completedCount = 0;
        double completedTotal = 0;
        List<RiderAssignmentModel> visible = new ArrayList<>();

        for (RiderAssignmentModel m : allDeliveries) {
            if (m.isActive()) {
                activeCount++;
                if ("cod".equalsIgnoreCase(m.paymentMethod) && !"received_at_counter".equals(m.codCollectionStatus)) {
                    cashToHandover += m.totalPkr;
                }
                if (!showingHistory) visible.add(m);
            } else {
                if ("completed".equals(m.status) || "delivered".equals(m.status)) {
                    completedCount++;
                    completedTotal += m.totalPkr;
                }
                if (showingHistory) visible.add(m);
            }
        }

        binding.tvActiveDeliveriesCount.setText(String.valueOf(activeCount));
        binding.tvCashHandoverTotal.setText(String.format(Locale.US, "Rs. %,.0f", cashToHandover));

        if (showingHistory) {
            binding.tvHistorySummary.setVisibility(View.VISIBLE);
            binding.tvHistorySummary.setText(String.format(Locale.US,
                    "Completed Deliveries: %d · Total COD Handled: Rs. %,.0f", completedCount, completedTotal));
        } else {
            binding.tvHistorySummary.setVisibility(View.GONE);
        }

        adapter.submitList(visible);
        binding.tvRiderEmpty.setVisibility(visible.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void shareSingleLocationSnapshot() {
        if (!hasLocationPermission()) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.ACCESS_FINE_LOCATION}, REQ_LOCATION);
            return;
        }
        try {
            Location loc = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            if (loc == null) loc = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            if (loc != null) {
                lastKnownLocation = loc;
                repository.publishExplicitLocation(deviceAuth.getOrCreateDeviceId(), loc.getLatitude(), loc.getLongitude(), false);
                binding.tvLocationStatus.setText(String.format(Locale.US, "Shared snapshot: %.5f, %.5f", loc.getLatitude(), loc.getLongitude()));
                Toast.makeText(this, "Location snapshot shared", Toast.LENGTH_SHORT).show();
            } else {
                Toast.makeText(this, "Waiting for GPS fix — try Start Live Sharing", Toast.LENGTH_SHORT).show();
            }
        } catch (SecurityException ignored) {}
    }

    private void toggleLiveLocationSharing() {
        if (liveLocationActive) {
            stopLiveLocation();
            return;
        }
        if (!hasLocationPermission()) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.ACCESS_FINE_LOCATION}, REQ_LOCATION);
            return;
        }
        liveLocationActive = true;
        binding.btnToggleLiveLocation.setText("Stop Live Sharing");
        binding.btnToggleLiveLocation.setBackgroundResource(R.drawable.bg_btn_red);
        binding.tvLocationStatus.setText("Live delivery location sharing ACTIVE (tap Stop anytime)");

        locationListener = location -> {
            lastKnownLocation = location;
            repository.publishExplicitLocation(deviceAuth.getOrCreateDeviceId(),
                    location.getLatitude(), location.getLongitude(), true);
        };
        try {
            locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 15000L, 25f, locationListener);
        } catch (Exception ignored) {}
    }

    private void stopLiveLocation() {
        liveLocationActive = false;
        if (locationListener != null && locationManager != null) {
            locationManager.removeUpdates(locationListener);
        }
        binding.btnToggleLiveLocation.setText(R.string.btn_live_share);
        binding.btnToggleLiveLocation.setBackgroundResource(R.drawable.bg_btn_blue);
        binding.tvLocationStatus.setText("Live sharing stopped.");
    }

    private void openOrderDetail(RiderAssignmentModel order) {
        Intent i = new Intent(this, OrderDetailActivity.class);
        i.putExtra("orderId", order.orderId);
        i.putExtra("orderNumber", order.orderNumber);
        i.putExtra("customerName", order.customerName);
        i.putExtra("customerPhone", order.customerPhone);
        i.putExtra("deliveryAddress", order.deliveryAddress);
        i.putExtra("itemsSummary", order.itemsSummary);
        i.putExtra("totalPkr", order.totalPkr);
        i.putExtra("status", order.status);
        i.putExtra("codStatus", order.codCollectionStatus);
        startActivity(i);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            Toast.makeText(this, "Location permission granted — tap Share Location to publish", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        stopLiveLocation();
        if (orderListener != null) orderListener.remove();
    }
}
