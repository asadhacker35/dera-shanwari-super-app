package com.shanwari.rider.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

/**
 * Local cached Rider profile enabling instant offline startup without re-requesting login.
 * Never stores passwords, ID tokens, or financial summaries.
 */
@Entity(tableName = "rider_profile")
public class RiderProfileEntity {
    @PrimaryKey
    @NonNull
    public String riderId = "";

    public String uid = "";
    public String email = "";
    public String name = "";
    public String phone = "";
    public String vehicleType = "Bike";
    public String plateNumber = "";
    /** pending | approved | suspended */
    public String status = "pending";
    public boolean isOnline = false;
    /** google | phone */
    public String authMethod = "google";
    public boolean isOwner = false;
    public boolean isGmailPreAuthorized = false;
    public int totalDeliveries = 0;
    public double lastLat = Double.NaN;
    public double lastLng = Double.NaN;
    public double lastAccuracyMeters = -1;
    public String lastLocationAt = "";
    public String lastSeenAt = "";
    public long lastServerVerifiedMs = 0L;
    public String updatedAt = "";
}
