package com.shanwari.admin.repositories;

import android.content.Context;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.CustomerRecord;
import com.shanwari.admin.models.Order;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class CustomerRepository {
    public interface CustomersCallback {
        void onSuccess(List<CustomerRecord> customers);
        void onError(String message);
    }

    private final OrderRepository orderRepo = new OrderRepository();

    public void fetchCustomers(Context context, CustomersCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        Map<String, CustomerRecord> byKey = new LinkedHashMap<>();

        if (db != null) {
            db.collection("customers").limit(150).get()
                    .addOnSuccessListener(snap -> {
                        for (DocumentSnapshot d : snap.getDocuments()) {
                            CustomerRecord c = new CustomerRecord();
                            c.id = d.getId();
                            c.name = d.getString("name") != null ? d.getString("name") : "Customer";
                            c.phone = d.getString("phone") != null ? d.getString("phone") : "";
                            c.email = d.getString("email") != null ? d.getString("email") : "";
                            c.address = d.getString("address") != null ? d.getString("address") : "";
                            String key = !c.phone.isEmpty() ? c.phone : c.id;
                            byKey.put(key, c);
                        }
                        mergeOrderHistory(context, byKey, cb);
                    })
                    .addOnFailureListener(e -> mergeOrderHistory(context, byKey, cb));
        } else {
            mergeOrderHistory(context, byKey, cb);
        }
    }

    private void mergeOrderHistory(Context context, Map<String, CustomerRecord> byKey, CustomersCallback cb) {
        orderRepo.fetchOrders(context, 200, new OrderRepository.OrdersCallback() {
            @Override
            public void onSuccess(List<Order> orders) {
                for (Order o : orders) {
                    String key = (o.customerPhone != null && !o.customerPhone.isEmpty())
                            ? o.customerPhone
                            : (o.customerName != null ? o.customerName : o.id);
                    CustomerRecord rec = byKey.get(key);
                    if (rec == null) {
                        rec = new CustomerRecord();
                        rec.id = key;
                        rec.name = o.customerName;
                        rec.phone = o.customerPhone;
                        rec.address = o.deliveryAddress;
                        byKey.put(key, rec);
                    }
                    rec.totalOrders += 1;
                    if (!"cancelled".equalsIgnoreCase(o.status)) {
                        rec.totalSpentPkr += o.totalPkr;
                    }
                    if (rec.lastOrderAt.isEmpty()) rec.lastOrderAt = o.createdAt;
                }
                cb.onSuccess(new ArrayList<>(byKey.values()));
            }

            @Override
            public void onError(String message) {
                if (!byKey.isEmpty()) cb.onSuccess(new ArrayList<>(byKey.values()));
                else cb.onError(message);
            }
        });
    }
}
