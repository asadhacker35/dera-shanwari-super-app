package com.derashanwari.rider.data.local

/**
 * Purely operational local cache entity for a rider's assigned delivery.
 * Only dispatch, routing, contact, and fulfillment status fields are stored here.
 */
data class DeliveryAssignmentEntity(
    val orderId: String,
    val orderNumber: String,
    val riderId: String,
    val customerName: String,
    val customerPhone: String,
    val deliveryAddress: String,
    val deliveryLat: Double?,
    val deliveryLng: Double?,
    val itemSummary: String,
    val itemCount: Int,
    val instructions: String,
    val status: String,
    val assignedAtMs: Long,
    val updatedAtMs: Long,
    val acceptedAtMs: Long? = null,
    val pickedUpAtMs: Long? = null,
    val deliveredAtMs: Long? = null,
    val isPendingSync: Boolean = false
)

/**
 * Queued offline operational mutation persisted in SQLite until synced.
 */
data class SyncEventEntity(
    val id: Long = 0L,
    val eventType: String,
    val orderId: String,
    val payloadJson: String,
    val createdAtMs: Long,
    val retryCount: Int = 0,
    val lastError: String? = null
)
