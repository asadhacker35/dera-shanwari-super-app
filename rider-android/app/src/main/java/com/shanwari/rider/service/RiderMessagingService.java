package com.shanwari.rider.service;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import com.shanwari.rider.DeraRiderApp;
import com.shanwari.rider.R;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.ui.DashboardActivity;
import com.shanwari.rider.ui.OrderDetailActivity;

import java.util.Map;

public class RiderMessagingService extends FirebaseMessagingService {
    private static final String PREF_DEDUP = "dera_rider_push_dedup";
    private static final String KEY_LAST_EVENT_ID = "last_event_id";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        RiderRepository.saveFcmTokenStatic(getApplicationContext(), token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        try {
            Map<String, String> data = remoteMessage.getData();

            String eventId = data.get("eventId");
            if (eventId != null && !eventId.isEmpty()) {
                SharedPreferences prefs = getSharedPreferences(PREF_DEDUP, MODE_PRIVATE);
                String lastEvent = prefs.getString(KEY_LAST_EVENT_ID, "");
                if (eventId.equals(lastEvent)) {
                    return; // Deduplicate identical push event
                }
                prefs.edit().putString(KEY_LAST_EVENT_ID, eventId).apply();
            }

            String orderId = data.get("orderId");
            String assignmentId = data.get("assignmentId");
            String orderNumber = data.get("orderNumber");
            String eventType = data.get("eventType");
            String paymentTag = data.get("paymentTag");

            String title = "New Delivery Assigned";
            // Privacy by default: never include customer phone or address on lock-screen previews
            String body;
            if ("cancelled".equals(eventType)) {
                title = "Delivery Cancelled";
                body = "Order " + (orderNumber != null ? orderNumber : "") + " was updated/cancelled.";
            } else if (orderNumber != null && !orderNumber.isEmpty()) {
                String paySuffix = (paymentTag != null && !paymentTag.isEmpty()) ? " · " + paymentTag : "";
                body = "Order " + orderNumber + paySuffix + ". Tap to Accept and unlock customer details.";
            } else {
                body = "You have a new Dera Shanwari delivery assignment. Tap to open.";
            }

            Intent tapIntent;
            if ((assignmentId != null && !assignmentId.isEmpty()) || (orderId != null && !orderId.isEmpty())) {
                tapIntent = new Intent(this, OrderDetailActivity.class);
                if (assignmentId != null && !assignmentId.isEmpty()) {
                    tapIntent.putExtra(OrderDetailActivity.EXTRA_ASSIGNMENT_ID, assignmentId);
                }
                if (orderId != null && !orderId.isEmpty()) {
                    tapIntent.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, orderId);
                }
            } else {
                tapIntent = new Intent(this, DashboardActivity.class);
            }
            tapIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

            int notifId = (orderId != null && !orderId.isEmpty()) ? orderId.hashCode() : (int) System.currentTimeMillis();
            int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                    : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getActivity(this, notifId, tapIntent, piFlags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, DeraRiderApp.CHANNEL_ASSIGNMENTS)
                    .setSmallIcon(R.drawable.ic_notif_rider)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setContentIntent(pi);

            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(notifId, builder.build());
            }
        } catch (Throwable ignored) {
        }
    }
}
