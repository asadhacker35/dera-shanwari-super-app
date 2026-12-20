package com.derashanwari.admin.models;

import com.google.firebase.firestore.DocumentSnapshot;

public class DeviceAuthModel {
    public String deviceId;
    public String appRole;
    public String deviceModel;
    public String packageName;
    public String status;
    public boolean authorized;
    public String updatedAt;

    public static DeviceAuthModel fromSnapshot(DocumentSnapshot doc) {
        DeviceAuthModel d = new DeviceAuthModel();
        d.deviceId = doc.getId();
        d.appRole = doc.getString("appRole") != null ? doc.getString("appRole") : "counter";
        d.deviceModel = doc.getString("deviceModel") != null ? doc.getString("deviceModel") : "Android Device";
        d.packageName = doc.getString("packageName") != null ? doc.getString("packageName") : "";
        d.status = doc.getString("status") != null ? doc.getString("status") : "pending";
        Boolean auth = doc.getBoolean("authorized");
        d.authorized = auth != null && auth;
        Object ts = doc.get("updatedAt");
        d.updatedAt = ts != null ? String.valueOf(ts) : "";
        return d;
    }
}
