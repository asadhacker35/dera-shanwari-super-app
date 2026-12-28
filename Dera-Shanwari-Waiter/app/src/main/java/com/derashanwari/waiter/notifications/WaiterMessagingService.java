package com.derashanwari.waiter.notifications;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;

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
import java.util.concurrent.Executors;

public class WaiterMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        registerFcmTokenAsync(token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        super.onMessageReceived(message);
        WaiterPrefs prefs = new WaiterPrefs(this);
        if (!prefs.isNotificationsEnabled()) return;

        Map<String, String> data = message.getData();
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

        PendingIntent pi = PendingIntent.getActivity(
                this,
                (int) (System.currentTimeMillis() & 0x7FFF),
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, WaiterApp.CHANNEL_WAITER_ALERTS)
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
                JSONObject payload = new JSONObject();
                payload.put("token", token);
                payload.put("portal", "waiter");
                payload.put("platform", "android");
                payload.put("email", session.email);
                new ApiClient().post("/api/push/register", payload);
            } catch (Exception ignored) {
            }
        });
    }
}
