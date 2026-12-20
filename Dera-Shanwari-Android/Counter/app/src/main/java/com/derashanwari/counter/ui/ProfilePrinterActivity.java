package com.derashanwari.counter.ui;

import android.os.Bundle;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.derashanwari.counter.R;
import com.derashanwari.counter.auth.DeviceAuthorizationManager;
import com.derashanwari.counter.databinding.ActivityProfilePrinterBinding;
import com.derashanwari.counter.offline.OfflineSyncDatabase;
import com.derashanwari.counter.printing.RawBtPrinterService;

public class ProfilePrinterActivity extends AppCompatActivity {

    private ActivityProfilePrinterBinding binding;
    private DeviceAuthorizationManager deviceAuth;
    private OfflineSyncDatabase offlineDb;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityProfilePrinterBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        deviceAuth = new DeviceAuthorizationManager(this);
        offlineDb = new OfflineSyncDatabase(this);

        binding.btnBackProfile.setOnClickListener(v -> finish());
        binding.tvDeviceIdInfo.setText("Installation Device ID: " + deviceAuth.getOrCreateDeviceId());

        boolean rawBtInstalled = RawBtPrinterService.isRawBtInstalled(this);
        binding.tvRawbtStatus.setText(rawBtInstalled
                ? "RawBT Installed (ru.a402d.rawbtprinter) — Direct thermal printing ready"
                : "RawBT Not Detected — Install RawBT from Play Store for 58mm/80mm printing");

        updatePaperButtons();

        binding.btnPaper58.setOnClickListener(v -> {
            deviceAuth.setPaperWidthMm(58);
            updatePaperButtons();
        });
        binding.btnPaper80.setOnClickListener(v -> {
            deviceAuth.setPaperWidthMm(80);
            updatePaperButtons();
        });

        binding.btnTestRawbt.setOnClickListener(v -> {
            boolean ok = RawBtPrinterService.printTestReceipt(this, deviceAuth.getPaperWidthMm());
            Toast.makeText(this, ok ? "Test receipt sent to RawBT" : "RawBT app not installed", Toast.LENGTH_SHORT).show();
        });

        binding.btnRefreshDeviceAuth.setOnClickListener(v -> verifyDevice());
        binding.tvOfflineQueueCount.setText("Queued Offline Orders: " + offlineDb.countPending());
        binding.btnSyncOfflineNow.setOnClickListener(v -> {
            int pending = offlineDb.countPending();
            Toast.makeText(this, pending == 0 ? "All Counter orders are synced" : pending + " offline order(s) queued for sync", Toast.LENGTH_SHORT).show();
        });

        verifyDevice();
    }

    private void verifyDevice() {
        deviceAuth.verifyOrRegisterDevice((authorized, deviceId, message) -> {
            binding.tvDeviceAuthStatus.setText(message);
            binding.tvDeviceAuthStatus.setTextColor(ContextCompat.getColor(
                    this, authorized ? R.color.pos_green : R.color.pos_yellow));
        });
    }

    private void updatePaperButtons() {
        int mm = deviceAuth.getPaperWidthMm();
        binding.btnPaper58.setBackgroundResource(mm == 58 ? R.drawable.bg_btn_orange : R.drawable.bg_btn_surface);
        binding.btnPaper58.setTextColor(ContextCompat.getColor(this, mm == 58 ? R.color.white : R.color.pos_text));
        binding.btnPaper80.setBackgroundResource(mm == 80 ? R.drawable.bg_btn_orange : R.drawable.bg_btn_surface);
        binding.btnPaper80.setTextColor(ContextCompat.getColor(this, mm == 80 ? R.color.white : R.color.pos_text));
    }
}
