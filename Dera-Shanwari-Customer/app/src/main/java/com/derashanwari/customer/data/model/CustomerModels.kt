package com.derashanwari.customer.data.model

import java.util.UUID

enum class ServiceType(val key: String, val label: String) {
    DELIVERY("DELIVERY", "Delivery"),
    TAKEAWAY("TAKEAWAY", "Takeaway"),
    DINE_IN("DINE_IN", "Dine-In")
}

enum class PaymentMethod(val key: String, val label: String, val hint: String) {
    COD("COD", "Cash on Delivery", "Pay cash when your order arrives"),
    EASYPAISA("EASYPAISA", "EasyPaisa", "Transfer & share reference ID"),
    JAZZCASH("JAZZCASH", "JazzCash", "Transfer & share reference ID"),
    BANK_TRANSFER("BANK_TRANSFER", "Bank Transfer", "Online transfer receipt on arrival")
}

enum class OrderStage(val key: String, val label: String, val stepIndex: Int) {
    NEW("NEW", "Order Received", 0),
    PREPARING("PREPARING", "Preparing", 1),
    READY("READY", "Ready", 2),
    DISPATCH("DISPATCH", "On the Way", 3),
    COMPLETE("COMPLETE", "Completed", 4);

    companion object {
        fun fromKey(raw: String?): OrderStage {
            val normalized = raw?.trim()?.uppercase().orEmpty()
            return when (normalized) {
                "NEW", "PENDING", "ACCEPTED", "CONFIRMED" -> NEW
                "PREPARING", "COOKING", "IN_KITCHEN" -> PREPARING
                "READY", "READY_FOR_PICKUP", "PACKED" -> READY
                "DISPATCH", "DISPATCHED", "OUT_FOR_DELIVERY", "ON_THE_WAY" -> DISPATCH
                "COMPLETE", "COMPLETED", "DELIVERED", "SERVED" -> COMPLETE
                else -> NEW
            }
        }
    }
}

data class MenuCategory(
    val id: String,
    val name: String,
    val sortOrder: Int = 0
)

data class MenuVariant(
    val id: String,
    val label: String,
    val pricePkr: Int
)

data class MenuItem(
    val id: String,
    val categoryId: String,
    val name: String,
    val description: String = "",
    val basePricePkr: Int,
    val isAvailable: Boolean = true,
    val isPopular: Boolean = false,
    val imageUrl: String = "",
    val variants: List<MenuVariant> = emptyList()
) {
    val displayPricePkr: Int
        get() = variants.minOfOrNull { it.pricePkr } ?: basePricePkr
}

data class DailyOffer(
    val id: String,
    val title: String,
    val description: String = "",
    val originalPricePkr: Int,
    val discountedPricePkr: Int,
    val menuItemId: String = "",
    val badgeText: String = "",
    val isPublished: Boolean = true
) {
    val discountPercent: Int
        get() = if (originalPricePkr > 0 && discountedPricePkr < originalPricePkr) {
            (((originalPricePkr - discountedPricePkr) * 100.0) / originalPricePkr).toInt()
        } else 0
}

data class CartLine(
    val lineKey: String,
    val itemId: String,
    val name: String,
    val variantLabel: String = "",
    val unitPricePkr: Int,
    val quantity: Int = 1,
    val isOffer: Boolean = false
) {
    val lineTotalPkr: Int
        get() = unitPricePkr * quantity
}

data class SavedAddress(
    val id: String = UUID.randomUUID().toString(),
    val label: String,
    val fullAddress: String,
    val landmark: String = "",
    val phone: String = ""
)

data class CustomerOrder(
    val localId: String = UUID.randomUUID().toString(),
    val idempotencyKey: String = UUID.randomUUID().toString(),
    val orderNumber: String = "",
    val serviceType: ServiceType = ServiceType.DELIVERY,
    val paymentMethod: PaymentMethod = PaymentMethod.COD,
    val customerName: String = "",
    val customerPhone: String = "",
    val address: String = "",
    val notes: String = "",
    val items: List<CartLine> = emptyList(),
    val subtotalPkr: Int = 0,
    val deliveryFeePkr: Int = 0,
    val totalPkr: Int = 0,
    val stage: OrderStage = OrderStage.NEW,
    val syncStatus: String = "PENDING_SYNC", // SYNCED, PENDING_SYNC, OFFLINE_DRAFT
    val createdAtMs: Long = System.currentTimeMillis()
)

data class PublicSettings(
    val restaurantName: String = "Dera Shanwari",
    val whatsappPhone: String = "",
    val deliveryFeePkr: Int = 150,
    val minOrderPkr: Int = 300,
    val isOpen: Boolean = true,
    val addressLine: String = ""
)
