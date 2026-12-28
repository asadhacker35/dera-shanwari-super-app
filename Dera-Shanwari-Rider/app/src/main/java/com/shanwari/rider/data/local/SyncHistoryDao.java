package com.shanwari.rider.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.Query;

import java.util.List;

@Dao
public interface SyncHistoryDao {
    @Insert
    void insert(SyncHistoryEntity entry);

    @Query("SELECT * FROM sync_history WHERE riderId = :riderId ORDER BY timestampMs DESC LIMIT 60")
    LiveData<List<SyncHistoryEntity>> observeRecent(String riderId);

    @Query("SELECT * FROM sync_history WHERE riderId = :riderId ORDER BY timestampMs DESC LIMIT 40")
    List<SyncHistoryEntity> listRecentSync(String riderId);

    @Query("DELETE FROM sync_history WHERE id NOT IN (SELECT id FROM sync_history ORDER BY timestampMs DESC LIMIT 100)")
    void trimOldSync();

    @Query("DELETE FROM sync_history WHERE riderId = :riderId")
    void clearForRiderSync(String riderId);
}
