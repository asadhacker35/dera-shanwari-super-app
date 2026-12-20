package com.derashanwari.admin.firebase;

import com.derashanwari.admin.BuildConfig;

public final class Constants {
    private Constants() {}

    public static final String FIREBASE_PROJECT_ID = BuildConfig.FIREBASE_PROJECT_ID;
    public static final String FIRESTORE_DATABASE_ID = BuildConfig.FIRESTORE_DATABASE_ID;
    public static final String MASTER_SUPER_ADMIN_EMAIL = BuildConfig.MASTER_SUPER_ADMIN_EMAIL;

    // Exact production Firestore collection paths
    public static final String COL_ORDERS = "orders";
    public static final String COL_TABLES = "tables";
    public static final String COL_RIDERS = "riders";
    public static final String COL_RIDER_ASSIGNMENTS = "riderAssignments";
    public static final String COL_RIDER_SOS = "riderSOS";
    public static final String COL_AUTHORIZED_EMAILS = "authorizedEmails";
    public static final String COL_DEVICE_SYNC_STATE = "deviceSyncState";
    public static final String COL_AUDIT_LOGS = "auditLogs";
}
