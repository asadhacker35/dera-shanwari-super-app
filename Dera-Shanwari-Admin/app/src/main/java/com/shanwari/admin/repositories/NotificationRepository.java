package com.shanwari.admin.repositories;

import android.content.Context;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.NotificationItem;
import com.shanwari.admin.services.ApiClient;

import java.util.ArrayList;
import java.util.List;

public class NotificationRepository {
    public interface NotificationsCallback {
        void onSuccess(List<NotificationItem> items);
        void onError(String message);
    }

    public void fetchNotifications(NotificationsCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("notifications").limit(80).get()
                .addOnSuccessListener(snap -> {
                    List<NotificationItem> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        NotificationItem n = new NotificationItem();
                        n.id = d.getId();
                        n.title = d.getString("title") != null ? d.getString("title") : "Alert";
                        n.body = d.getString("body") != null ? d.getString("body") : d.getString("message");
                        if (n.body == null) n.body = "";
                        n.type = d.getString("type") != null ? d.getString("type") : "order";
                        n.orderId = d.getString("orderId") != null ? d.getString("orderId") : "";
                        Boolean r = d.getBoolean("read");
                        n.read = r != null && r;
                        n.createdAt = d.getString("createdAt") != null ? d.getString("createdAt") : "";
                        list.add(n);
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load notifications."));
    }

    public void checkPushStatus(Context context, ApiClient.Callback cb) {
        ApiClient.request(context, "GET", "/api/push/status", null, true, cb);
    }
}
