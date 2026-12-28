package com.shanwari.admin.repositories;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.SetOptions;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.InventoryItem;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class InventoryRepository {
    public interface InventoryCallback {
        void onSuccess(List<InventoryItem> items);
        void onError(String message);
    }

    public interface SaveCallback {
        void onSuccess();
        void onError(String message);
    }

    public void fetchInventory(InventoryCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("inventoryItems").limit(200).get()
                .addOnSuccessListener(snap -> {
                    List<InventoryItem> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        InventoryItem it = new InventoryItem();
                        it.id = d.getId();
                        it.name = d.getString("name") != null ? d.getString("name") : "Item";
                        it.category = d.getString("category") != null ? d.getString("category") : "Kitchen Stock";
                        it.unit = d.getString("unit") != null ? d.getString("unit") : "kg";
                        Double cur = d.getDouble("currentStock");
                        it.currentStock = cur != null ? cur : 0;
                        Double min = d.getDouble("minThreshold");
                        it.minThreshold = min != null ? min : 2;
                        Double cost = d.getDouble("costPerUnitPkr");
                        it.costPerUnitPkr = cost != null ? cost : 0;
                        list.add(it);
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load inventory."));
    }

    public void saveItem(InventoryItem item, SaveCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        String docId = (item.id == null || item.id.trim().isEmpty())
                ? "inv_" + System.currentTimeMillis()
                : item.id.trim();
        Map<String, Object> map = new HashMap<>();
        map.put("id", docId);
        map.put("name", item.name.trim());
        map.put("category", item.category);
        map.put("unit", item.unit);
        map.put("currentStock", item.currentStock);
        map.put("minThreshold", item.minThreshold);
        map.put("costPerUnitPkr", item.costPerUnitPkr);
        map.put("updatedAt", String.valueOf(System.currentTimeMillis()));
        db.collection("inventoryItems").document(docId)
                .set(map, SetOptions.merge())
                .addOnSuccessListener(v -> cb.onSuccess())
                .addOnFailureListener(e -> cb.onError("Failed to save inventory item."));
    }
}
