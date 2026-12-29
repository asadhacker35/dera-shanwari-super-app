package com.shanwari.admin.notifications;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.activities.OrderDetailActivity;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.data.local.AdminDatabase;
import com.shanwari.admin.data.local.AdminNotificationEntity;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.utils.PreferencesManager;

import org.json.JSONObject;

import java.util.Map;
import java.util.UUID;

/**
 * Handles Firebase Cloud Messaging alerts for critical Admin escalations and ops alerts.
 * Registers refreshed tokens with POST /api/push/register using server-required schema.
 */
public class AdminMessagingService extends FirebaseMessagingService {
    private static final String TAG = "DeraAdminFCM";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        registerTokenWithBackend(token);
    }

    public static JSONObject buildRegisterPayload(String token, String deviceId) {
        try {
            JSONObject body = new JSONObject();
            body.put("fcmToken", token == null ? "" : token.trim());
            body.put("deviceId", deviceId == null ? "" : deviceId.trim());
            body.put("portal", "admin");
            body.put("platform", "android_native");
            body.put("permissionState", "granted");
            body.put("enabled", true);
            return body;
        } catch (Throwable t) {
            return new JSONObject();
        }
    }

    public static void registerTokenWithBackend(String token) {
        if (token == null || token.trim().isEmpty()) return;
        AdminApp app = AdminApp.getInstance();
        if (app == null || AuthSessionManager.getCurrentUser() == null) return;
        JSONObject body = buildRegisterPayload(token, PreferencesManager.getOrCreateDeviceId(app));
        ApiClient.request(
                app,
                "POST",
                "/api/push/register",
                body,
                true,
                new ApiClient.Callback() {
                    @Override
                    public void onSuccess(int code, String resp) {
                        Log.d(TAG, "FCM token registered with backend.");
                    }

                    @Override
                    public void onError(int code, String errorMessage) {
                        Log.w(TAG, "FCM registration deferred (HTTP " + code + ").");
                    }
                }
        );
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        if (!PreferencesManager.isNotificationsEnabled(this)) return;

        Map<String, String> data = remoteMessage.getData();
        String eventId = data.getOrDefault("eventId", "");
        if (!eventId.isEmpty() && !PreferencesManager.markEventIdSeenIfNew(this, eventId)) {
            return; // Deduplicated
        }

        String title = remoteMessage.getNotification() != null && remoteMessage.getNotification().getTitle() != null
                ? remoteMessage.getNotification().getTitle()
                : data.getOrDefault("title", "Dera Shanwari Admin");
        String body = remoteMessage.getNotification() != null && remoteMessage.getNotification().getBody() != null
                ? remoteMessage.getNotification().getBody()
                : data.getOrDefault("body", "New critical restaurant alert");
        String orderId = data.getOrDefault("orderId", "");
        String type = data.getOrDefault("type", "operational_alert");

        AdminDatabase.IO_EXECUTOR.execute(() -> {
            AdminNotificationEntity entity = new AdminNotificationEntity();
            entity.id = UUID.randomUUID().toString();
            entity.eventId = eventId.isEmpty() ? entity.id : eventId;
            entity.title = title;
            entity.body = body;
            entity.orderId = orderId == null ? "" : orderId;
            entity.type = type == null ? "operational_alert" : type;
            entity.read = false;
            entity.createdAtMs = System.currentTimeMillis();
            AdminDatabase.getInstance(getApplicationContext()).adminDao().insertNotificationIgnore(entity);
        });

        Intent openIntent;
        if (orderId != null && !orderId.isEmpty()) {
            openIntent = new Intent(this, OrderDetailActivity.class);
            openIntent.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, orderId);
        } else {
            openIntent = new Intent(this, MainActivity.class);
        }
        openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                (int) (System.currentTimeMillis() & 0xffff),
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, AdminApp.CHANNEL_ADMIN_OPS_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setSmallIcon(R.drawable.ic_notifications)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);

        if (ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
                || android.os.Build.VERSION.SDK_INT < 33) {
            NotificationManagerCompat.from(this).notify((int) (System.currentTimeMillis() & 0x7fffffff), builder.build());
        }
    }
}
