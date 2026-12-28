package com.derashanwari.counter.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

import java.util.List;

@Dao
public interface CounterDao {

    // --- Counter Staff Session ---
    @Query("SELECT * FROM counter_session WHERE id = 'current_session' LIMIT 1")
    CounterSessionEntity getSessionSync();

    @Query("SELECT * FROM counter_session WHERE id = 'current_session' LIMIT 1")
    LiveData<CounterSessionEntity> observeSession();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertSession(CounterSessionEntity session);

    @Query("DELETE FROM counter_session")
    void clearSession();

    // --- Menu Categories & Items ---
    @Query("SELECT * FROM menu_categories WHERE active = 1 ORDER BY sortOrder ASC, name ASC")
    LiveData<List<MenuCategoryEntity>> observeCategories();

    @Query("SELECT * FROM menu_categories ORDER BY sortOrder ASC, name ASC")
    List<MenuCategoryEntity> getCategoriesSync();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertCategories(List<MenuCategoryEntity> categories);

    @Query("DELETE FROM menu_categories")
    void clearCategories();

    @Query("SELECT * FROM menu_items ORDER BY sortOrder ASC, name ASC")
    LiveData<List<MenuItemEntity>> observeAllMenuItems();

    @Query("SELECT * FROM menu_items ORDER BY sortOrder ASC, name ASC")
    List<MenuItemEntity> getAllMenuItemsSync();

    @Query("SELECT * FROM menu_items WHERE id = :itemId LIMIT 1")
    MenuItemEntity getMenuItemByIdSync(String itemId);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertMenuItems(List<MenuItemEntity> items);

    @Query("UPDATE menu_items SET localImagePath = :path WHERE id = :itemId")
    void updateMenuItemLocalImagePath(String itemId, String path);

    @Query("SELECT COUNT(*) FROM menu_items")
    int getMenuItemCountSync();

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

    // --- Counter Orders ---
    @Query("SELECT * FROM counter_orders ORDER BY createdAtMs DESC LIMIT 250")
    LiveData<List<CounterOrderEntity>> observeOrders();

    @Query("SELECT * FROM counter_orders ORDER BY createdAtMs DESC LIMIT 250")
    List<CounterOrderEntity> getOrdersSync();

    @Query("SELECT * FROM counter_orders WHERE id = :orderId OR serverOrderId = :orderId LIMIT 1")
    CounterOrderEntity getOrderByIdSync(String orderId);

    @Query("SELECT * FROM counter_orders WHERE id = :orderId OR serverOrderId = :orderId LIMIT 1")
    LiveData<CounterOrderEntity> observeOrderById(String orderId);

    @Query("SELECT * FROM counter_orders WHERE tableId = :tableId AND status NOT IN ('completed', 'delivered', 'cancelled') ORDER BY updatedAtMs DESC LIMIT 1")
    CounterOrderEntity getActiveOrderForTableSync(String tableId);

    @Query("SELECT * FROM counter_orders WHERE whatsappFingerprint = :fingerprint LIMIT 1")
    CounterOrderEntity getOrderByWhatsappFingerprintSync(String fingerprint);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertOrder(CounterOrderEntity order);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertOrders(List<CounterOrderEntity> orders);

    // --- Riders Cache ---
    @Query("SELECT * FROM riders_cache WHERE active = 1 ORDER BY online DESC, name ASC")
    LiveData<List<RiderSummaryEntity>> observeActiveRiders();

    @Query("SELECT * FROM riders_cache WHERE active = 1 ORDER BY online DESC, name ASC")
    List<RiderSummaryEntity> getActiveRidersSync();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertRiders(List<RiderSummaryEntity> riders);

    // --- Pending Offline Operations Queue ---
    @Query("SELECT * FROM pending_operations WHERE syncState != 'SYNCED' ORDER BY createdAtMs ASC")
    LiveData<List<PendingOperationEntity>> observePendingOperations();

    @Query("SELECT * FROM pending_operations WHERE syncState IN ('SAVED_LOCAL', 'WAITING_SYNC', 'FAILED') ORDER BY createdAtMs ASC")
    List<PendingOperationEntity> getSyncableOperationsSync();

    @Query("SELECT * FROM pending_operations WHERE syncState != 'SYNCED' ORDER BY createdAtMs ASC")
    List<PendingOperationEntity> getAllUnsyncedOperationsSync();

    @Query("SELECT COUNT(*) FROM pending_operations WHERE syncState != 'SYNCED'")
    LiveData<Integer> observePendingOpsCount();

    @Query("SELECT COUNT(*) FROM pending_operations WHERE syncState != 'SYNCED'")
    int getPendingOpsCountSync();

    @Query("SELECT COUNT(*) FROM pending_operations WHERE syncState = 'CONFLICT'")
    LiveData<Integer> observeConflictCount();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertPendingOperation(PendingOperationEntity op);

    @Query("UPDATE pending_operations SET syncState = :state, lastError = :error, retryCount = :retryCount, nextRetryAtMs = :nextRetryAtMs, updatedAtMs = :updatedAtMs WHERE operationId = :opId")
    void updatePendingOperationStatus(String opId, String state, String error, int retryCount, long nextRetryAtMs, long updatedAtMs);

    @Query("DELETE FROM pending_operations WHERE syncState = 'SYNCED' AND updatedAtMs < :cutoffMs")
    void pruneOldSyncedOperations(long cutoffMs);

    // --- Print Jobs Queue ---
    @Query("SELECT * FROM print_jobs ORDER BY createdAtMs DESC LIMIT 120")
    LiveData<List<PrintJobEntity>> observePrintJobs();

    @Query("SELECT * FROM print_jobs WHERE status IN ('PENDING', 'FAILED', 'NEEDS_MANUAL_RETRY') ORDER BY createdAtMs ASC")
    List<PrintJobEntity> getPendingPrintJobsSync();

    @Query("SELECT COUNT(*) FROM print_jobs WHERE status IN ('PENDING', 'FAILED', 'NEEDS_MANUAL_RETRY')")
    LiveData<Integer> observePendingPrintCount();

    @Query("SELECT * FROM print_jobs WHERE printJobId = :jobId LIMIT 1")
    PrintJobEntity getPrintJobByIdSync(String jobId);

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
    @Query("SELECT * FROM counter_notifications ORDER BY createdAtMs DESC LIMIT 50")
    LiveData<List<CounterNotificationEntity>> observeNotifications();

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertNotification(CounterNotificationEntity notification);

    @Query("UPDATE counter_notifications SET read = 1")
    void markAllNotificationsRead();

    // --- Operational Settings ---
    @Query("SELECT * FROM operational_settings WHERE `key` = :key LIMIT 1")
    OperationalSettingEntity getSettingSync(String key);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertSetting(OperationalSettingEntity setting);
}
