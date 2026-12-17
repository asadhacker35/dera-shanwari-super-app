package com.shanwari.rider.data;

public final class FirebaseContract {
    private FirebaseContract() {}

    public static final String PACKAGE_NAME = "com.shanwari.rider";
    public static final String FIREBASE_PROJECT_ID = "gen-lang-client-0720723059";
    public static final String FIREBASE_PROJECT_NUMBER = "1062585678016";
    public static final String FIRESTORE_DATABASE_ID =
            "ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693";
    public static final String RIDER_ANDROID_APP_ID =
            "1:1062585678016:android:7de6405131e483164a1525";
    public static final String OAUTH_WEB_CLIENT_ID =
            "1062585678016-avs4bdtvu58q64rqnbor32jhaa3f8p3e.apps.googleusercontent.com";
    public static final String FIREBASE_API_KEY =
            "AIzaSyDfR6_HiAOiH-gPRo37zmS_d0ZwBi63-CU";
    public static final String FIREBASE_STORAGE_BUCKET =
            "gen-lang-client-0720723059.firebasestorage.app";

    // Collections shared verbatim with Admin & Customer web apps
    public static final String COL_RIDERS = "riders";
    public static final String COL_RIDER_ASSIGNMENTS = "riderAssignments";
    public static final String COL_ORDERS = "orders";
    public static final String SUBCOL_ORDER_EVENTS = "events";
    public static final String COL_PUBLIC_TRACKING = "publicOrderTracking";
    public static final String COL_RIDER_SOS = "riderSOS";
    public static final String COL_NOTIFICATIONS = "notifications";
    public static final String COL_SETTINGS = "restaurantSettings";
    public static final String DOC_SETTINGS_DEFAULT = "default";

    // Rider Approval Statuses
    public static final String RIDER_PENDING = "pending";
    public static final String RIDER_APPROVED = "approved";
    public static final String RIDER_SUSPENDED = "suspended";

    // Assignment Statuses
    public static final String STATUS_ASSIGNED = "assigned";
    public static final String STATUS_ACCEPTED = "accepted";
    public static final String STATUS_ARRIVED_RESTAURANT = "arrived_restaurant";
    public static final String STATUS_PICKED_UP = "picked_up";
    public static final String STATUS_ARRIVED_CUSTOMER = "arrived_customer";
    public static final String STATUS_DELIVERED = "delivered";
    public static final String STATUS_FAILED = "failed";
    public static final String STATUS_DECLINED = "declined";
    public static final String STATUS_CANCELLED = "cancelled";
}
