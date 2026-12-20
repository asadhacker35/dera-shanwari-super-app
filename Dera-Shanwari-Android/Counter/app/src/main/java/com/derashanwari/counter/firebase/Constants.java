package com.derashanwari.counter.firebase;

import com.derashanwari.counter.BuildConfig;

public final class Constants {
    private Constants() {}

    public static final String FIRESTORE_DATABASE_ID = BuildConfig.FIRESTORE_DATABASE_ID;
    public static final String APP_ROLE = BuildConfig.APP_ROLE;

    public static final String COL_ORDERS = "orders";
    public static final String COL_MENU_ITEMS = "menuItems";
    public static final String COL_TABLES = "tables";
    public static final String COL_RIDERS = "riders";
    public static final String COL_RIDER_ASSIGNMENTS = "riderAssignments";
    public static final String COL_PRINT_JOBS = "printJobs";
    public static final String COL_DEVICE_SYNC_STATE = "deviceSyncState";
}
