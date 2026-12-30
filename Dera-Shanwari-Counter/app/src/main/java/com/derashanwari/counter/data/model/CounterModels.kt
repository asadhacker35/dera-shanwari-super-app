package com.derashanwari.counter.data.model

enum class OrderType(val label: String, val wireValue: String) {
    DINE_IN("Dine-In", "dine_in"),
    TAKEAWAY("Takeaway", "takeaway"),
    DELIVERY("Delivery", "delivery");

    companion object {
        fun fromWire(value: String?): OrderType = when (value?.lowercase()) {
            "takeaway", "take_away", "pickup" -> TAKEAWAY
            "delivery" -> DELIVERY
            else -> DINE_IN
        }
    }
}

enum class OrderStatus(val label: String, val wireValue: String) {
    NEW("NEW", "NEW"),
    ACCEPTED("ACCEPTED", "ACCEPTED"),
    SENT_TO_KITCHEN("SENT TO KITCHEN", "SENT_TO_KITCHEN"),
    PREPARING("PREPARING", "PREPARING"),
    READY("READY", "READY"),
    DISPATCH("DISPATCH", "DISPATCH"),
    COMPLETED("COMPLETED", "COMPLETED"),
    CANCELLED("CANCELLED", "CANCELLED");

    fun nextStage(): OrderStatus? = when (this) {
        NEW -> ACCEPTED
        ACCEPTED -> SENT_TO_KITCHEN
        SENT_TO_KITCHEN -> PREPARING
        PREPARING -> READY
        READY -> DISPATCH
        DISPATCH -> COMPLETED
        COMPLETED, CANCELLED -> null
    }

    companion object {
        fun fromWire(value: String?): OrderStatus = when (value?.uppercase()?.replace(" ", "_")) {
            "NEW", "PENDING" -> NEW
            "ACCEPTED", "CONFIRMED" -> ACCEPTED
            "SENT_TO_KITCHEN", "KITCHEN" -> SENT_TO_KITCHEN
            "PREPARING", "COOKING" -> PREPARING
            "READY" -> READY
            "DISPATCH", "DISPATCHED", "OUT_FOR_DELIVERY" -> DISPATCH
            "COMPLETED", "DELIVERED", "PAID" -> COMPLETED
            "CANCELLED", "CANCELED" -> CANCELLED
            else -> NEW
        }
    }
}

data class MenuVariant(
    val id: String,
    val name: String,
    val pricePkr: Int
)

data class MenuItem(
    val id: String,
    val name: String,
    val categoryName: String,
    val description: String = "",
    val basePricePkr: Int = 0,
    val available: Boolean = true,
    val variants: List<MenuVariant> = emptyList(),
    val imageUrl: String = ""
)

data class DailyOffer(
    val id: String,
    val title: String,
    val description: String = "",
    val originalPricePkr: Int = 0,
    val discountedPricePkr: Int = 0,
    val active: Boolean = true,
    val validUntil: String = ""
)

data class CartItem(
    val key: String,
    val menuItemId: String,
    val name: String,
    val variantName: String = "",
    val unitPricePkr: Int,
    val quantity: Int = 1,
    val note: String = ""
) {
    val lineTotalPkr: Int get() = unitPricePkr * quantity
}

data class CounterOrder(
    val id: String,
    val orderNumber: String,
    val orderType: OrderType = OrderType.TAKEAWAY,
    val status: OrderStatus = OrderStatus.NEW,
    val items: List<CartItem> = emptyList(),
    val subtotalPkr: Int = 0,
    val deliveryFeePkr: Int = 0,
    val discountPkr: Int = 0,
    val totalPkr: Int = 0,
    val paid: Boolean = false,
    val paymentMethod: String = "cash",
    val tableNumber: Int? = null,
    val customerName: String = "",
    val customerPhone: String = "",
    val deliveryAddress: String = "",
    val assignedRider: String = "",
    val notes: String = "",
    val createdAtIso: String = "",
    val updatedAtIso: String = "",
    val source: String = "counter"
)

data class RestaurantTable(
    val id: String,
    val number: Int,
    val name: String,
    val capacity: Int = 4,
    val status: String = "free", // free, occupied, reserved
    val currentOrderId: String = "",
    val currentTotalPkr: Int = 0,
    val occupiedSince: String = "",
    val updatedAt: String = ""
)

data class PublicSettings(
    val restaurantName: String = "Dera Shanwari",
    val branchName: String = "Main Counter",
    val phone: String = "",
    val address: String = "",
    val defaultDeliveryFeePkr: Int = 150,
    val currency: String = "PKR",
    val taxPercent: Double = 0.0
)

data class OutboxRecord(
    val id: Long = 0,
    val entityType: String,
    val entityId: String,
    val action: String,
    val payloadJson: String,
    val status: String = "pending", // pending, synced, failed
    val attempts: Int = 0,
    val lastError: String = "",
    val createdAtIso: String = ""
)

data class PrintJobRecord(
    val id: String,
    val orderId: String,
    val orderNumber: String,
    val jobType: String, // KOT or RECEIPT
    val paperWidthMm: Int,
    val transport: String, // rawbt or tcp
    val contentHash: String,
    val rawPayloadBase64: String,
    val status: String, // sent_to_rawbt, sent_tcp, skipped_duplicate, failed
    val statusDetail: String = "",
    val createdAtIso: String = ""
)

data class ChatMessage(
    val id: String,
    val role: String, // user, assistant
    val content: String,
    val timestampIso: String,
    val isOfflineFallback: Boolean = false
)

data class PrinterPreferences(
    val paperWidthMm: Int = 80, // 58 or 80
    val transport: String = "rawbt", // rawbt or tcp
    val tcpHost: String = "",
    val tcpPort: Int = 9100,
    val autoPrintKot: Boolean = true,
    val autoPrintReceipt: Boolean = false
)

data class StaffSession(
    val uid: String,
    val email: String,
    val displayName: String,
    val role: String,
    val isAuthorized: Boolean
)
