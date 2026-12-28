package com.shanwari.rider.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

import java.util.List;

@Dao
public interface RiderNotificationDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsert(RiderNotificationEntity notif);

    @Query("SELECT * FROM rider_notifications WHERE riderId = :riderId ORDER BY createdAtMs DESC LIMIT 80")
    LiveData<List<RiderNotificationEntity>> observeForRider(String riderId);

    @Query("SELECT COUNT(*) FROM rider_notifications WHERE riderId = :riderId AND read = 0")
    LiveData<Integer> observeUnreadCount(String riderId);

    @Query("UPDATE rider_notifications SET read = 1 WHERE riderId = :riderId")
    void markAllReadSync(String riderId);

    @Query("UPDATE rider_notifications SET read = 1 WHERE id = :id")
    void markReadSync(String id);

    @Query("DELETE FROM rider_notifications WHERE riderId = :riderId")
    void clearForRiderSync(String riderId);
}
