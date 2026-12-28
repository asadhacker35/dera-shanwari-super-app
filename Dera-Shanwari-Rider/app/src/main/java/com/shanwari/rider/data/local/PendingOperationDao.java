package com.shanwari.rider.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

import java.util.List;

@Dao
public interface PendingOperationDao {
    /**
     * IGNORE on unique idempotencyKey prevents duplicate operations from entering the queue.
     */
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    long insertIfUnique(PendingOperationEntity op);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsert(PendingOperationEntity op);

    @Query("SELECT * FROM pending_operations WHERE syncState IN ('PENDING', 'FAILED', 'SYNCING') ORDER BY createdAtMs ASC")
    List<PendingOperationEntity> listActionableSync();

    @Query("SELECT * FROM pending_operations WHERE riderId = :riderId AND syncState IN ('PENDING', 'FAILED', 'SYNCING', 'CONFLICT') ORDER BY createdAtMs DESC")
    LiveData<List<PendingOperationEntity>> observePendingAndIssues(String riderId);

    @Query("SELECT COUNT(*) FROM pending_operations WHERE riderId = :riderId AND syncState IN ('PENDING', 'FAILED', 'SYNCING')")
    LiveData<Integer> observePendingCount(String riderId);

    @Query("SELECT COUNT(*) FROM pending_operations WHERE riderId = :riderId AND syncState IN ('PENDING', 'FAILED', 'SYNCING')")
    int countPendingSync(String riderId);

    @Query("SELECT * FROM pending_operations WHERE assignmentId = :assignmentId AND syncState IN ('PENDING', 'FAILED', 'SYNCING') LIMIT 1")
    PendingOperationEntity findActiveForAssignmentSync(String assignmentId);

    @Query("UPDATE pending_operations SET syncState = :state, updatedAtMs = :nowMs WHERE operationId = :opId")
    void updateStateSync(String opId, String state, long nowMs);

    @Query("UPDATE pending_operations SET syncState = :state, retryCount = :retries, lastError = :err, nextRetryAtMs = :nextRetryAtMs, updatedAtMs = :nowMs WHERE operationId = :opId")
    void markRetrySync(String opId, String state, int retries, String err, long nextRetryAtMs, long nowMs);

    @Query("DELETE FROM pending_operations WHERE operationId = :opId")
    void deleteByIdSync(String opId);

    @Query("DELETE FROM pending_operations WHERE syncState = 'SYNCED' AND updatedAtMs < :olderThanMs")
    void pruneSyncedOlderThan(long olderThanMs);

    @Query("DELETE FROM pending_operations WHERE riderId = :riderId")
    void clearForRiderSync(String riderId);
}
