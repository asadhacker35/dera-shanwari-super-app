package com.derashanwari.waiter.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

import java.util.List;

@Dao
public interface WaiterDao {

    // --- Waiter Session ---
    @Query("SELECT * FROM waiter_session WHERE id = 'current_waiter_session' LIMIT 1")
    WaiterSessionEntity getSessionSync();

    @Query("SELECT * FROM waiter_session WHERE id = 'current_waiter_session' LIMIT 1")
    LiveData<WaiterSessionEntity> observeSession();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertSession(WaiterSessionEntity session);

    @Query("DELETE FROM waiter_session")
    void clearSession();

    // --- Menu Categories & Items ---
    @Query("SELECT * FROM menu_categories WHERE active = 1 ORDER BY sortOrder ASC, name ASC")
    LiveData<List<MenuCategoryEntity>> observeCategories();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertCategories(List<MenuCategoryEntity> categories);

    @Query("SELECT * FROM menu_items ORDER BY sortOrder ASC, name ASC")
    LiveData<List<MenuItemEntity>> observeAllMenuItems();

    @Query("SELECT * FROM menu_items WHERE id = :itemId LIMIT 1")
    MenuItemEntity getMenuItemByIdSync(String itemId);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertMenuItems(List<MenuItemEntity> items);

    @Query("UPDATE menu_items SET localImagePath = :path WHERE id = :itemId")
    void updateMenuItemLocalImagePath(String itemId, String path);

    // --- Dining Tables ---
    @Query("SELECT * FROM dining_tables ORDER BY tableNumber ASC, label ASC")
    LiveData<List<DiningTableEntity>> observeTables();

    @Query("SELECT * FROM dining_tables ORDER BY tableNumber ASC, label ASC")
    List<DiningTableEntity> getTablesSync();

    @Query("SELECT * FROM dining_tables WHERE id = :tableId LIMIT 1")
    DiningTableEntity getTableByIdSync(String tableId);

    @Query("SELECT * FROM dining_tables WHERE id = :tableId LIMIT 1")
    LiveData<DiningTableEntity> observeTableById(String tableId);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertTable(DiningTableEntity table);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertTables(List<DiningTableEntity> tables);

    // --- Active Dine-In Orders ---
    @Query("SELECT * FROM dine_in_orders ORDER BY updatedAtMs DESC LIMIT 150")
    LiveData<List<DineInOrderEntity>> observeDineInOrders();

    @Query("SELECT * FROM dine_in_orders WHERE id = :orderId OR serverOrderId = :orderId LIMIT 1")
    DineInOrderEntity getOrderByIdSync(String orderId);

    @Query("SELECT * FROM dine_in_orders WHERE tableId = :tableId AND status NOT IN ('completed', 'cancelled') ORDER BY updatedAtMs DESC LIMIT 1")
    DineInOrderEntity getActiveOrderForTableSync(String tableId);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertOrder(DineInOrderEntity order);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertOrders(List<DineInOrderEntity> orders);

    // --- Pending Offline Operations ---
    @Query("SELECT * FROM pending_waiter_ops WHERE syncState != 'SYNCED' ORDER BY createdAtMs ASC")
    LiveData<List<PendingWaiterOpEntity>> observePendingOperations();

    @Query("SELECT * FROM pending_waiter_ops WHERE syncState IN ('SAVED_LOCAL', 'WAITING_SYNC', 'FAILED') ORDER BY createdAtMs ASC")
    List<PendingWaiterOpEntity> getSyncableOperationsSync();

    @Query("SELECT COUNT(*) FROM pending_waiter_ops WHERE syncState != 'SYNCED'")
    LiveData<Integer> observePendingOpsCount();

    @Query("SELECT COUNT(*) FROM pending_waiter_ops WHERE syncState != 'SYNCED'")
    int getPendingOpsCountSync();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertPendingOperation(PendingWaiterOpEntity op);

    @Query("UPDATE pending_waiter_ops SET syncState = :state, lastError = :error, retryCount = :retryCount, nextRetryAtMs = :nextRetryAtMs, updatedAtMs = :updatedAtMs WHERE operationId = :opId")
    void updatePendingOperationStatus(String opId, String state, String error, int retryCount, long nextRetryAtMs, long updatedAtMs);

    @Query("DELETE FROM pending_waiter_ops WHERE syncState = 'SYNCED' AND updatedAtMs < :cutoffMs")
    void pruneOldSyncedOperations(long cutoffMs);

    // --- Print Jobs Queue ---
    @Query("SELECT * FROM print_jobs ORDER BY createdAtMs DESC LIMIT 120")
    LiveData<List<PrintJobEntity>> observePrintJobs();

    @Query("SELECT COUNT(*) FROM print_jobs WHERE status IN ('PENDING', 'FAILED', 'NEEDS_MANUAL_RETRY')")
    LiveData<Integer> observePendingPrintCount();

    @Query("SELECT * FROM print_jobs WHERE duplicateKey = :duplicateKey LIMIT 1")
    PrintJobEntity getPrintJobByDuplicateKeySync(String duplicateKey);

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    long insertPrintJobIgnoreDuplicate(PrintJobEntity job);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertPrintJob(PrintJobEntity job);

    @Query("UPDATE print_jobs SET status = :status, channel = :channel, retryCount = :retryCount, lastError = :lastError, updatedAtMs = :updatedAtMs WHERE printJobId = :jobId")
    void updatePrintJobStatus(String jobId, String status, String channel, int retryCount, String lastError, long updatedAtMs);

    // --- Sync History ---
    @Query("SELECT * FROM sync_history ORDER BY timestampMs DESC LIMIT 100")
    LiveData<List<SyncHistoryEntity>> observeSyncHistory();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void insertSyncHistory(SyncHistoryEntity entry);

    @Query("DELETE FROM sync_history WHERE id NOT IN (SELECT id FROM sync_history ORDER BY timestampMs DESC LIMIT 100)")
    void trimSyncHistory();

    // --- Notifications ---
    @Query("SELECT * FROM waiter_notifications ORDER BY createdAtMs DESC LIMIT 50")
    LiveData<List<WaiterNotificationEntity>> observeNotifications();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertNotification(WaiterNotificationEntity notification);

    // --- Settings ---
    @Query("SELECT * FROM operational_settings WHERE `key` = :key LIMIT 1")
    OperationalSettingEntity getSettingSync(String key);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertSetting(OperationalSettingEntity setting);
}
