package com.derashanwari.admin.repositories

import android.content.Context
import com.derashanwari.admin.data.local.AdminLocalDb
import com.derashanwari.admin.data.models.AuditLogEntry
import com.derashanwari.admin.data.models.ExpenseEntry
import com.derashanwari.admin.data.models.StaffMember
import com.derashanwari.admin.data.models.StockAlertItem
import com.derashanwari.admin.services.ApiClient
import com.derashanwari.admin.services.FirebaseProvider
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.util.UUID

class AdminRepository(
    private val context: Context,
    private val localDb: AdminLocalDb
) {
    private val _staff = MutableStateFlow<List<StaffMember>>(emptyList())
    val staff: StateFlow<List<StaffMember>> = _staff.asStateFlow()

    private val _auditLogs = MutableStateFlow<List<AuditLogEntry>>(emptyList())
    val auditLogs: StateFlow<List<AuditLogEntry>> = _auditLogs.asStateFlow()

    private val _isRestaurantOpen = MutableStateFlow(true)
    val isRestaurantOpen: StateFlow<Boolean> = _isRestaurantOpen.asStateFlow()

    private val _expenses = MutableStateFlow(
        listOf(
            ExpenseEntry("e1", "Fresh Mutton Supply", "Kitchen", 42000.0, "Today"),
            ExpenseEntry("e2", "Basmati Rice & Spices", "Pantry", 15500.0, "Today"),
            ExpenseEntry("e3", "Gas Cylinder Refill", "Utilities", 6800.0, "Yesterday"),
            ExpenseEntry("e4", "Packaging & Carry Bags", "Operations", 4200.0, "Yesterday")
        )
    )
    val expenses: StateFlow<List<ExpenseEntry>> = _expenses.asStateFlow()

    private val _stockAlerts = MutableStateFlow(
        listOf(
            StockAlertItem("s1", "Lamb Ribs (Chops)", 3.5, "kg", 8.0),
            StockAlertItem("s2", "Shanwari Green Chilies", 1.2, "kg", 3.0),
            StockAlertItem("s3", "Takeaway Foil Boxes", 45.0, "pcs", 100.0),
            StockAlertItem("s4", "Cooking Oil (Canola)", 6.0, "L", 15.0)
        )
    )
    val stockAlerts: StateFlow<List<StockAlertItem>> = _stockAlerts.asStateFlow()

    init {
        _auditLogs.value = localDb.getAuditLogs()
    }

    suspend fun fetchStaff(): Result<List<StaffMember>> = runCatching {
        val snapshot = FirebaseProvider.firestore(context)
            .collection("staffAccess")
            .get()
            .await()

        val list = snapshot.documents.map { doc ->
            val data = doc.data ?: emptyMap()
            val rolesList = (data["roles"] as? List<*>)?.mapNotNull { it?.toString()?.lowercase() } ?: emptyList()
            StaffMember(
                email = (data["email"] as? String) ?: doc.id,
                name = (data["name"] as? String) ?: "",
                roles = rolesList.toSet(),
                canManageOffers = (data["canManageOffers"] as? Boolean) ?: false,
                canReleaseTables = (data["canReleaseTables"] as? Boolean) ?: false,
                status = (data["status"] as? String) ?: "active",
                updatedAt = (data["updatedAt"] as? Number)?.toLong() ?: System.currentTimeMillis(),
                updatedBy = (data["updatedBy"] as? String) ?: ""
            )
        }.sortedBy { it.email }

        _staff.value = list
        localDb.cacheStaff(list)
        list
    }

    suspend fun upsertStaff(member: StaffMember, actorEmail: String, reason: String): Result<Unit> = runCatching {
        val normalizedEmail = member.email.trim().lowercase()
        val now = System.currentTimeMillis()
        val payload = hashMapOf(
            "email" to normalizedEmail,
            "name" to member.name.trim(),
            "roles" to member.roles.map { it.lowercase() },
            "canManageOffers" to member.canManageOffers,
            "canReleaseTables" to member.canReleaseTables,
            "status" to member.status.lowercase(),
            "updatedAt" to now,
            "updatedBy" to actorEmail
        )
        FirebaseProvider.firestore(context)
            .collection("staffAccess")
            .document(normalizedEmail)
            .set(payload)
            .await()

        recordAuditLog(
            action = "RBAC_UPDATE",
            actorEmail = actorEmail,
            target = normalizedEmail,
            reason = reason.ifBlank { "Roles: ${member.roles.joinToString(",")} | status=${member.status}" }
        )

        val saved = member.copy(email = normalizedEmail, updatedAt = now, updatedBy = actorEmail)
        val exists = _staff.value.any { it.email.equals(normalizedEmail, ignoreCase = true) }
        val next = if (exists) {
            _staff.value.map { if (it.email.equals(normalizedEmail, ignoreCase = true)) saved else it }
        } else {
            (_staff.value + saved).sortedBy { it.email }
        }
        _staff.value = next
        localDb.cacheStaff(next)
    }

    suspend fun updateStaffStatus(
        email: String,
        status: String,
        actorEmail: String,
        reason: String
    ): Result<Unit> = runCatching {
        val normalizedEmail = email.trim().lowercase()
        val now = System.currentTimeMillis()
        FirebaseProvider.firestore(context)
            .collection("staffAccess")
            .document(normalizedEmail)
            .update(mapOf("status" to status.lowercase(), "updatedAt" to now, "updatedBy" to actorEmail))
            .await()

        recordAuditLog(
            action = "STAFF_${status.uppercase()}",
            actorEmail = actorEmail,
            target = normalizedEmail,
            reason = reason.ifBlank { "Status changed to $status" }
        )

        val next = _staff.value.map {
            if (it.email.equals(normalizedEmail, ignoreCase = true)) {
                it.copy(status = status.lowercase(), updatedAt = now, updatedBy = actorEmail)
            } else it
        }
        _staff.value = next
        localDb.cacheStaff(next)
    }

    suspend fun recordAuditLog(action: String, actorEmail: String, target: String, reason: String) {
        val entry = AuditLogEntry(
            id = UUID.randomUUID().toString(),
            action = action,
            actorEmail = actorEmail,
            target = target,
            reason = reason,
            timestamp = System.currentTimeMillis()
        )
        localDb.insertAuditLog(entry)
        _auditLogs.value = listOf(entry) + _auditLogs.value
        runCatching {
            FirebaseProvider.firestore(context)
                .collection("adminAuditLogs")
                .document(entry.id)
                .set(
                    mapOf(
                        "action" to entry.action,
                        "actorEmail" to entry.actorEmail,
                        "target" to entry.target,
                        "reason" to entry.reason,
                        "timestamp" to entry.timestamp
                    )
                )
                .await()
        }
    }

    suspend fun toggleRestaurantStatus(isOpen: Boolean, actorEmail: String): Result<Unit> = runCatching {
        _isRestaurantOpen.value = isOpen
        FirebaseProvider.firestore(context)
            .collection("settings")
            .document("restaurant")
            .set(
                mapOf(
                    "isOpen" to isOpen,
                    "updatedAt" to System.currentTimeMillis(),
                    "updatedBy" to actorEmail
                )
            )
            .await()
        recordAuditLog(
            action = if (isOpen) "RESTAURANT_OPEN" else "RESTAURANT_CLOSE",
            actorEmail = actorEmail,
            target = "settings/restaurant",
            reason = "Owner toggled operational status"
        )
    }

    fun addExpense(title: String, category: String, amountPkr: Double) {
        val entry = ExpenseEntry(
            id = UUID.randomUUID().toString(),
            title = title,
            category = category,
            amountPkr = amountPkr,
            dateLabel = "Today"
        )
        _expenses.value = listOf(entry) + _expenses.value
    }

    suspend fun askAiManager(prompt: String, idToken: String?): Result<String> = runCatching {
        val payload = JSONObject().apply {
            put("portal", "admin")
            put("message", prompt)
        }
        val response = ApiClient.post("/api/ai/portal-chat", payload, bearerToken = idToken)
        if (response.isHtml) {
            throw IllegalStateException("Server returned a web page instead of AI response JSON")
        }
        if (response.code !in 200..299) {
            throw IllegalStateException("AI Manager returned HTTP ${response.code}")
        }
        val json = JSONObject(response.body)
        json.optString("reply")
            .ifBlank { json.optString("response") }
            .ifBlank { json.optString("message", "No response received from AI Manager.") }
    }
}
