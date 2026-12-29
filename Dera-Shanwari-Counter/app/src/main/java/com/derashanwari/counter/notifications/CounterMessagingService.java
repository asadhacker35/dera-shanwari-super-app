package com.derashanwari.counter.notifications;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterDatabase;
import com.derashanwari.counter.data.local.CounterNotificationEntity;
import com.derashanwari.counter.ui.activities.MainActivity;
import com.derashanwari.counter.ui.activities.OrderDetailActivity;
import com.derashanwari.counter.utils.FormatUtils;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;
import java.util.concurrent.Executors;

public class CounterMessagingService extends FirebaseMessagingService {

    private static final String PREF_DEDUPE = "counter_fcm_dedupe";
    private static final String KEY_SEEN = "seen_event_ids";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        CounterApp app = CounterApp.getInstance();
        if (app != null && app.getRepository() != null) {
            app.getRepository().registerFcmTokenAsync(token);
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
        CounterApp app = CounterApp.getInstance();
        if (app != null && app.getPrefs() != null && !app.getPrefs().isNotificationsEnabled()) {
            return;
        }

        Map<String, String> data = message.getData();
        String eventId = data.get("eventId");
        if (!markEventIdNew(eventId)) return;

        String title = message.getNotification() != null && message.getNotification().getTitle() != null
                ? message.getNotification().getTitle()
                : (data.get("title") != null ? data.get("title") : "New Dera Shanwari Order");
        String body = message.getNotification() != null && message.getNotification().getBody() != null
                ? message.getNotification().getBody()
                : (data.get("body") != null ? data.get("body") : "Tap to open Counter Queue.");
        String orderId = data.get("orderId");

        // Save in local Room notifications table
        Executors.newSingleThreadExecutor().execute(() -> {
            CounterNotificationEntity entity = new CounterNotificationEntity();
            entity.id = FormatUtils.newUuid();
            entity.title = title;
            entity.body = body;
            entity.orderId = orderId;
            entity.type = data.get("type") != null ? data.get("type") : "order";
            entity.read = false;
            entity.createdAtMs = System.currentTimeMillis();
            CounterDatabase.getInstance(getApplicationContext()).counterDao().upsertNotification(entity);
        });

        // Trigger background refresh so the new order appears immediately
        if (app != null && app.getRepository() != null) {
            app.getRepository().refreshAllFromServerAsync(null);
        }

        Intent intent;
        if (orderId != null && !orderId.trim().isEmpty()) {
            intent = new Intent(this, OrderDetailActivity.class);
            intent.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, orderId.trim());
        } else {
            intent = new Intent(this, MainActivity.class);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent pi = PendingIntent.getActivity(
                this,
                (int) (System.currentTimeMillis() % 10000),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CounterApp.CHANNEL_NEW_ORDERS)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setSmallIcon(R.drawable.ic_orders_queue)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify((int) (System.currentTimeMillis() % 100000), builder.build());
        }
    }
}
