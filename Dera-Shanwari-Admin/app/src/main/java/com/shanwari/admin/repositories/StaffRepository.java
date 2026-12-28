package com.shanwari.admin.repositories;

import android.content.Context;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.models.StaffMember;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.services.RolePermissionHelper;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Manages staff accounts (authorizedEmails), waiters, riders, and granular permissions.
 * Permission/role editing is strictly restricted to the verified Owner/Super Admin account.
 */
public class StaffRepository {
    public interface StaffListCallback {
        void onSuccess(List<StaffMember> members);
        void onError(String message);
    }

    public interface ActionCallback {
        void onSuccess(String message);
        void onError(String message);
    }

    public void fetchAllStaff(StaffListCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        List<StaffMember> combined = new ArrayList<>();
        db.collection("authorizedEmails").limit(100).get()
                .addOnSuccessListener(snap -> {
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        combined.add(parseStaff(d, "staff"));
                    }
                    db.collection("riders").limit(100).get()
                            .addOnSuccessListener(rSnap -> {
                                for (DocumentSnapshot d : rSnap.getDocuments()) {
                                    combined.add(parseStaff(d, "rider"));
                                }
                                db.collection("waiters").limit(100).get()
                                        .addOnSuccessListener(wSnap -> {
                                            for (DocumentSnapshot d : wSnap.getDocuments()) {
                                                combined.add(parseStaff(d, "waiter"));
                                            }
                                            cb.onSuccess(combined);
                                        })
                                        .addOnFailureListener(e -> cb.onSuccess(combined));
                            })
                            .addOnFailureListener(e -> cb.onSuccess(combined));
                })
                .addOnFailureListener(e -> cb.onError("Unable to load staff records."));
    }

    public void fetchRiders(StaffListCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("riders").limit(100).get()
                .addOnSuccessListener(snap -> {
                    List<StaffMember> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        list.add(parseStaff(d, "rider"));
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load riders."));
    }

    public void updateStaffPermissions(Context context, StaffMember member, Map<String, Boolean> newPerms, boolean active, ActionCallback cb) {
        if (!RolePermissionHelper.canEditStaffPermissions(AuthSessionManager.isVerifiedOwner())) {
            cb.onError("Only the Owner / Super Admin can modify staff permissions.");
            return;
        }
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }

        String collection = "rider".equals(member.type) ? "riders" : "waiter".equals(member.type) ? "waiters" : "authorizedEmails";
        Map<String, Object> patch = new HashMap<>();
        patch.put("active", active);
        patch.put("status", active ? "active" : "inactive");
        patch.put("permissions", newPerms);
        db.collection(collection).document(member.id)
                .update(patch)
                .addOnSuccessListener(v -> {
                    // Sync with Supabase staff-permissions endpoint if firebase_uid is known
                    if (member.uid != null && !member.uid.trim().isEmpty()) {
                        try {
                            JSONObject body = new JSONObject();
                            body.put("permissions", new JSONObject(newPerms));
                            ApiClient.request(context, "PUT", "/api/supabase/staff-permissions/" + member.uid.trim(), body, true, new ApiClient.Callback() {
                                @Override
                                public void onSuccess(int code, String resp) {}
                                @Override
                                public void onError(int code, String msg) {}
                            });
                        } catch (Throwable ignored) {}
                    }
                    cb.onSuccess("Staff permissions saved.");
                })
                .addOnFailureListener(e -> cb.onError("Failed to save permissions: " + e.getMessage()));
    }

    @SuppressWarnings("unchecked")
    private StaffMember parseStaff(DocumentSnapshot d, String type) {
        StaffMember s = new StaffMember();
        s.id = d.getId();
        s.type = type;
        s.uid = d.getString("uid") != null ? d.getString("uid") : d.getId();
        s.email = d.getString("email") != null ? d.getString("email") : (type.equals("staff") ? d.getId() : "");
        s.name = d.getString("name") != null ? d.getString("name") : s.email;
        s.phone = d.getString("phone") != null ? d.getString("phone") : "";
        s.role = d.getString("role") != null ? d.getString("role") : type;
        Boolean act = d.getBoolean("active");
        s.active = act == null || act;
        s.status = d.getString("status") != null ? d.getString("status") : (s.active ? "active" : "inactive");
        Object pObj = d.get("permissions");
        if (pObj instanceof Map) {
            Map<String, Object> pm = (Map<String, Object>) pObj;
            for (Map.Entry<String, Object> e : pm.entrySet()) {
                if (e.getValue() instanceof Boolean) {
                    s.permissions.put(e.getKey(), (Boolean) e.getValue());
                }
            }
        }
        return s;
    }
}
