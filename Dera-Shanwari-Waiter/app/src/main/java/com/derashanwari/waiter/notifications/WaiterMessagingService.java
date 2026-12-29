package com.derashanwari.waiter.notifications;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.derashanwari.waiter.R;
import com.derashanwari.waiter.WaiterApp;
import com.derashanwari.waiter.data.local.WaiterDatabase;
import com.derashanwari.waiter.data.local.WaiterNotificationEntity;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.network.ApiClient;
import com.derashanwari.waiter.ui.activities.MainActivity;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterPrefs;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;

public class WaiterMessagingService extends FirebaseMessagingService {

    private static final String PREF_DEDUPE = "waiter_fcm_dedupe";
    private static final String KEY_SEEN = "seen_event_ids";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        registerFcmTokenAsync(token);
    }

    public static JSONObject buildRegisterPayload(String token, String deviceId) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("fcmToken", token == null ? "" : token.trim());
            payload.put("deviceId", deviceId == null ? "" : deviceId.trim());
            payload.put("portal", "waiter");
            payload.put("platform", "android_native");
            payload.put("permissionState", "granted");
            payload.put("enabled", true);
            return payload;
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private synchronized boolean markEventIdNew(String eventId) {
        if (eventId == null || eventId.trim().isEmpty()) return true;
        String clean = eventId.trim();
        SharedPreferences sp = getSharedPreferences(PREF_DEDUPE, MODE_PRIVATE);
        String raw = sp.getString(KEY_SEEN, "");
        String[] parts = raw == null || raw.isEmpty() ? new String[0] : raw.split(",");
        for (String p : parts) {
            if (clean.equals(p)) return false;
        }
        StringBuilder sb = new StringBuilder(clean);
        for (int i = 0; i < Math.min(parts.length, 49); i++) {
            sb.append(',').append(parts[i]);
        }
        sp.edit().putString(KEY_SEEN, sb.toString()).apply();
        return true;
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        super.onMessageReceived(message);
        WaiterPrefs prefs = new WaiterPrefs(this);
        if (!prefs.isNotificationsEnabled()) return;

        Map<String, String> data = message.getData();
        String eventId = data.getOrDefault("eventId", "");
        if (!markEventIdNew(eventId)) return;

        String title = message.getNotification() != null && message.getNotification().getTitle() != null
                ? message.getNotification().getTitle()
                : data.getOrDefault("title", "Dera Shanwari Waiter Alert");
        String body = message.getNotification() != null && message.getNotification().getBody() != null
                ? message.getNotification().getBody()
                : data.getOrDefault("body", "A dining table order update is ready.");
        String tableId = data.getOrDefault("tableId", "");
        String orderId = data.getOrDefault("orderId", "");
        String type = data.getOrDefault("type", "kitchen_ready");

        Executors.newSingleThreadExecutor().execute(() -> {
            WaiterNotificationEntity entity = new WaiterNotificationEntity();
            entity.id = FormatUtils.newUuid();
            entity.title = title;
            entity.body = body;
            entity.tableId = tableId;
            entity.orderId = orderId;
            entity.type = type;
            entity.read = false;
            entity.createdAtMs = System.currentTimeMillis();
            WaiterDatabase.getInstance(this).waiterDao().upsertNotification(entity);
        });

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (!tableId.isEmpty()) openIntent.putExtra("open_table_id", tableId);
        if (!orderId.isEmpty()) openIntent.putExtra("orderId", orderId);

        PendingIntent pi = PendingIntent.getActivity(
                this,
                (int) (System.currentTimeMillis() & 0x7FFF),
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, WaiterApp.CHANNEL_WAITER_ALERTS)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify((int) (System.currentTimeMillis() & 0xFFFF), builder.build());
        }

        if (WaiterApp.getInstance() != null && WaiterApp.getInstance().getRepository() != null) {
            WaiterApp.getInstance().getRepository().triggerSilentSync();
        }
    }

    private void registerFcmTokenAsync(String token) {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                WaiterSessionEntity session = WaiterDatabase.getInstance(this).waiterDao().getSessionSync();
                if (session == null || !session.active) return;
                SharedPreferences sp = getSharedPreferences(PREF_DEDUPE, MODE_PRIVATE);
                String deviceId = sp.getString("device_id", "");
                if (deviceId == null || deviceId.isEmpty()) {
                    deviceId = "waiter_" + UUID.randomUUID().toString();
                    sp.edit().putString("device_id", deviceId).apply();
                }
                JSONObject payload = buildRegisterPayload(token, deviceId);
                new ApiClient().post("/api/push/register", payload);
            } catch (Exception ignored) {
            }
        });
    }
}
