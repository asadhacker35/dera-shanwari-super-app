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

    public void grantEmailAccess(Context context, String name, String phone, String emailRaw, String roleRaw, boolean active, ActionCallback cb) {
        if (!RolePermissionHelper.canEditStaffPermissions(AuthSessionManager.isVerifiedOwner())) {
            cb.onError("Only the Owner / Super Admin can grant Gmail role access.");
            return;
        }
        String email = emailRaw == null ? "" : emailRaw.trim().toLowerCase(java.util.Locale.US);
        if (email.isEmpty() || !email.contains("@")) {
            cb.onError("Enter a valid Gmail address.");
            return;
        }
        String cleanName = name == null || name.trim().isEmpty() ? email.split("@")[0] : name.trim();
        String cleanPhone = phone == null ? "" : phone.trim();
        String role = roleRaw == null || roleRaw.trim().isEmpty() ? "counter" : roleRaw.trim().toLowerCase(java.util.Locale.US);

        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }

        String nowIso = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).format(new java.util.Date());
        List<String> rolesList = new ArrayList<>();
        rolesList.add(role);

        Map<String, Object> record = new HashMap<>();
        record.put("id", email);
        record.put("email", email);
        record.put("name", cleanName);
        record.put("phone", cleanPhone);
        record.put("role", role);
        record.put("roles", rolesList);
        record.put("active", active);
        record.put("status", active ? "active" : "suspended");
        record.put("updatedAt", nowIso);
        record.put("createdAt", nowIso);

        db.collection("authorizedEmails").document(email)
                .set(record, com.google.firebase.firestore.SetOptions.merge())
                .addOnSuccessListener(v -> {
                    // Also mirror waiter/rider directory entry with status='approved' so cross-device login unlocks immediately
                    if ("waiter".equals(role) || "rider".equals(role)) {
                        String mirrorCol = "rider".equals(role) ? "riders" : "waiters";
                        String safeDocId = email.replaceAll("[^a-z0-9]", "_");
                        Map<String, Object> mirror = new HashMap<>();
                        mirror.put("id", safeDocId);
                        mirror.put("email", email);
                        mirror.put("name", cleanName);
                        mirror.put("phone", cleanPhone);
                        mirror.put("status", active ? "approved" : "suspended");
                        mirror.put("isOnline", false);
                        mirror.put("updatedAt", nowIso);
                        db.collection(mirrorCol).document(safeDocId)
                                .set(mirror, com.google.firebase.firestore.SetOptions.merge());
                    }
                    cb.onSuccess("Granted " + role.toUpperCase(java.util.Locale.US) + " access to " + email + ".");
                })
                .addOnFailureListener(e -> cb.onError("Failed to grant Gmail access: " + e.getMessage()));
    }

    public void updateStaffPermissions(Context context, StaffMember member, Map<String, Boolean> newPerms, boolean active, ActionCallback cb) {
        if (!RolePermissionHelper.canEditStaffPermissions(AuthSessionManager.isVerifiedOwner())) {
            cb.onError("Only the Owner / Super Admin can modify staff permissions.");
            return;
        }
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }

        boolean isWaiterOrRider = "rider".equals(member.type) || "waiter".equals(member.type);
        String collection = "rider".equals(member.type) ? "riders" : "waiter".equals(member.type) ? "waiters" : "authorizedEmails";
        Map<String, Object> patch = new HashMap<>();
        patch.put("active", active);
        // Waiter and Rider login gates check status == 'approved' (never 'active')
        patch.put("status", isWaiterOrRider ? (active ? "approved" : "suspended") : (active ? "active" : "inactive"));
        patch.put("permissions", newPerms);
        db.collection(collection).document(member.id)
                .set(patch, com.google.firebase.firestore.SetOptions.merge())
                .addOnSuccessListener(v -> {
                    // Mirror to authorizedEmails so cross-device Gmail authorization stays consistent
                    String emailLower = member.email == null ? "" : member.email.trim().toLowerCase(java.util.Locale.US);
                    if (!"authorizedEmails".equals(collection) && emailLower.contains("@")) {
                        Map<String, Object> authPatch = new HashMap<>();
                        authPatch.put("email", emailLower);
                        authPatch.put("active", active);
                        authPatch.put("status", active ? "active" : "suspended");
                        authPatch.put("permissions", newPerms);
                        db.collection("authorizedEmails").document(emailLower)
                                .set(authPatch, com.google.firebase.firestore.SetOptions.merge());
                    }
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
