package com.derashanwari.rider.firebase;

import com.derashanwari.rider.BuildConfig;

public final class Constants {
    private Constants() {}
    public static final String FIRESTORE_DATABASE_ID = BuildConfig.FIRESTORE_DATABASE_ID;
    public static final String APP_ROLE = BuildConfig.APP_ROLE;

    public static final String COL_ORDERS = "orders";
    public static final String COL_RIDERS = "riders";
    public static final String COL_RIDER_ASSIGNMENTS = "riderAssignments";
    public static final String COL_RIDER_SOS = "riderSOS";
    public static final String COL_DEVICE_SYNC_STATE = "deviceSyncState";
}
