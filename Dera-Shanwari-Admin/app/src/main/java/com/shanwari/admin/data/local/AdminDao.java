package com.shanwari.admin.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

import java.util.List;

@Dao
public interface AdminDao {
    // Session
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertSession(AdminSessionEntity session);

    @Query("SELECT * FROM admin_session WHERE active = 1 ORDER BY verifiedAtMs DESC LIMIT 1")
    AdminSessionEntity getActiveSessionSync();

    @Query("DELETE FROM admin_session")
    void clearSessions();

    // Cached payloads
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertCache(CachedPayloadEntity entity);

    @Query("SELECT * FROM cached_payloads WHERE cacheKey = :key LIMIT 1")
    CachedPayloadEntity getCacheSync(String key);

    // Pending ops
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertPendingOp(PendingAdminOpEntity op);

    @Query("SELECT * FROM pending_admin_ops WHERE status = 'PENDING' OR status = 'FAILED' ORDER BY createdAtMs ASC")
    List<PendingAdminOpEntity> getPendingOpsSync();

    @Query("SELECT * FROM pending_admin_ops ORDER BY createdAtMs DESC LIMIT 100")
    List<PendingAdminOpEntity> getAllOpsSync();

    @Query("SELECT COUNT(*) FROM pending_admin_ops WHERE status = 'PENDING' OR status = 'FAILED'")
    int countPendingOpsSync();

    @Query("SELECT COUNT(*) FROM pending_admin_ops WHERE status = 'CONFLICT'")
    int countConflictOpsSync();

    // Notifications
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    long insertNotificationIgnore(AdminNotificationEntity entity);

    @Query("SELECT COUNT(*) FROM admin_notifications WHERE eventId = :eventId")
    int countNotificationByEventId(String eventId);

    @Query("SELECT * FROM admin_notifications ORDER BY createdAtMs DESC LIMIT 100")
    LiveData<List<AdminNotificationEntity>> observeNotifications();

    @Query("SELECT COUNT(*) FROM admin_notifications WHERE read = 0")
    LiveData<Integer> observeUnreadCount();

    @Query("UPDATE admin_notifications SET read = 1")
    void markAllNotificationsRead();

    // Sync history
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void insertSyncHistory(SyncHistoryEntity entity);

    @Query("SELECT * FROM sync_history ORDER BY timestampMs DESC LIMIT 100")
    List<SyncHistoryEntity> getSyncHistorySync();

    @Query("SELECT * FROM sync_history ORDER BY timestampMs DESC LIMIT 100")
    LiveData<List<SyncHistoryEntity>> observeSyncHistory();
}
