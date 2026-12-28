package com.shanwari.rider.notifications;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import com.shanwari.rider.R;
import com.shanwari.rider.RiderApp;
import com.shanwari.rider.activities.DeliveryDetailActivity;
import com.shanwari.rider.activities.MainActivity;
import com.shanwari.rider.auth.RiderAuthManager;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.RiderDatabase;
import com.shanwari.rider.data.local.RiderNotificationEntity;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.RiderDataSanitizer;
import com.shanwari.rider.utils.RiderPrefs;

import java.util.Map;
import java.util.UUID;

/**
 * Firebase Cloud Messaging service for Dera Shanwari Rider.
 * Sanitizes all notification text to ensure zero financial information is ever displayed,
 * saves alerts into Room notification inbox, triggers background assignment refresh,
 * and deep-links taps directly to the assigned delivery detail screen.
 */
public class RiderMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        RiderPrefs.getInstance(this).setFcmToken(token);
        RiderDatabase.IO_EXECUTOR.execute(() -> {
            String riderId = RiderAuthManager.getInstance(this).getActiveRiderIdSync();
            if (riderId != null && !riderId.isEmpty()) {
                RiderAuthManager.getInstance(this).pushTokenRegistrationBlocking(token, riderId, "");
            }
        });
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        super.onMessageReceived(message);

        Map<String, String> data = message.getData();
        String rawTitle = message.getNotification() != null && message.getNotification().getTitle() != null
                ? message.getNotification().getTitle()
                : data.get("title");
        String rawBody = message.getNotification() != null && message.getNotification().getBody() != null
                ? message.getNotification().getBody()
                : data.get("body");

        String safeTitle = RiderDataSanitizer.sanitizeNotificationText(
                FormatUtils.safeText(rawTitle, "Delivery Update"));
        String safeBody = RiderDataSanitizer.sanitizeNotificationText(
                FormatUtils.safeText(rawBody, "Open Dera Shanwari Rider to view your delivery."));

        String assignmentId = FormatUtils.safeText(data.get("assignmentId"), "");
        String orderId = FormatUtils.safeText(data.get("orderId"), "");
        String type = FormatUtils.safeText(data.get("type"), "assignment");

        RiderDatabase.IO_EXECUTOR.execute(() -> {
            String riderId = RiderAuthManager.getInstance(this).getActiveRiderIdSync();
            if (riderId != null && !riderId.isEmpty()) {
                RiderNotificationEntity entity = new RiderNotificationEntity();
                entity.id = UUID.randomUUID().toString();
                entity.riderId = riderId;
                entity.title = safeTitle;
                entity.body = safeBody;
                entity.type = type;
                entity.orderId = orderId;
                entity.assignmentId = assignmentId;
                entity.read = false;
                entity.createdAtMs = System.currentTimeMillis();
                RiderDatabase.getInstance(this).riderNotificationDao().upsert(entity);

                // Refresh local Room cache immediately with latest assignments
                RiderRepository.getInstance(this).fetchAndMergeAssignmentsBlocking(riderId);
            }
        });

        if (!RiderPrefs.getInstance(this).isNotificationsEnabled()) return;
        showLocalNotification(safeTitle, safeBody, assignmentId, orderId);
    }

    private void showLocalNotification(String title, String body, String assignmentId, String orderId) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        Intent intent;
        if (assignmentId != null && !assignmentId.isEmpty()) {
            intent = new Intent(this, DeliveryDetailActivity.class);
            intent.putExtra(DeliveryDetailActivity.EXTRA_ASSIGNMENT_ID, assignmentId);
            intent.putExtra(DeliveryDetailActivity.EXTRA_ORDER_ID, orderId);
        } else {
            intent = new Intent(this, MainActivity.class);
            intent.putExtra(MainActivity.EXTRA_OPEN_TAB, MainActivity.TAB_DELIVERIES);
        }
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

        int reqCode = (int) (System.currentTimeMillis() & 0x7FFFFFFF);
        PendingIntent pi = PendingIntent.getActivity(
                this, reqCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, RiderApp.CHANNEL_DELIVERIES)
                .setSmallIcon(R.drawable.ic_delivery)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setPriority(NotificationCompat.PRIORITY_HIGH);

        if (!RiderPrefs.getInstance(this).isSoundEnabled()) {
            builder.setSilent(true);
        }

        NotificationManagerCompat.from(this).notify(reqCode, builder.build());
    }
}
