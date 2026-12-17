package com.shanwari.rider.ui;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;

import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.R;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.model.AppNotification;

import java.util.List;

public class NotificationsActivity extends BaseRiderActivity {
    private RiderRepository repository;
    private ListenerRegistration notifReg;
    private NotificationAdapter adapter;
    private TextView txtEmpty;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_notifications);

        repository = new RiderRepository(this);
        txtEmpty = findViewById(R.id.txtNotifEmpty);
        findViewById(R.id.btnNotifBack).setOnClickListener(v -> finish());

        RecyclerView recycler = findViewById(R.id.recyclerNotifications);
        recycler.setLayoutManager(new LinearLayoutManager(this));
        adapter = new NotificationAdapter(item -> {
            repository.markNotificationRead(item.id);
            if (!item.orderId.isEmpty()) {
                Intent i = new Intent(this, OrderDetailActivity.class);
                i.putExtra(OrderDetailActivity.EXTRA_ORDER_ID, item.orderId);
                startActivity(i);
            }
        });
        recycler.setAdapter(adapter);
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            finish();
            return;
        }
        notifReg = repository.listenNotifications(user.getUid(), new RiderRepository.Callback<List<AppNotification>>() {
            @Override
            public void onSuccess(List<AppNotification> items) {
                if (isFinishing() || isDestroyed()) return;
                adapter.submitList(items != null ? items : java.util.Collections.emptyList());
                txtEmpty.setVisibility(items == null || items.isEmpty() ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                Toast.makeText(NotificationsActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (notifReg != null) {
            notifReg.remove();
            notifReg = null;
        }
    }
}
