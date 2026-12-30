package com.derashanwari.admin.data.models

data class OrderItem(
    val name: String,
    val quantity: Int,
    val unitPricePkr: Double,
    val variant: String = ""
)

data class AdminOrder(
    val id: String,
    val orderNumber: String,
    val channel: String, // dine_in, takeaway, delivery, qr
    val status: String, // pending, confirmed, preparing, ready, out_for_delivery, completed, cancelled
    val paymentStatus: String, // unpaid, pending, paid, refunded
    val paymentMethod: String, // cash, card, online, jazzcash, easypaisa
    val tableNumber: String = "",
    val customerName: String = "Walk-in Guest",
    val customerPhone: String = "",
    val totalPkr: Double = 0.0,
    val items: List<OrderItem> = emptyList(),
    val assignedStaff: String = "",
    val notes: String = "",
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
    val overrideReason: String = ""
)

data class MenuVariant(
    val label: String,
    val pricePkr: Double
)

data class MenuItem(
    val id: String,
    val name: String,
    val category: String,
    val description: String = "",
    val pricePkr: Double = 0.0,
    val available: Boolean = true,
    val variants: List<MenuVariant> = emptyList()
)

data class DailyOffer(
    val id: String,
    val title: String,
    val description: String = "",
    val originalPricePkr: Double = 0.0,
    val discountedPricePkr: Double = 0.0,
    val discountPercent: Int = 0,
    val published: Boolean = false,
    val category: String = "Chef Special",
    val updatedAt: Long = System.currentTimeMillis()
)

data class StaffMember(
    val email: String,
    val name: String = "",
    val roles: Set<String> = emptySet(), // counter, waiter, rider, manager
    val canManageOffers: Boolean = false,
    val canReleaseTables: Boolean = false,
    val status: String = "active", // active, suspended, revoked
    val updatedAt: Long = System.currentTimeMillis(),
    val updatedBy: String = ""
)

data class AuditLogEntry(
    val id: String,
    val action: String,
    val actorEmail: String,
    val target: String,
    val reason: String,
    val timestamp: Long = System.currentTimeMillis()
)

data class ExpenseEntry(
    val id: String,
    val title: String,
    val category: String,
    val amountPkr: Double,
    val dateLabel: String
)

data class StockAlertItem(
    val id: String,
    val name: String,
    val currentQty: Double,
    val unit: String,
    val reorderThreshold: Double
)

data class DashboardKpis(
    val totalOrdersToday: Int = 0,
    val pendingOrders: Int = 0,
    val preparingOrders: Int = 0,
    val completedOrders: Int = 0,
    val cancelledOrders: Int = 0,
    val dailyRevenuePkr: Double = 0.0,
    val pendingPaymentsPkr: Double = 0.0,
    val cashCollectionPkr: Double = 0.0,
    val occupiedTables: Int = 0,
    val totalTables: Int = 24,
    val activeStaffCount: Int = 0,
    val isRestaurantOpen: Boolean = true
)

data class AiChatMessage(
    val id: String,
    val role: String, // user, assistant
    val text: String,
    val timestamp: Long = System.currentTimeMillis()
)

data class SyncStatus(
    val lastSyncMs: Long = 0L,
    val state: String = "Idle",
    val pendingQueueCount: Int = 0,
    val lastError: String? = null
)
