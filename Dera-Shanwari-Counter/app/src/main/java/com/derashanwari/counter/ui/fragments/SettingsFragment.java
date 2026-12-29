package com.derashanwari.counter.ui.fragments;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.widget.SwitchCompat;
import androidx.fragment.app.Fragment;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.auth.CounterAuthManager;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.printing.RawBtPrinterManager;
import com.derashanwari.counter.ui.activities.LoginActivity;
import com.derashanwari.counter.utils.CounterPrefs;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;

import java.util.Locale;

public class SettingsFragment extends Fragment {

    private CounterRepository repo;
    private CounterPrefs prefs;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_settings, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();
        prefs = repo.getPrefs();

        TextView tvProfile = view.findViewById(R.id.tvSettingsStaffProfile);
        RadioGroup rgPaper = view.findViewById(R.id.rgPaperWidth);
        RadioButton rb58 = view.findViewById(R.id.rb58mm);
        RadioButton rb80 = view.findViewById(R.id.rb80mm);

        RadioGroup rgChannel = view.findViewById(R.id.rgPrinterChannel);
        RadioButton rbIntent = view.findViewById(R.id.rbChannelRawBtIntent);
        RadioButton rbWs = view.findViewById(R.id.rbChannelRawBtWs);
        RadioButton rbLan = view.findViewById(R.id.rbChannelLanTcp);

        EditText etLanIp = view.findViewById(R.id.etLanPrinterIp);
        SwitchCompat swAutoKot = view.findViewById(R.id.swAutoPrintKot);
        RadioGroup rgTheme = view.findViewById(R.id.rgThemeMode);
        RadioButton rbSys = view.findViewById(R.id.rbThemeSystem);
        RadioButton rbLight = view.findViewById(R.id.rbThemeLight);
        RadioButton rbDark = view.findViewById(R.id.rbThemeDark);
        SwitchCompat swNotif = view.findViewById(R.id.swNotifications);

        // Load staff profile
        repo.observeSession().observe(getViewLifecycleOwner(), s -> {
            if (s != null) {
                tvProfile.setText(tvProfile.getContext().getString(R.string.java_role_release_tables, s.displayName, s.email, (s.primaryRole != null ? s.primaryRole.toUpperCase(Locale.US) : tvProfile.getContext().getString(R.string.java_counter)), tvProfile.getContext().getString((s.canReleaseTables ? R.string.java_allowed : R.string.java_restricted))));
            }
        });

        // Load saved preferences
        if (EscPosFormatter.WIDTH_80MM.equalsIgnoreCase(prefs.getPaperWidth())) rb80.setChecked(true);
        else rb58.setChecked(true);

        String ch = prefs.getPrinterChannel();
        if (RawBtPrinterManager.CHANNEL_RAWBT_WS.equals(ch)) rbWs.setChecked(true);
        else if (RawBtPrinterManager.CHANNEL_LAN_TCP.equals(ch)) rbLan.setChecked(true);
        else rbIntent.setChecked(true);

        etLanIp.setText(prefs.getLanPrinterIp());
        swAutoKot.setChecked(prefs.isAutoPrintKot());
        swNotif.setChecked(prefs.isNotificationsEnabled());

        String theme = prefs.getThemeMode();
        if ("light".equalsIgnoreCase(theme)) rbLight.setChecked(true);
        else if ("dark".equalsIgnoreCase(theme)) rbDark.setChecked(true);
        else rbSys.setChecked(true);

        view.findViewById(R.id.btnSavePrinterSettings).setOnClickListener(v -> {
            String width = rgPaper.getCheckedRadioButtonId() == R.id.rb80mm
                    ? EscPosFormatter.WIDTH_80MM : EscPosFormatter.WIDTH_58MM;
            String channel = RawBtPrinterManager.CHANNEL_RAWBT_INTENT;
            int checkedCh = rgChannel.getCheckedRadioButtonId();
            if (checkedCh == R.id.rbChannelRawBtWs) channel = RawBtPrinterManager.CHANNEL_RAWBT_WS;
            else if (checkedCh == R.id.rbChannelLanTcp) channel = RawBtPrinterManager.CHANNEL_LAN_TCP;

            String lanIp = etLanIp.getText() != null ? etLanIp.getText().toString().trim() : "";
            if (RawBtPrinterManager.CHANNEL_LAN_TCP.equals(channel) && !FormatUtils.isPrivateLanIpv4(lanIp)) {
                Toast.makeText(requireContext(), R.string.java_enter_a_valid_private_lan_ipv4_e_g, Toast.LENGTH_LONG).show();
                return;
            }

            prefs.setPaperWidth(width);
            prefs.setPrinterChannel(channel);
            prefs.setLanPrinterIp(lanIp);
            prefs.setAutoPrintKot(swAutoKot.isChecked());
            Toast.makeText(requireContext(), R.string.java_printer_preferences_saved, Toast.LENGTH_SHORT).show();
        });

        rgTheme.setOnCheckedChangeListener((group, checkedId) -> {
            String mode = "system";
            if (checkedId == R.id.rbThemeLight) mode = "light";
            else if (checkedId == R.id.rbThemeDark) mode = "dark";
            prefs.setThemeMode(mode);
            CounterApp.applyThemeMode(mode);
        });

        swNotif.setOnCheckedChangeListener((buttonView, isChecked) -> prefs.setNotificationsEnabled(isChecked));

        view.findViewById(R.id.btnSignOut).setOnClickListener(v -> {
            CounterAuthManager auth = new CounterAuthManager(requireContext());
            auth.signOutAsync(() -> {
                if (getActivity() != null) {
                    getActivity().runOnUiThread(() -> {
                        Intent i = new Intent(requireContext(), LoginActivity.class);
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                        startActivity(i);
                    });
                }
            });
        });
    }
}
