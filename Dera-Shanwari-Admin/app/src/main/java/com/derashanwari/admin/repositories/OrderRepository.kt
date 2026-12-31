package com.derashanwari.admin.repositories

import android.content.Context
import com.derashanwari.admin.data.local.AdminLocalDb
import com.derashanwari.admin.data.models.AdminOrder
import com.derashanwari.admin.data.models.OrderItem
import com.derashanwari.admin.services.ApiClient
import com.derashanwari.admin.services.FirebaseProvider
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject

sealed class OrdersFetchResult {
    data class Success(val orders: List<AdminOrder>) : OrdersFetchResult()
    data class Error(val message: String) : OrdersFetchResult()
}

class OrderRepository(
    private val context: Context,
    private val localDb: AdminLocalDb
) {
    private val _orders = MutableStateFlow<List<AdminOrder>>(emptyList())
    val orders: StateFlow<List<AdminOrder>> = _orders.asStateFlow()

    private val _lastError = MutableStateFlow<String?>(null)
    val lastError: StateFlow<String?> = _lastError.asStateFlow()

    init {
        _orders.value = localDb.getCachedOrders()
    }

    suspend fun fetchOrders(idToken: String? = null): OrdersFetchResult {
        return try {
            val response = ApiClient.get("/api/sql/orders?limit=200", bearerToken = idToken)
            val trimmed = response.body.trimStart()

            if (response.isHtml || ApiClient.isHtmlBody(response.contentType, response.body)) {
                val msg = "Server returned a web page instead of orders JSON"
                _lastError.value = msg
                return OrdersFetchResult.Error(msg)
            }

            if (response.code !in 200..299) {
                val msg = "Failed to load orders (HTTP ${response.code})"
                _lastError.value = msg
                return OrdersFetchResult.Error(msg)
            }

            val parsed = parseOrdersPayload(trimmed)
            _orders.value = parsed
            _lastError.value = null
            localDb.cacheOrders(parsed)
            OrdersFetchResult.Success(parsed)
        } catch (e: Exception) {
            val msg = e.message ?: "Unable to fetch orders"
            _lastError.value = msg
            OrdersFetchResult.Error(msg)
        }
    }

    private fun parseTimestampMillis(obj: JSONObject, key: String, fallback: Long): Long {
        val raw = obj.opt(key) ?: return fallback
        if (raw is Number) return raw.toLong()
        val str = raw.toString().trim()
        if (str.isBlank()) return fallback
        str.toLongOrNull()?.let { return it }
        return runCatching {
            val fmt = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US)
            fmt.timeZone = java.util.TimeZone.getTimeZone("UTC")
            fmt.parse(str.take(19))?.time ?: fallback
        }.getOrDefault(fallback)
    }

    fun parseOrdersPayload(raw: String): List<AdminOrder> {
        val trimmed = raw.trimStart()
        val array: JSONArray = when {
            trimmed.startsWith("[") -> JSONArray(trimmed)
            trimmed.startsWith("{") -> {
                val root = JSONObject(trimmed)
                root.optJSONArray("data")
                    ?: root.optJSONArray("orders")
                    ?: JSONArray()
            }
            else -> JSONArray()
        }

        val now = System.currentTimeMillis()
        val list = mutableListOf<AdminOrder>()
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            val itemsArr = obj.optJSONArray("items") ?: JSONArray()
            val items = mutableListOf<OrderItem>()
            for (j in 0 until itemsArr.length()) {
                val itemObj = itemsArr.optJSONObject(j) ?: continue
                items.add(
                    OrderItem(
                        name = itemObj.optString("name", "Menu Item"),
                        quantity = itemObj.optInt("quantity", itemObj.optInt("qty", 1)),
                        unitPricePkr = itemObj.optDouble("unitPricePkr", itemObj.optDouble("price", 0.0)),
                        variant = itemObj.optString("variantLabel").ifBlank { itemObj.optString("variant", "") }
                    )
                )
            }
            list.add(
                AdminOrder(
                    id = obj.optString("id", obj.optString("_id", "ord-$i")),
                    orderNumber = obj.optString("orderNumber", obj.optString("id", "#$i")),
                    channel = obj.optString("channel").ifBlank { obj.optString("orderSource") }.ifBlank { obj.optString("orderType", "dine_in") },
                    status = obj.optString("status", "pending").lowercase(),
                    paymentStatus = obj.optString("paymentStatus", "unpaid").lowercase(),
                    paymentMethod = obj.optString("paymentMethod", "cash").lowercase(),
                    tableNumber = obj.optString("tableLabel").ifBlank { obj.optString("tableNumber", obj.optString("table", "")) },
                    customerName = obj.optString("customerName", "Walk-in Guest"),
                    customerPhone = obj.optString("customerPhone", ""),
                    totalPkr = obj.optDouble("totalPkr", obj.optDouble("total", 0.0)),
                    items = items,
                    assignedStaff = obj.optString("riderName").ifBlank { obj.optString("assignedStaff", "") },
                    notes = obj.optString("notes", ""),
                    overrideReason = obj.optString("overrideReason", ""),
                    createdAt = parseTimestampMillis(obj, "createdAt", now),
                    updatedAt = parseTimestampMillis(obj, "updatedAt", now)
                )
            )
        }
        return list
    }

    suspend fun emergencyOverride(
        orderId: String,
        newStatus: String,
        reason: String,
        actorEmail: String,
        idToken: String? = null
    ): Result<Unit> = runCatching {
        val now = System.currentTimeMillis()
        val nowIso = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply {
            timeZone = java.util.TimeZone.getTimeZone("UTC")
        }.format(java.util.Date(now))

        if (!idToken.isNullOrBlank()) {
            val payload = JSONObject()
                .put("status", newStatus.lowercase())
                .put("overrideReason", reason)
                .put("overrideBy", actorEmail)
                .put("updatedAt", nowIso)
            ApiClient.patch("/api/sql/orders/$orderId", payload, bearerToken = idToken)
        }

        runCatching {
            val db = FirebaseProvider.firestore(context)
            db.collection("orders").document(orderId).update(
                mapOf(
                    "status" to newStatus.lowercase(),
                    "overrideReason" to reason,
                    "overrideBy" to actorEmail,
                    "updatedAt" to now
                )
            ).await()
        }

        val updated = _orders.value.map {
            if (it.id == orderId) it.copy(status = newStatus.lowercase(), overrideReason = reason, updatedAt = now)
            else it
        }
        _orders.value = updated
        localDb.cacheOrders(updated)
    }
}
