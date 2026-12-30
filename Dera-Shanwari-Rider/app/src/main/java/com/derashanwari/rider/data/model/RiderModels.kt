package com.derashanwari.rider.data.model

import com.derashanwari.rider.data.local.DeliveryAssignmentEntity
import com.derashanwari.rider.data.local.SyncEventEntity

enum class ThemeMode(val label: String) {
    DARK("Dark Obsidian"),
    LIGHT("Light Slate")
}

enum class AccentPreset(val label: String, val hex: Long) {
    EMBER("Ember", 0xFFEA580C),
    EMERALD("Emerald", 0xFF059669),
    ROYAL("Royal", 0xFF2563EB),
    GOLD("Gold", 0xFFB48324)
}

enum class DeliveryStatus(val wireValue: String, val label: String) {
    ASSIGNED("assigned", "Assigned"),
    ACCEPTED("accepted", "Accepted"),
    PICKED_UP("picked_up", "Picked Up"),
    ON_THE_WAY("on_the_way", "On the Way"),
    DELIVERED("delivered", "Delivered");

    companion object {
        fun fromWire(raw: String?): DeliveryStatus {
            return when (raw?.trim()?.lowercase()) {
                "accepted", "rider_accepted" -> ACCEPTED
                "picked_up", "pickedup" -> PICKED_UP
                "on_the_way", "out_for_delivery", "en_route", "dispatched" -> ON_THE_WAY
                "delivered", "completed" -> DELIVERED
                else -> ASSIGNED
            }
        }
    }

    fun nextActionLabel(): String? = when (this) {
        ASSIGNED -> "Accept Order"
        ACCEPTED -> "Mark Picked Up"
        PICKED_UP -> "Start Delivery"
        ON_THE_WAY -> "Mark Delivered"
        DELIVERED -> null
    }

    fun nextStatus(): DeliveryStatus? = when (this) {
        ASSIGNED -> ACCEPTED
        ACCEPTED -> PICKED_UP
        PICKED_UP -> ON_THE_WAY
        ON_THE_WAY -> DELIVERED
        DELIVERED -> null
    }

    val isCompleted: Boolean get() = this == DELIVERED
}

data class RiderProfile(
    val uid: String,
    val email: String,
    val displayName: String,
    val phone: String = "",
    val vehicleLabel: String = "Bike",
    val isApproved: Boolean = false,
    val isOnline: Boolean = false,
    val isGpsSharing: Boolean = false,
    val lastLat: Double? = null,
    val lastLng: Double? = null,
    val lastLocationAtMs: Long? = null
)

sealed class RiderAuthState {
    data object Loading : RiderAuthState()
    data object SignedOut : RiderAuthState()
    data class PendingApproval(val email: String, val uid: String, val reason: String) : RiderAuthState()
    data class Approved(val profile: RiderProfile) : RiderAuthState()
    data class Error(val message: String) : RiderAuthState()
}

data class SosAlertState(
    val isActive: Boolean = false,
    val isSending: Boolean = false,
    val lastSentAtMs: Long? = null,
    val statusMessage: String? = null
)

data class RiderUiState(
    val authState: RiderAuthState = RiderAuthState.Loading,
    val assignments: List<DeliveryAssignmentEntity> = emptyList(),
    val pendingEvents: List<SyncEventEntity> = emptyList(),
    val isSyncing: Boolean = false,
    val isOfflineBannerVisible: Boolean = false,
    val lastSyncedAtMs: Long? = null,
    val sosState: SosAlertState = SosAlertState(),
    val statusMessage: String? = null,
    val errorMessage: String? = null,
    val themeMode: ThemeMode = ThemeMode.DARK,
    val accentPreset: AccentPreset = AccentPreset.EMBER
) {
    val activeDeliveries: List<DeliveryAssignmentEntity>
        get() = assignments
            .filter { !DeliveryStatus.fromWire(it.status).isCompleted }
            .sortedByDescending { it.updatedAtMs }

    val completedDeliveries: List<DeliveryAssignmentEntity>
        get() = assignments
            .filter { DeliveryStatus.fromWire(it.status).isCompleted }
            .sortedByDescending { it.deliveredAtMs ?: it.updatedAtMs }

    val riderProfile: RiderProfile?
        get() = (authState as? RiderAuthState.Approved)?.profile
}
