package com.derashanwari.admin.models;

import com.google.firebase.firestore.DocumentSnapshot;

import java.util.Map;

public class StaffAccessModel {
    public String email;
    public String label;
    public String role;
    public String status;
    public boolean active;
    public String uid;
    public boolean canReleaseTables;
    public boolean canManageOffers;

    public static StaffAccessModel fromSnapshot(DocumentSnapshot doc) {
        StaffAccessModel m = new StaffAccessModel();
        m.email = doc.getString("email") != null ? doc.getString("email") : doc.getId();
        m.label = doc.getString("label") != null ? doc.getString("label") : "";
        m.role = doc.getString("role") != null ? doc.getString("role") : "counter";
        m.status = doc.getString("status") != null ? doc.getString("status") : "active";
        Boolean act = doc.getBoolean("active");
        m.active = act != null && act;
        m.uid = doc.getString("uid");
        Boolean rel = doc.getBoolean("canReleaseTables");
        m.canReleaseTables = rel != null && rel;
        Boolean off = doc.getBoolean("canManageOffers");
        m.canManageOffers = off != null && off;
        Object perms = doc.get("permissions");
        if (perms instanceof Map<?, ?>) {
            Map<?, ?> pMap = (Map<?, ?>) perms;
            if (Boolean.TRUE.equals(pMap.get("releaseTables"))) m.canReleaseTables = true;
            if (Boolean.TRUE.equals(pMap.get("manageOffers"))) m.canManageOffers = true;
        }
        return m;
    }
}
