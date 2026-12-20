package com.derashanwari.waiter.auth;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.annotation.NonNull;

import com.derashanwari.waiter.firebase.Constants;
import com.derashanwari.waiter.firebase.FirestoreProvider;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.firestore.SetOptions;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

public class DeviceAuthorizationManager {

    public interface Callback {
        void onResult(boolean authorized, boolean canReleaseTables, String deviceId, String message);
    }

    private static final String PREFS = "dera_waiter_device_auth";
    private static final String KEY_DEVICE_ID = "installation_device_id";
    private final Context context;
    private final SharedPreferences prefs;

    public DeviceAuthorizationManager(@NonNull Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public String getOrCreateDeviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, null);
        if (id == null || id.isEmpty()) {
            id = "DS-WTR-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase(Locale.US);
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public void verifyOrRegisterDevice(@NonNull Callback cb) {
        String deviceId = getOrCreateDeviceId();
        FirebaseAuth auth = FirebaseAuth.getInstance();

        Runnable check = () -> FirestoreProvider.getDb()
                .collection(Constants.COL_DEVICE_SYNC_STATE)
                .document(deviceId)
                .get()
                .addOnSuccessListener(doc -> {
                    boolean approved = doc.exists() && Boolean.TRUE.equals(doc.getBoolean("authorized"));
                    boolean canRelease = doc.exists() && Boolean.TRUE.equals(doc.getBoolean("canReleaseTables"));
                    if (approved) {
                        cb.onResult(true, canRelease, deviceId, "Authorized Waiter Device (" + deviceId + ")");
                    } else {
                        registerPending(deviceId);
                        cb.onResult(false, false, deviceId, "Pending Owner Approval in Admin App · ID: " + deviceId);
                    }
                })
                .addOnFailureListener(e ->
                        cb.onResult(false, false, deviceId, "Offline Mode · Orders queue locally (" + deviceId + ")"));

        if (auth.getCurrentUser() != null) {
            check.run();
        } else {
            auth.signInAnonymously()
                    .addOnSuccessListener(r -> check.run())
                    .addOnFailureListener(e ->
                            cb.onResult(false, false, deviceId, "Offline Waiter Mode · ID: " + deviceId));
        }
    }

    private void registerPending(String deviceId) {
        Map<String, Object> doc = new HashMap<>();
        doc.put("deviceId", deviceId);
        doc.put("appRole", Constants.APP_ROLE);
        doc.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
        doc.put("packageName", context.getPackageName());
        doc.put("status", "pending");
        doc.put("canReleaseTables", false);
        doc.put("updatedAt", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date()));
        FirestoreProvider.getDb()
                .collection(Constants.COL_DEVICE_SYNC_STATE)
                .document(deviceId)
                .set(doc, SetOptions.merge());
    }
}
