package com.derashanwari.counter.auth;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.annotation.NonNull;

import com.derashanwari.counter.firebase.Constants;
import com.derashanwari.counter.firebase.FirestoreProvider;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.firestore.SetOptions;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

public class DeviceAuthorizationManager {

    public interface AuthStatusCallback {
        void onStatus(boolean authorized, String deviceId, String message);
    }

    private static final String PREFS = "dera_counter_device_auth";
    private static final String KEY_DEVICE_ID = "installation_device_id";
    private static final String KEY_PAPER_MM = "printer_paper_mm";

    private final Context context;
    private final SharedPreferences prefs;

    public DeviceAuthorizationManager(@NonNull Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public String getOrCreateDeviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, null);
        if (id == null || id.isEmpty()) {
            id = "DS-CTR-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase(Locale.US);
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public int getPaperWidthMm() {
        return prefs.getInt(KEY_PAPER_MM, 80);
    }

    public void setPaperWidthMm(int mm) {
        prefs.edit().putInt(KEY_PAPER_MM, mm == 58 ? 58 : 80).apply();
    }

    /**
     * Silently establishes a Firebase session (without showing any Gmail login screen)
     * and checks owner approval status in deviceSyncState/{deviceId}.
     */
    public void verifyOrRegisterDevice(@NonNull AuthStatusCallback callback) {
        String deviceId = getOrCreateDeviceId();
        FirebaseAuth auth = FirebaseAuth.getInstance();

        Runnable checkDeviceRecord = () -> FirestoreProvider.getDb()
                .collection(Constants.COL_DEVICE_SYNC_STATE)
                .document(deviceId)
                .get()
                .addOnSuccessListener(doc -> {
                    boolean approved = doc.exists() && Boolean.TRUE.equals(doc.getBoolean("authorized"));
                    if (approved) {
                        callback.onStatus(true, deviceId, "Authorized Counter Device (" + deviceId + ")");
                    } else {
                        registerPendingDevice(deviceId);
                        callback.onStatus(false, deviceId, "Pending Owner Approval in Admin App · Device ID: " + deviceId);
                    }
                })
                .addOnFailureListener(e ->
                        callback.onStatus(false, deviceId, "Offline / Local Mode · Device ID: " + deviceId));

        if (auth.getCurrentUser() != null) {
            checkDeviceRecord.run();
        } else {
            auth.signInAnonymously()
                    .addOnSuccessListener(r -> checkDeviceRecord.run())
                    .addOnFailureListener(e ->
                            callback.onStatus(false, deviceId, "Local POS Mode · Device ID: " + deviceId));
        }
    }

    private void registerPendingDevice(String deviceId) {
        Map<String, Object> doc = new HashMap<>();
        doc.put("deviceId", deviceId);
        doc.put("appRole", Constants.APP_ROLE);
        doc.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
        doc.put("packageName", context.getPackageName());
        doc.put("status", "pending");
        doc.put("updatedAt", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date()));
        FirestoreProvider.getDb()
                .collection(Constants.COL_DEVICE_SYNC_STATE)
                .document(deviceId)
                .set(doc, SetOptions.merge());
    }
}
