package com.derashanwari.waiter.data.model

data class MenuCategory(
    val id: String,
    val name: String,
    val sortOrder: Int = 0
)

data class MenuVariant(
    val name: String,
    val priceDeltaPkr: Double = 0.0
)

data class MenuItem(
    val id: String,
    val name: String,
    val categoryId: String,
    val categoryName: String,
    val pricePkr: Double,
    val description: String = "",
    val available: Boolean = true,
    val isKitchenItem: Boolean = true,
    val variants: List<MenuVariant> = emptyList()
)

data class RestaurantTable(
    val id: String,
    val number: Int,
    val label: String,
    val floor: String = "Main Hall",
    val capacity: Int = 4,
    val status: String = "available",
    val activeOrderId: String? = null,
    val assignedWaiterId: String? = null,
    val assignedWaiterName: String? = null,
    val updatedAtMillis: Long = 0L
) {
    val isOccupied: Boolean
        get() = status.equals("occupied", ignoreCase = true) || !activeOrderId.isNullOrBlank()
}

data class OrderItem(
    val menuItemId: String,
    val name: String,
    val quantity: Int,
    val unitPricePkr: Double,
    val variantName: String? = null,
    val notes: String = ""
) {
    val lineTotalPkr: Double
        get() = unitPricePkr * quantity
}

data class DiningOrder(
    val id: String,
    val orderNumber: String,
    val tableId: String,
    val tableNumber: Int,
    val waiterId: String,
    val waiterName: String,
    val status: String = "pending",
    val items: List<OrderItem> = emptyList(),
    val subtotalPkr: Double = 0.0,
    val totalPkr: Double = 0.0,
    val notes: String = "",
    val createdAtMillis: Long = System.currentTimeMillis(),
    val updatedAtMillis: Long = System.currentTimeMillis(),
    val kotRound: Int = 1,
    val isSynced: Boolean = true
)

data class CartEntry(
    val menuItem: MenuItem,
    val variant: MenuVariant? = null,
    val quantity: Int = 1,
    val notes: String = ""
) {
    val unitPricePkr: Double
        get() = (menuItem.pricePkr + (variant?.priceDeltaPkr ?: 0.0)).coerceAtLeast(0.0)

    val lineTotalPkr: Double
        get() = unitPricePkr * quantity

    val key: String
        get() = "${menuItem.id}::${variant?.name ?: "base"}::${notes.trim()}"
}

data class WaiterUser(
    val uid: String,
    val email: String,
    val displayName: String,
    val role: String = "waiter",
    val isApproved: Boolean = false
)

data class ChatMessage(
    val id: String,
    val role: String,
    val text: String,
    val timestampMillis: Long = System.currentTimeMillis()
)

data class PendingSyncAction(
    val id: Long,
    val actionType: String,
    val payloadJson: String,
    val createdAtMillis: Long,
    val retryCount: Int = 0
)

enum class PaperWidth(val charsPerLine: Int, val label: String, val storageKey: String) {
    MM_58(32, "58mm (32 chars)", "58mm"),
    MM_80(48, "80mm (48 chars)", "80mm");

    companion object {
        fun fromKey(key: String?): PaperWidth =
            entries.firstOrNull { it.storageKey.equals(key, ignoreCase = true) } ?: MM_58
    }
}
