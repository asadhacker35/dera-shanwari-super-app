package com.shanwari.rider.data.local;

import androidx.lifecycle.LiveData;
import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;

import java.util.List;

@Dao
public interface DeliveryAssignmentDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsertAll(List<DeliveryAssignmentEntity> list);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    void upsert(DeliveryAssignmentEntity entity);

    @Query("SELECT * FROM delivery_assignments WHERE riderId = :riderId ORDER BY assignedAt DESC, updatedAt DESC")
    LiveData<List<DeliveryAssignmentEntity>> observeForRider(String riderId);

    @Query("SELECT * FROM delivery_assignments WHERE riderId = :riderId ORDER BY assignedAt DESC, updatedAt DESC")
    List<DeliveryAssignmentEntity> listForRiderSync(String riderId);

    @Query("SELECT * FROM delivery_assignments WHERE id = :id LIMIT 1")
    LiveData<DeliveryAssignmentEntity> observeById(String id);

    @Query("SELECT * FROM delivery_assignments WHERE id = :id LIMIT 1")
    DeliveryAssignmentEntity getByIdSync(String id);

    @Query("SELECT * FROM delivery_assignments WHERE orderId = :orderId LIMIT 1")
    DeliveryAssignmentEntity getByOrderIdSync(String orderId);

    @Query("UPDATE delivery_assignments SET pendingLocalStatus = :pendingStatus, hasPendingSync = :hasPending, updatedAt = :nowIso WHERE id = :id")
    void markPendingLocalStatusSync(String id, String pendingStatus, boolean hasPending, String nowIso);

    @Query("UPDATE delivery_assignments SET status = :confirmedStatus, pendingLocalStatus = '', hasPendingSync = 0, updatedAt = :nowIso, lastSyncedMs = :syncMs WHERE id = :id")
    void markServerConfirmedSync(String id, String confirmedStatus, String nowIso, long syncMs);

    @Query("DELETE FROM delivery_assignments WHERE riderId = :riderId")
    void clearForRiderSync(String riderId);

    @Query("DELETE FROM delivery_assignments")
    void clearAllSync();
}
