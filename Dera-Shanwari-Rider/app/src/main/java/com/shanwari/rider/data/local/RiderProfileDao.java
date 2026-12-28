package com.shanwari.rider.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

@Dao
public interface RiderProfileDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsert(RiderProfileEntity profile);

    @Query("SELECT * FROM rider_profile WHERE riderId = :riderId LIMIT 1")
    RiderProfileEntity getByIdSync(String riderId);

    @Query("SELECT * FROM rider_profile ORDER BY updatedAt DESC LIMIT 1")
    RiderProfileEntity getLatestSync();

    @Query("SELECT * FROM rider_profile ORDER BY updatedAt DESC LIMIT 1")
    LiveData<RiderProfileEntity> observeLatest();

    @Query("UPDATE rider_profile SET isOnline = :isOnline, lastSeenAt = :nowIso, updatedAt = :nowIso WHERE riderId = :riderId")
    void updateOnlineSync(String riderId, boolean isOnline, String nowIso);

    @Query("UPDATE rider_profile SET lastLat = :lat, lastLng = :lng, lastAccuracyMeters = :accuracy, lastLocationAt = :nowIso, updatedAt = :nowIso WHERE riderId = :riderId")
    void updateLocationSync(String riderId, double lat, double lng, double accuracy, String nowIso);

    @Query("UPDATE rider_profile SET status = :status, updatedAt = :nowIso WHERE riderId = :riderId")
    void updateStatusSync(String riderId, String status, String nowIso);

    @Query("DELETE FROM rider_profile")
    void clearAllSync();
}
