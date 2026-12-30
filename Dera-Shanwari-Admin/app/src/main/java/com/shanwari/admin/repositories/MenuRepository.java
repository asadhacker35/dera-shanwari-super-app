package com.shanwari.admin.repositories;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.MenuCategory;
import com.shanwari.admin.models.MenuItem;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Cloud Firestore repository for menuCategories & menuItems on explicit named database.
 */
public class MenuRepository {
    public interface CategoriesCallback {
        void onSuccess(List<MenuCategory> categories);
        void onError(String message);
    }

    public interface ItemsCallback {
        void onSuccess(List<MenuItem> items);
        void onError(String message);
    }

    public interface SaveCallback {
        void onSuccess();
        void onError(String message);
    }

    public void fetchCategories(CategoriesCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("menuCategories").limit(100).get()
                .addOnSuccessListener(snap -> {
                    List<MenuCategory> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        MenuCategory c = new MenuCategory();
                        c.id = d.getId();
                        c.name = d.getString("name") != null ? d.getString("name") : d.getId();
                        c.primaryCategory = d.getString("primaryCategory") != null ? d.getString("primaryCategory") : "Pakistani Food";
                        Long sort = d.getLong("sortOrder");
                        c.sortOrder = sort != null ? sort.intValue() : 0;
                        Boolean act = d.getBoolean("active");
                        c.active = act == null || act;
                        list.add(c);
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load categories: " + e.getMessage()));
    }

    public void fetchMenuItems(ItemsCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("menuItems").limit(300).get()
                .addOnSuccessListener(snap -> {
                    List<MenuItem> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        list.add(parseMenuItem(d));
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load menu: " + e.getMessage()));
    }

    public void saveMenuItem(MenuItem item, SaveCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        String docId = (item.id == null || item.id.trim().isEmpty())
                ? "item_" + System.currentTimeMillis()
                : item.id.trim();
        Map<String, Object> map = new HashMap<>();
        map.put("id", docId);
        map.put("name", item.name.trim());
        map.put("categoryName", item.categoryName);
        map.put("primaryCategory", item.primaryCategory);
        map.put("department", item.department);
        map.put("description", item.description);
        map.put("imageUrl", item.imageUrl);
        map.put("pricePkr", item.pricePkr);
        map.put("available", item.available);
        List<Map<String, Object>> variantsList = new ArrayList<>();
        if (item.halfPricePkr > 0) {
            Map<String, Object> halfV = new HashMap<>();
            halfV.put("id", "half");
            halfV.put("name", "Half");
            halfV.put("label", "Half");
            halfV.put("pricePkr", item.halfPricePkr);
            variantsList.add(halfV);
        }
        if (item.fullPricePkr > 0) {
            Map<String, Object> fullV = new HashMap<>();
            fullV.put("id", "full");
            fullV.put("name", "Full");
            fullV.put("label", "Full");
            fullV.put("pricePkr", item.fullPricePkr);
            variantsList.add(fullV);
        }
        if (item.kgPricePkr > 0) {
            Map<String, Object> kgV = new HashMap<>();
            kgV.put("id", "kg");
            kgV.put("name", "1 KG");
            kgV.put("label", "1 KG");
            kgV.put("pricePkr", item.kgPricePkr);
            variantsList.add(kgV);
        }
        if (!variantsList.isEmpty()) map.put("variants", variantsList);
        map.put("updatedAt", String.valueOf(System.currentTimeMillis()));

        db.collection("menuItems").document(docId)
                .set(map, com.google.firebase.firestore.SetOptions.merge())
                .addOnSuccessListener(v -> cb.onSuccess())
                .addOnFailureListener(e -> cb.onError("Failed to save dish: " + e.getMessage()));
    }

    public void toggleAvailability(String itemId, boolean available, SaveCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("menuItems").document(itemId)
                .update("available", available)
                .addOnSuccessListener(v -> cb.onSuccess())
                .addOnFailureListener(e -> cb.onError("Failed to update availability."));
    }

    @SuppressWarnings("unchecked")
    private MenuItem parseMenuItem(DocumentSnapshot d) {
        MenuItem m = new MenuItem();
        m.id = d.getId();
        m.name = d.getString("name") != null ? d.getString("name") : "Dish";
        m.categoryId = d.getString("categoryId") != null ? d.getString("categoryId") : "";
        m.categoryName = d.getString("categoryName") != null ? d.getString("categoryName") : "";
        m.primaryCategory = d.getString("primaryCategory") != null ? d.getString("primaryCategory") : "Pakistani Food";
        m.department = d.getString("department") != null ? d.getString("department") : "Pakistani Food";
        m.description = d.getString("description") != null ? d.getString("description") : "";
        m.imageUrl = d.getString("imageUrl") != null ? d.getString("imageUrl") : "";
        Object priceObj = d.get("pricePkr") != null ? d.get("pricePkr") : d.get("price");
        m.pricePkr = priceObj instanceof Number ? ((Number) priceObj).doubleValue() : 0;
        Boolean avail = d.getBoolean("available");
        m.available = avail == null || avail;
        Object vObj = d.get("variants");
        if (vObj instanceof Map) {
            Map<String, Object> vm = (Map<String, Object>) vObj;
            for (Map.Entry<String, Object> e : vm.entrySet()) {
                if (e.getValue() instanceof Number) {
                    double val = ((Number) e.getValue()).doubleValue();
                    m.variants.put(e.getKey(), val);
                    String k = e.getKey().toLowerCase();
                    if (k.contains("half")) m.halfPricePkr = val;
                    else if (k.contains("full")) m.fullPricePkr = val;
                    else if (k.contains("kg")) m.kgPricePkr = val;
                }
            }
        } else if (vObj instanceof List) {
            for (Object entry : (List<?>) vObj) {
                if (entry instanceof Map) {
                    Map<?, ?> vm = (Map<?, ?>) entry;
                    Object lblObj = vm.get("name") != null ? vm.get("name") : vm.get("label");
                    Object prObj = vm.get("pricePkr") != null ? vm.get("pricePkr") : vm.get("price");
                    if (lblObj != null && prObj instanceof Number) {
                        String key = String.valueOf(lblObj);
                        double val = ((Number) prObj).doubleValue();
                        m.variants.put(key, val);
                        String k = key.toLowerCase();
                        if (k.contains("half")) m.halfPricePkr = val;
                        else if (k.contains("full")) m.fullPricePkr = val;
                        else if (k.contains("kg")) m.kgPricePkr = val;
                    }
                }
            }
        }
        return m;
    }
}
