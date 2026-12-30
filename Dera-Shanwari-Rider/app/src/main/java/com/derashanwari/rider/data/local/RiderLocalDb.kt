package com.derashanwari.rider.data.local

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Pure Kotlin SQLiteOpenHelper providing offline-first storage for assigned
 * deliveries and queued operational sync events. No KSP/KAPT annotation processing.
 */
class RiderLocalDb(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE $TABLE_ASSIGNMENTS (
                order_id TEXT PRIMARY KEY,
                order_number TEXT NOT NULL,
                rider_id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                customer_phone TEXT NOT NULL,
                delivery_address TEXT NOT NULL,
                delivery_lat REAL,
                delivery_lng REAL,
                item_summary TEXT NOT NULL,
                item_count INTEGER NOT NULL DEFAULT 1,
                instructions TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL,
                assigned_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                accepted_at_ms INTEGER,
                picked_up_at_ms INTEGER,
                delivered_at_ms INTEGER,
                is_pending_sync INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE $TABLE_SYNC_QUEUE (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT NOT NULL,
                order_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                retry_count INTEGER NOT NULL DEFAULT 0,
                last_error TEXT
            )
            """.trimIndent()
        )

        db.execSQL(
            "CREATE INDEX idx_assignments_rider_status ON $TABLE_ASSIGNMENTS(rider_id, status)"
        )
        db.execSQL(
            "CREATE INDEX idx_sync_queue_created ON $TABLE_SYNC_QUEUE(created_at_ms ASC)"
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS $TABLE_ASSIGNMENTS")
        db.execSQL("DROP TABLE IF EXISTS $TABLE_SYNC_QUEUE")
        onCreate(db)
    }

    fun upsertAssignments(items: List<DeliveryAssignmentEntity>) {
        if (items.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            items.forEach { item ->
                val cv = item.toContentValues()
                db.insertWithOnConflict(
                    TABLE_ASSIGNMENTS,
                    null,
                    cv,
                    SQLiteDatabase.CONFLICT_REPLACE
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun upsertAssignment(item: DeliveryAssignmentEntity) {
        writableDatabase.insertWithOnConflict(
            TABLE_ASSIGNMENTS,
            null,
            item.toContentValues(),
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun getAssignmentsForRider(riderId: String): List<DeliveryAssignmentEntity> {
        val results = mutableListOf<DeliveryAssignmentEntity>()
        val cursor = readableDatabase.query(
            TABLE_ASSIGNMENTS,
            null,
            "rider_id = ?",
            arrayOf(riderId),
            null,
            null,
            "updated_at_ms DESC"
        )
        cursor.use {
            while (it.moveToNext()) {
                results.add(it.toDeliveryAssignment())
            }
        }
        return results
    }

    fun getAssignmentById(orderId: String): DeliveryAssignmentEntity? {
        val cursor = readableDatabase.query(
            TABLE_ASSIGNMENTS,
            null,
            "order_id = ?",
            arrayOf(orderId),
            null,
            null,
            null
        )
        return cursor.use {
            if (it.moveToFirst()) it.toDeliveryAssignment() else null
        }
    }

    fun updateAssignmentStatus(
        orderId: String,
        newStatus: String,
        updatedAtMs: Long,
        acceptedAtMs: Long? = null,
        pickedUpAtMs: Long? = null,
        deliveredAtMs: Long? = null,
        pendingSync: Boolean
    ) {
        val cv = ContentValues().apply {
            put("status", newStatus)
            put("updated_at_ms", updatedAtMs)
            put("is_pending_sync", if (pendingSync) 1 else 0)
            acceptedAtMs?.let { put("accepted_at_ms", it) }
            pickedUpAtMs?.let { put("picked_up_at_ms", it) }
            deliveredAtMs?.let { put("delivered_at_ms", it) }
        }
        writableDatabase.update(
            TABLE_ASSIGNMENTS,
            cv,
            "order_id = ?",
            arrayOf(orderId)
        )
    }

    fun markAssignmentSynced(orderId: String) {
        val cv = ContentValues().apply { put("is_pending_sync", 0) }
        writableDatabase.update(TABLE_ASSIGNMENTS, cv, "order_id = ?", arrayOf(orderId))
    }

    fun deleteAssignmentsNotIn(riderId: String, keepOrderIds: Set<String>) {
        if (keepOrderIds.isEmpty()) {
            writableDatabase.delete(
                TABLE_ASSIGNMENTS,
                "rider_id = ? AND is_pending_sync = 0",
                arrayOf(riderId)
            )
            return
        }
        val placeholders = keepOrderIds.joinToString(",") { "?" }
        val args = arrayOf(riderId) + keepOrderIds.toTypedArray()
        writableDatabase.delete(
            TABLE_ASSIGNMENTS,
            "rider_id = ? AND is_pending_sync = 0 AND order_id NOT IN ($placeholders)",
            args
        )
    }

    fun enqueueEvent(eventType: String, orderId: String, payloadJson: String): Long {
        val cv = ContentValues().apply {
            put("event_type", eventType)
            put("order_id", orderId)
            put("payload_json", payloadJson)
            put("created_at_ms", System.currentTimeMillis())
            put("retry_count", 0)
        }
        return writableDatabase.insert(TABLE_SYNC_QUEUE, null, cv)
    }

    fun getPendingEvents(): List<SyncEventEntity> {
        val results = mutableListOf<SyncEventEntity>()
        val cursor = readableDatabase.query(
            TABLE_SYNC_QUEUE,
            null,
            null,
            null,
            null,
            null,
            "created_at_ms ASC"
        )
        cursor.use {
            while (it.moveToNext()) {
                results.add(it.toSyncEvent())
            }
        }
        return results
    }

    fun deleteSyncEvent(id: Long) {
        writableDatabase.delete(TABLE_SYNC_QUEUE, "id = ?", arrayOf(id.toString()))
    }

    fun recordSyncFailure(id: Long, errorMessage: String) {
        writableDatabase.execSQL(
            "UPDATE $TABLE_SYNC_QUEUE SET retry_count = retry_count + 1, last_error = ? WHERE id = ?",
            arrayOf(errorMessage.take(240), id)
        )
    }

    fun clearAll() {
        val db = writableDatabase
        db.delete(TABLE_ASSIGNMENTS, null, null)
        db.delete(TABLE_SYNC_QUEUE, null, null)
    }

    private fun DeliveryAssignmentEntity.toContentValues(): ContentValues {
        return ContentValues().apply {
            put("order_id", orderId)
            put("order_number", orderNumber)
            put("rider_id", riderId)
            put("customer_name", customerName)
            put("customer_phone", customerPhone)
            put("delivery_address", deliveryAddress)
            if (deliveryLat != null) put("delivery_lat", deliveryLat) else putNull("delivery_lat")
            if (deliveryLng != null) put("delivery_lng", deliveryLng) else putNull("delivery_lng")
            put("item_summary", itemSummary)
            put("item_count", itemCount)
            put("instructions", instructions)
            put("status", status)
            put("assigned_at_ms", assignedAtMs)
            put("updated_at_ms", updatedAtMs)
            if (acceptedAtMs != null) put("accepted_at_ms", acceptedAtMs) else putNull("accepted_at_ms")
            if (pickedUpAtMs != null) put("picked_up_at_ms", pickedUpAtMs) else putNull("picked_up_at_ms")
            if (deliveredAtMs != null) put("delivered_at_ms", deliveredAtMs) else putNull("delivered_at_ms")
            put("is_pending_sync", if (isPendingSync) 1 else 0)
        }
    }

    private fun Cursor.toDeliveryAssignment(): DeliveryAssignmentEntity {
        return DeliveryAssignmentEntity(
            orderId = getString(getColumnIndexOrThrow("order_id")),
            orderNumber = getString(getColumnIndexOrThrow("order_number")),
            riderId = getString(getColumnIndexOrThrow("rider_id")),
            customerName = getString(getColumnIndexOrThrow("customer_name")),
            customerPhone = getString(getColumnIndexOrThrow("customer_phone")),
            deliveryAddress = getString(getColumnIndexOrThrow("delivery_address")),
            deliveryLat = getNullableDouble("delivery_lat"),
            deliveryLng = getNullableDouble("delivery_lng"),
            itemSummary = getString(getColumnIndexOrThrow("item_summary")),
            itemCount = getInt(getColumnIndexOrThrow("item_count")),
            instructions = getString(getColumnIndexOrThrow("instructions")),
            status = getString(getColumnIndexOrThrow("status")),
            assignedAtMs = getLong(getColumnIndexOrThrow("assigned_at_ms")),
            updatedAtMs = getLong(getColumnIndexOrThrow("updated_at_ms")),
            acceptedAtMs = getNullableLong("accepted_at_ms"),
            pickedUpAtMs = getNullableLong("picked_up_at_ms"),
            deliveredAtMs = getNullableLong("delivered_at_ms"),
            isPendingSync = getInt(getColumnIndexOrThrow("is_pending_sync")) == 1
        )
    }

    private fun Cursor.toSyncEvent(): SyncEventEntity {
        return SyncEventEntity(
            id = getLong(getColumnIndexOrThrow("id")),
            eventType = getString(getColumnIndexOrThrow("event_type")),
            orderId = getString(getColumnIndexOrThrow("order_id")),
            payloadJson = getString(getColumnIndexOrThrow("payload_json")),
            createdAtMs = getLong(getColumnIndexOrThrow("created_at_ms")),
            retryCount = getInt(getColumnIndexOrThrow("retry_count")),
            lastError = getNullableString("last_error")
        )
    }

    private fun Cursor.getNullableDouble(col: String): Double? {
        val idx = getColumnIndexOrThrow(col)
        return if (isNull(idx)) null else getDouble(idx)
    }

    private fun Cursor.getNullableLong(col: String): Long? {
        val idx = getColumnIndexOrThrow(col)
        return if (isNull(idx)) null else getLong(idx)
    }

    private fun Cursor.getNullableString(col: String): String? {
        val idx = getColumnIndexOrThrow(col)
        return if (isNull(idx)) null else getString(idx)
    }

    companion object {
        private const val DB_NAME = "dera_shanwari_rider.db"
        private const val DB_VERSION = 1
        private const val TABLE_ASSIGNMENTS = "delivery_assignments"
        private const val TABLE_SYNC_QUEUE = "sync_queue"

        const val EVENT_ORDER_STATUS = "ORDER_STATUS"
        const val EVENT_RIDER_DUTY = "RIDER_DUTY"
        const val EVENT_LOCATION_UPDATE = "LOCATION_UPDATE"
        const val EVENT_SOS_ALERT = "SOS_ALERT"

        @Volatile
        private var instance: RiderLocalDb? = null

        fun getInstance(context: Context): RiderLocalDb {
            return instance ?: synchronized(this) {
                instance ?: RiderLocalDb(context.applicationContext).also { instance = it }
            }
        }
    }
}
