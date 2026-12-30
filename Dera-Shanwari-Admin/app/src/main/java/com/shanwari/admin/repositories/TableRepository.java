package com.shanwari.admin.repositories;

import android.content.Context;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.DiningTable;
import com.shanwari.admin.services.ApiClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Fetches live dining tables from Supabase backend (/api/supabase/tables) with Firestore read fallback.
 * Uses authorized server endpoints to settle/free tables.
 */
public class TableRepository {
    public interface TablesCallback {
        void onSuccess(List<DiningTable> tables);
        void onError(String message);
    }

    public interface ActionCallback {
        void onSuccess(String message);
        void onError(String message);
    }

    public void fetchTables(Context context, TablesCallback cb) {
        ApiClient.request(context, "GET", "/api/supabase/tables", null, true, new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                try {
                    JSONObject root = new JSONObject(body);
                    JSONArray arr = root.optJSONArray("tables");
                    List<DiningTable> list = new ArrayList<>();
                    if (arr != null) {
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject t = arr.optJSONObject(i);
                            if (t == null) continue;
                            DiningTable dt = new DiningTable();
                            dt.id = t.optString("id", t.optString("table_code", ""));
                            dt.tableCode = t.optString("table_code", t.optString("tableCode", dt.id));
                            dt.label = t.optString("label", t.optString("name", dt.tableCode));
                            dt.floorName = t.optString("floor_name", t.optString("floorName", "Main Hall"));
                            dt.seats = Math.max(2, t.optInt("seats", t.optInt("capacity", 4)));
                            dt.status = t.optString("status", "free");
                            dt.activeOrderId = t.optString("active_order_id", t.optString("activeOrderId", ""));
                            dt.activeOrderNumber = t.optString("active_order_number", t.optString("activeOrderNumber", ""));
                            dt.activeBillPkr = t.optDouble("active_bill_pkr", t.optDouble("activeBillPkr", 0));
                            list.add(dt);
                        }
                    }
                    if (!list.isEmpty()) {
                        cb.onSuccess(list);
                    } else {
                        fetchTablesFromFirestore(cb);
                    }
                } catch (Throwable t) {
                    fetchTablesFromFirestore(cb);
                }
            }

            @Override
            public void onError(int code, String errorMessage) {
                fetchTablesFromFirestore(cb);
            }
        });
    }

    private void fetchTablesFromFirestore(TablesCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Unable to load tables."); return; }
        db.collection("tables").limit(100).get()
                .addOnSuccessListener(snap -> {
                    List<DiningTable> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        DiningTable dt = new DiningTable();
                        dt.id = d.getId();
                        Object numObj = d.get("code") != null ? d.get("code") : d.get("number");
                        dt.tableCode = numObj != null && !String.valueOf(numObj).trim().isEmpty()
                                ? String.valueOf(numObj).trim() : d.getId();
                        dt.label = d.getString("label") != null ? d.getString("label") : "Table " + dt.tableCode;
                        dt.floorName = d.getString("floorName") != null ? d.getString("floorName") : "Main Hall";
                        Object seatsObj = d.get("seats") != null ? d.get("seats") : d.get("capacity");
                        dt.seats = seatsObj instanceof Number ? ((Number) seatsObj).intValue() : 4;
                        dt.status = d.getString("status") != null ? d.getString("status") : "free";
                        dt.activeOrderId = d.getString("activeOrderId") != null ? d.getString("activeOrderId") : "";
                        Object billObj = d.get("activeBillPkr");
                        dt.activeBillPkr = billObj instanceof Number ? ((Number) billObj).doubleValue() : 0;
                        list.add(dt);
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load tables."));
    }

    public void freeTable(Context context, String tableId, ActionCallback cb) {
        ApiClient.request(context, "POST", "/api/supabase/tables/" + tableId + "/free", new JSONObject(), true, new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                cb.onSuccess("Table released.");
            }
            @Override
            public void onError(int code, String errorMessage) {
                cb.onError(errorMessage);
            }
        });
    }
}
