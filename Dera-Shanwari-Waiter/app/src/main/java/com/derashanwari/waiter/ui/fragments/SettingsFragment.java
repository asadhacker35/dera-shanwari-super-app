package com.derashanwari.waiter.ui.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.widget.SwitchCompat;
import androidx.fragment.app.Fragment;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.auth.WaiterAuthManager;
import com.derashanwari.waiter.printing.RawBtPrinterManager;
import com.derashanwari.waiter.ui.activities.LoginActivity;
import com.derashanwari.waiter.utils.EscPosFormatter;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterPrefs;

public class SettingsFragment extends Fragment {

    private WaiterPrefs prefs;
    private RadioGroup rgPaperWidth, rgPrintChannel, rgThemeMode;
    private EditText etLanPrinterIp;
    private SwitchCompat switchAutoPrintKot, switchNotifications;
    private TextView tvProfileName, tvProfileMeta;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_settings, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View v, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(v, savedInstanceState);
        prefs = WaiterApp.getInstance().getPrefs();

        tvProfileName = v.findViewById(R.id.tvProfileName);
        tvProfileMeta = v.findViewById(R.id.tvProfileMeta);
        rgPaperWidth = v.findViewById(R.id.rgPaperWidth);
        rgPrintChannel = v.findViewById(R.id.rgPrintChannel);
        rgThemeMode = v.findViewById(R.id.rgThemeMode);
        etLanPrinterIp = v.findViewById(R.id.etLanPrinterIp);
        switchAutoPrintKot = v.findViewById(R.id.switchAutoPrintKot);
        switchNotifications = v.findViewById(R.id.switchNotifications);

        WaiterApp.getInstance().getRepository().observeSession().observe(getViewLifecycleOwner(), s -> {
            if (s != null) {
                tvProfileName.setText(s.displayName);
                tvProfileMeta.setText(s.email + " • Role: " + s.primaryRole
                        + (s.canPrintBills ? " • Table Bill Print Enabled" : " • Kitchen KOT Only"));
            }
        });

        loadCurrentPrefs();

        v.findViewById(R.id.btnSaveSettings).setOnClickListener(btn -> saveSettings());
        v.findViewById(R.id.btnSignOut).setOnClickListener(btn -> {
            new WaiterAuthManager(requireContext()).signOut(() -> {
                Intent i = new Intent(requireContext(), LoginActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                startActivity(i);
            });
        });
    }

    private void loadCurrentPrefs() {
        rgPaperWidth.check(EscPosFormatter.WIDTH_80MM.equals(prefs.getPaperWidth()) ? R.id.rb80mm : R.id.rb58mm);

        String ch = prefs.getPrinterChannel();
        if (RawBtPrinterManager.CHANNEL_RAWBT_WS.equals(ch)) rgPrintChannel.check(R.id.rbRawBtWs);
        else if (RawBtPrinterManager.CHANNEL_LAN_TCP.equals(ch)) rgPrintChannel.check(R.id.rbLanTcp);
        else rgPrintChannel.check(R.id.rbRawBtIntent);

        etLanPrinterIp.setText(prefs.getLanPrinterIp());
        switchAutoPrintKot.setChecked(prefs.isAutoPrintKot());
        switchNotifications.setChecked(prefs.isNotificationsEnabled());

        String theme = prefs.getThemeMode();
        if ("dark".equalsIgnoreCase(theme)) rgThemeMode.check(R.id.rbThemeDark);
        else if ("light".equalsIgnoreCase(theme)) rgThemeMode.check(R.id.rbThemeLight);
        else rgThemeMode.check(R.id.rbThemeSystem);
    }

    private void saveSettings() {
        String width = rgPaperWidth.getCheckedRadioButtonId() == R.id.rb80mm
                ? EscPosFormatter.WIDTH_80MM : EscPosFormatter.WIDTH_58MM;
        prefs.setPaperWidth(width);

        int chId = rgPrintChannel.getCheckedRadioButtonId();
        String ch = RawBtPrinterManager.CHANNEL_RAWBT_INTENT;
        if (chId == R.id.rbRawBtWs) ch = RawBtPrinterManager.CHANNEL_RAWBT_WS;
        else if (chId == R.id.rbLanTcp) ch = RawBtPrinterManager.CHANNEL_LAN_TCP;

        String lanIp = etLanPrinterIp.getText().toString().trim();
        if (RawBtPrinterManager.CHANNEL_LAN_TCP.equals(ch) && !FormatUtils.isPrivateLanIpv4(lanIp)) {
            Toast.makeText(requireContext(), "Enter a valid private LAN IPv4 (e.g. 192.168.1.200).", Toast.LENGTH_LONG).show();
            return;
        }
        prefs.setPrinterChannel(ch);
        prefs.setLanPrinterIp(lanIp);
        prefs.setAutoPrintKot(switchAutoPrintKot.isChecked());
        prefs.setNotificationsEnabled(switchNotifications.isChecked());

        int themeId = rgThemeMode.getCheckedRadioButtonId();
        String theme = "system";
        if (themeId == R.id.rbThemeLight) theme = "light";
        else if (themeId == R.id.rbThemeDark) theme = "dark";
        prefs.setThemeMode(theme);
        WaiterApp.applySavedTheme(theme);

        Toast.makeText(requireContext(), "Waiter settings saved.", Toast.LENGTH_SHORT).show();
    }
}
