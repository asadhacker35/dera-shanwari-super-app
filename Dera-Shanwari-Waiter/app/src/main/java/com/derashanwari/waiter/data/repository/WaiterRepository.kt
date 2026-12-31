package com.derashanwari.waiter.data.repository

import android.content.Context
import com.derashanwari.waiter.BuildConfig
import com.derashanwari.waiter.data.local.WaiterLocalDb
import com.derashanwari.waiter.data.model.CartEntry
import com.derashanwari.waiter.data.model.ChatMessage
import com.derashanwari.waiter.data.model.DiningOrder
import com.derashanwari.waiter.data.model.MenuCategory
import com.derashanwari.waiter.data.model.MenuItem
import com.derashanwari.waiter.data.model.MenuVariant
import com.derashanwari.waiter.data.model.OrderItem
import com.derashanwari.waiter.data.model.RestaurantTable
import com.derashanwari.waiter.data.model.WaiterUser
import com.derashanwari.waiter.sync.WaiterSyncWorker
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.TimeUnit

class WaiterRepository(private val context: Context) {

    private val localDb = WaiterLocalDb(context)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val firebaseApp: FirebaseApp by lazy {
        FirebaseApp.getApps(context).firstOrNull() ?: FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .build()
        )
    }

    private val auth: FirebaseAuth by lazy { FirebaseAuth.getInstance(firebaseApp) }
    private val firestore: FirebaseFirestore by lazy {
        FirebaseFirestore.getInstance(firebaseApp, BuildConfig.FIRESTORE_DATABASE_ID)
    }

    private var tablesListener: ListenerRegistration? = null
    private var ordersListener: ListenerRegistration? = null

    private val _currentUser = MutableStateFlow<WaiterUser?>(null)
    val currentUser: StateFlow<WaiterUser?> = _currentUser.asStateFlow()

    private val _menuCategories = MutableStateFlow(localDb.getCategories())
    val menuCategories: StateFlow<List<MenuCategory>> = _menuCategories.asStateFlow()

    private val _menuItems = MutableStateFlow(localDb.getMenuItems())
    val menuItems: StateFlow<List<MenuItem>> = _menuItems.asStateFlow()

    private val _tables = MutableStateFlow(localDb.getTables())
    val tables: StateFlow<List<RestaurantTable>> = _tables.asStateFlow()

    private val _orders = MutableStateFlow(localDb.getOrders())
    val orders: StateFlow<List<DiningOrder>> = _orders.asStateFlow()

    private val _pendingSyncCount = MutableStateFlow(localDb.getPendingSyncCount())
    val pendingSyncCount: StateFlow<Int> = _pendingSyncCount.asStateFlow()

    private val _lastSyncMillis = MutableStateFlow(0L)
    val lastSyncMillis: StateFlow<Long> = _lastSyncMillis.asStateFlow()

    private val _isSyncing = MutableStateFlow(false)
    val isSyncing: StateFlow<Boolean> = _isSyncing.asStateFlow()

    private val _statusMessage = MutableStateFlow<String?>(null)
    val statusMessage: StateFlow<String?> = _statusMessage.asStateFlow()

    private val _chatMessages = MutableStateFlow(
        listOf(
            ChatMessage(
                id = "welcome",
                role = "assistant",
                text = "Assalam-o-Alaikum! I'm your Dera Shanwari waiter assistant. Ask me about menu items, spice levels, table etiquette, or KOT tips."
            )
        )
    )
    val chatMessages: StateFlow<List<ChatMessage>> = _chatMessages.asStateFlow()

    fun clearStatusMessage() {
        _statusMessage.value = null
    }

    suspend fun restoreSession(): WaiterUser? = withContext(Dispatchers.IO) {
        val fbUser = auth.currentUser ?: return@withContext null
        val email = fbUser.email?.trim()?.lowercase(Locale.US).orEmpty()
        val approved = verifyWaiterApproval(fbUser.uid, email)
        val user = WaiterUser(
            uid = fbUser.uid,
            email = email,
            displayName = fbUser.displayName?.takeIf { it.isNotBlank() } ?: email.substringBefore("@"),
            role = if (email == BuildConfig.PRIMARY_OWNER_EMAIL.lowercase(Locale.US)) "owner" else "waiter",
            isApproved = approved
        )
        _currentUser.value = user
        if (approved) {
            startRealtimeListeners()
        }
        user
    }

    suspend fun signInWithGoogleIdToken(idToken: String): Result<WaiterUser> = withContext(Dispatchers.IO) {
        runCatching {
            val credential = GoogleAuthProvider.getCredential(idToken, null)
            val result = auth.signInWithCredential(credential).await()
            val fbUser = result.user ?: error("Google sign-in returned no user.")
            val email = fbUser.email?.trim()?.lowercase(Locale.US).orEmpty()
            if (email.isBlank()) error("Google account email is required.")

            val isApproved = verifyWaiterApproval(fbUser.uid, email)
            val role = if (email == BuildConfig.PRIMARY_OWNER_EMAIL.lowercase(Locale.US)) "owner" else "waiter"
            val user = WaiterUser(
                uid = fbUser.uid,
                email = email,
                displayName = fbUser.displayName?.takeIf { it.isNotBlank() } ?: email.substringBefore("@"),
                role = role,
                isApproved = isApproved
            )

            _currentUser.value = user
            if (!isApproved) {
                error("Account pending approval. Ask Admin to add $email to authorizedEmails or approve waiters/${fbUser.uid}.")
            }

            // Ensure waiter profile exists for audit trail
            firestore.collection("waiters").document(fbUser.uid).set(
                mapOf(
                    "uid" to fbUser.uid,
                    "email" to email,
                    "displayName" to user.displayName,
                    "role" to role,
                    "lastSeenAt" to isoNow()
                ),
                SetOptions.merge()
            ).await()

            startRealtimeListeners()
            refreshMenu()
            refreshTables()
            refreshOrders()
            user
        }
    }

    private suspend fun verifyWaiterApproval(uid: String, email: String): Boolean {
        if (email.equals(BuildConfig.PRIMARY_OWNER_EMAIL, ignoreCase = true)) {
            return true
        }
        return runCatching {
            val waiterDoc = firestore.collection("waiters").document(uid).get().await()
            if (waiterDoc.exists()) {
                val active = waiterDoc.getBoolean("active") ?: waiterDoc.getBoolean("approved") ?: true
                val status = waiterDoc.getString("status")?.lowercase(Locale.US)
                if (active && status != "disabled" && status != "rejected" && status != "pending") {
                    return@runCatching true
                }
            }

            val authDoc = firestore.collection("authorizedEmails").document(email).get().await()
            if (authDoc.exists()) {
                val allowed = authDoc.getBoolean("active") ?: authDoc.getBoolean("approved") ?: true
                if (allowed) return@runCatching true
            }

            val authQuery = firestore.collection("authorizedEmails")
                .whereEqualTo("email", email)
                .limit(1)
                .get()
                .await()
            if (!authQuery.isEmpty) {
                val doc = authQuery.documents.first()
                val allowed = doc.getBoolean("active") ?: doc.getBoolean("approved") ?: true
                if (allowed) return@runCatching true
            }

            false
        }.getOrDefault(false)
    }

    fun signOut() {
        tablesListener?.remove()
        ordersListener?.remove()
        tablesListener = null
        ordersListener = null
        auth.signOut()
        _currentUser.value = null
    }

    fun startRealtimeListeners() {
        tablesListener?.remove()
        tablesListener = firestore.collection("tables")
            .addSnapshotListener { snapshot, error ->
                if (error != null || snapshot == null) return@addSnapshotListener
                val parsed = snapshot.documents
                    .mapNotNull { parseTableDoc(it) }
                    .sortedWith(compareBy({ it.floor }, { it.number }))
                if (parsed.isNotEmpty()) {
                    localDb.replaceTables(parsed)
                    _tables.value = parsed
                }
            }

        ordersListener?.remove()
        ordersListener = firestore.collection("orders")
            .addSnapshotListener { snapshot, error ->
                if (error != null || snapshot == null) return@addSnapshotListener
                val parsed = snapshot.documents
                    .mapNotNull { parseOrderDoc(it) }
                    .sortedByDescending { it.updatedAtMillis }
                localDb.replaceSyncedOrders(parsed)
                _orders.value = localDb.getOrders()
            }
    }

    suspend fun refreshMenu(): Result<Pair<List<MenuCategory>, List<MenuItem>>> = withContext(Dispatchers.IO) {
        _isSyncing.value = true
        runCatching {
            // Query menuCategories and menuItems independently (never forbidden legacy collection)
            val catSnapshot = firestore.collection("menuCategories").get().await()
            val itemSnapshot = firestore.collection("menuItems").get().await()

            val parsedCategories = catSnapshot.documents.mapNotNull { doc ->
                val name = doc.getString("name")?.trim()
                    ?: doc.getString("title")?.trim()
                    ?: return@mapNotNull null
                MenuCategory(
                    id = doc.id,
                    name = name,
                    sortOrder = readInt(doc, "sortOrder", readInt(doc, "order", 0))
                )
            }.sortedWith(compareBy({ it.sortOrder }, { it.name }))

            val categoryNameById = parsedCategories.associate { it.id to it.name }

            val parsedItems = itemSnapshot.documents.mapNotNull { doc ->
                val name = doc.getString("name")?.trim()
                    ?: doc.getString("title")?.trim()
                    ?: return@mapNotNull null
                val categoryId = doc.getString("categoryId")?.trim().orEmpty()
                // Read categoryName before legacy category fallback
                val categoryName = doc.getString("categoryName")?.trim()?.takeIf { it.isNotBlank() }
                    ?: doc.getString("category")?.trim()?.takeIf { it.isNotBlank() }
                    ?: categoryNameById[categoryId]
                    ?: "General"

                MenuItem(
                    id = doc.id,
                    name = name,
                    categoryId = categoryId.ifBlank { categoryName.lowercase(Locale.US).replace(" ", "_") },
                    categoryName = categoryName,
                    pricePkr = readDouble(doc, "pricePkr", readDouble(doc, "price", 0.0)),
                    description = doc.getString("description").orEmpty(),
                    available = doc.getBoolean("available") ?: doc.getBoolean("inStock") ?: true,
                    isKitchenItem = doc.getBoolean("isKitchenItem") ?: true,
                    variants = parseVariants(doc.get("variants"))
                )
            }.sortedBy { it.name }

            localDb.replaceCategories(parsedCategories)
            localDb.replaceMenuItems(parsedItems)
            _menuCategories.value = parsedCategories
            _menuItems.value = parsedItems
            _lastSyncMillis.value = System.currentTimeMillis()
            _statusMessage.value = "Menu synced (${parsedItems.size} items)"
            parsedCategories to parsedItems
        }.onFailure { err ->
            _statusMessage.value = "Menu sync failed: ${err.localizedMessage ?: "offline"}"
        }.also {
            _isSyncing.value = false
        }
    }

    suspend fun refreshTables(): Result<List<RestaurantTable>> = withContext(Dispatchers.IO) {
        runCatching {
            val snap = firestore.collection("tables").get().await()
            val parsed = snap.documents
                .mapNotNull { parseTableDoc(it) }
                .sortedWith(compareBy({ it.floor }, { it.number }))
            localDb.replaceTables(parsed)
            _tables.value = parsed
            _lastSyncMillis.value = System.currentTimeMillis()
            parsed
        }
    }

    suspend fun refreshOrders(): Result<List<DiningOrder>> = withContext(Dispatchers.IO) {
        runCatching {
            val snap = firestore.collection("orders").get().await()
            val parsed = snap.documents
                .mapNotNull { parseOrderDoc(it) }
                .sortedByDescending { it.updatedAtMillis }
            localDb.replaceSyncedOrders(parsed)
            val merged = localDb.getOrders()
            _orders.value = merged
            _lastSyncMillis.value = System.currentTimeMillis()
            merged
        }
    }

    /**
     * Submit a new dine-in order or add-on KOT round for a table.
     * Note: Strict waiter permission invariant — waiters can create/append orders and mark served,
     * but CANNOT release an occupied table.
     */
    suspend fun submitOrderOrAddOn(
        table: RestaurantTable,
        cartEntries: List<CartEntry>,
        orderNotes: String,
        existingOrder: DiningOrder? = null
    ): Result<Pair<DiningOrder, List<OrderItem>>> = withContext(Dispatchers.IO) {
        runCatching {
            if (cartEntries.isEmpty()) error("Add at least one item before sending KOT.")
            val user = _currentUser.value ?: error("Not signed in.")

            val newItems = cartEntries.map { entry ->
                OrderItem(
                    menuItemId = entry.menuItem.id,
                    name = entry.menuItem.name,
                    quantity = entry.quantity,
                    unitPricePkr = entry.unitPricePkr,
                    variantName = entry.variant?.name,
                    notes = entry.notes.trim()
                )
            }

            val now = System.currentTimeMillis()
            val orderId = existingOrder?.id ?: "ord_${UUID.randomUUID().toString().take(8)}"
            val orderNumber = existingOrder?.orderNumber ?: "DW-${(now % 100000).toString().padStart(5, '0')}"
            val combinedItems = if (existingOrder != null) existingOrder.items + newItems else newItems
            val subtotal = combinedItems.sumOf { it.lineTotalPkr }
            val nextKotRound = (existingOrder?.kotRound ?: 0) + 1
            val combinedNotes = listOfNotNull(
                existingOrder?.notes?.takeIf { it.isNotBlank() },
                orderNotes.trim().takeIf { it.isNotBlank() }
            ).joinToString(" | ")

            val localOrder = DiningOrder(
                id = orderId,
                orderNumber = orderNumber,
                tableId = table.id,
                tableNumber = table.number,
                waiterId = existingOrder?.waiterId ?: user.uid,
                waiterName = existingOrder?.waiterName ?: user.displayName,
                status = "preparing",
                items = combinedItems,
                subtotalPkr = subtotal,
                totalPkr = subtotal,
                notes = combinedNotes,
                createdAtMillis = existingOrder?.createdAtMillis ?: now,
                updatedAtMillis = now,
                kotRound = nextKotRound,
                isSynced = false
            )

            // Save locally first for instant UI & offline resilience
            localDb.upsertOrder(localOrder)
            _orders.value = localDb.getOrders()

            val payload = serializeOrderPayload(localOrder)
            try {
                pushOrderToFirestore(payload)
                localDb.upsertOrder(localOrder.copy(isSynced = true))
                _orders.value = localDb.getOrders()
                _statusMessage.value = if (existingOrder != null) {
                    "Add-on KOT #$nextKotRound sent for Table ${table.number}"
                } else {
                    "Order $orderNumber sent to kitchen"
                }
                localOrder.copy(isSynced = true) to newItems
            } catch (_: Exception) {
                localDb.enqueueSyncAction(ACTION_UPSERT_ORDER, payload.toString())
                _pendingSyncCount.value = localDb.getPendingSyncCount()
                WaiterSyncWorker.enqueueImmediate(context)
                _statusMessage.value = "Saved offline — queued for sync"
                localOrder to newItems
            }
        }
    }

    suspend fun updateOrderStatus(order: DiningOrder, newStatus: String): Result<DiningOrder> =
        withContext(Dispatchers.IO) {
            runCatching {
                val allowed = setOf("pending", "preparing", "ready", "served")
                require(newStatus.lowercase(Locale.US) in allowed) {
                    "Waiters cannot perform status transition to '$newStatus'."
                }
                val updated = order.copy(
                    status = newStatus.lowercase(Locale.US),
                    updatedAtMillis = System.currentTimeMillis(),
                    isSynced = false
                )
                localDb.upsertOrder(updated)
                _orders.value = localDb.getOrders()

                val payload = JSONObject()
                    .put("orderId", updated.id)
                    .put("status", updated.status)
                    .put("updatedAt", isoNow())

                try {
                    firestore.collection("orders").document(updated.id).set(
                        mapOf(
                            "status" to updated.status,
                            "updatedAt" to isoNow()
                        ),
                        SetOptions.merge()
                    ).await()
                    val synced = updated.copy(isSynced = true)
                    localDb.upsertOrder(synced)
                    _orders.value = localDb.getOrders()
                    synced
                } catch (_: Exception) {
                    localDb.enqueueSyncAction(ACTION_UPDATE_STATUS, payload.toString())
                    _pendingSyncCount.value = localDb.getPendingSyncCount()
                    WaiterSyncWorker.enqueueImmediate(context)
                    updated
                }
            }
        }

    suspend fun flushPendingSyncQueue(): Int = withContext(Dispatchers.IO) {
        val actions = localDb.getPendingSyncActions()
        var syncedCount = 0
        for (action in actions) {
            val ok = runCatching {
                val obj = JSONObject(action.payloadJson)
                when (action.actionType) {
                    ACTION_UPSERT_ORDER -> pushOrderToFirestore(obj)
                    ACTION_UPDATE_STATUS -> {
                        val orderId = obj.getString("orderId")
                        val status = obj.getString("status")
                        firestore.collection("orders").document(orderId).set(
                            mapOf("status" to status, "updatedAt" to obj.optString("updatedAt", isoNow())),
                            SetOptions.merge()
                        ).await()
                    }
                }
                true
            }.getOrDefault(false)

            if (ok) {
                localDb.deletePendingSyncAction(action.id)
                syncedCount++
            } else {
                localDb.incrementSyncRetry(action.id)
            }
        }
        _pendingSyncCount.value = localDb.getPendingSyncCount()
        syncedCount
    }

    suspend fun askAiAssistant(prompt: String): Result<String> = withContext(Dispatchers.IO) {
        val trimmed = prompt.trim()
        if (trimmed.isEmpty()) return@withContext Result.failure(IllegalArgumentException("Enter a message."))

        val userMsg = ChatMessage(
            id = "u_${System.currentTimeMillis()}",
            role = "user",
            text = trimmed
        )
        _chatMessages.value = _chatMessages.value + userMsg

        runCatching {
            val token = auth.currentUser?.getIdToken(false)?.await()?.token
            val bodyJson = JSONObject()
                .put("message", trimmed)
                .put("portal", "waiter")
                .put("role", _currentUser.value?.role ?: "waiter")
                .toString()

            val requestBuilder = Request.Builder()
                .url("${BuildConfig.API_BASE_URL}/api/ai/portal-chat")
                .post(bodyJson.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .header("Accept", "application/json")
            if (!token.isNullOrBlank()) {
                requestBuilder.header("Authorization", "Bearer $token")
            }

            httpClient.newCall(requestBuilder.build()).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    error("AI assistant returned HTTP ${response.code}")
                }
                val parsed = runCatching { JSONObject(raw) }.getOrNull()
                val reply = parsed?.optString("reply")?.takeIf { it.isNotBlank() }
                    ?: parsed?.optString("message")?.takeIf { it.isNotBlank() }
                    ?: parsed?.optString("response")?.takeIf { it.isNotBlank() }
                    ?: raw.ifBlank { "No response received." }

                _chatMessages.value = _chatMessages.value + ChatMessage(
                    id = "a_${System.currentTimeMillis()}",
                    role = "assistant",
                    text = reply
                )
                reply
            }
        }.onFailure { err ->
            _chatMessages.value = _chatMessages.value + ChatMessage(
                id = "err_${System.currentTimeMillis()}",
                role = "assistant",
                text = "Could not reach AI assistant: ${err.localizedMessage ?: "network error"}."
            )
        }
    }

    private suspend fun pushOrderToFirestore(payload: JSONObject) {
        val orderId = payload.getString("id")
        val tableId = payload.getString("tableId")
        val itemsArr = payload.getJSONArray("items")
        val itemsList = buildList {
            for (i in 0 until itemsArr.length()) {
                val item = itemsArr.getJSONObject(i)
                add(
                    mapOf(
                        "menuItemId" to item.optString("menuItemId"),
                        "name" to item.optString("name"),
                        "quantity" to item.optInt("quantity", 1),
                        "unitPricePkr" to item.optDouble("unitPricePkr", 0.0),
                        "variantName" to (if (item.isNull("variantName")) null else item.optString("variantName")),
                        "notes" to item.optString("notes", "")
                    )
                )
            }
        }

        val orderMap = mapOf(
            "id" to orderId,
            "orderNumber" to payload.optString("orderNumber"),
            "tableId" to tableId,
            "tableNumber" to payload.optInt("tableNumber", 0),
            "waiterId" to payload.optString("waiterId"),
            "waiterName" to payload.optString("waiterName"),
            "orderType" to "dine_in",
            "status" to payload.optString("status", "preparing"),
            "items" to itemsList,
            "subtotalPkr" to payload.optDouble("subtotalPkr", 0.0),
            "totalPkr" to payload.optDouble("totalPkr", 0.0),
            "notes" to payload.optString("notes", ""),
            "kotRound" to payload.optInt("kotRound", 1),
            "createdAt" to payload.optString("createdAt", isoNow()),
            "updatedAt" to payload.optString("updatedAt", isoNow())
        )

        firestore.collection("orders").document(orderId).set(orderMap, SetOptions.merge()).await()
        // Best-effort sync to authoritative Supabase SQL orders API so Counter receives Waiter KOT immediately
        runCatching {
            val token = auth.currentUser?.getIdToken(false)?.await()?.token
            if (!token.isNullOrBlank()) {
                val url = java.net.URL("${BuildConfig.API_BASE_URL.trimEnd('/')}/api/sql/orders/$orderId")
                val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                    requestMethod = "PUT"
                    connectTimeout = 8000
                    readTimeout = 10000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $token")
                }
                conn.outputStream.use { os ->
                    os.write(payload.toString().toByteArray(Charsets.UTF_8))
                }
                conn.responseCode
                conn.disconnect()
            }
        }
        // Mark table occupied with this active order (waiter never releases occupied tables)
        firestore.collection("tables").document(tableId).set(
            mapOf(
                "status" to "occupied",
                "activeOrderId" to orderId,
                "assignedWaiterId" to payload.optString("waiterId"),
                "assignedWaiterName" to payload.optString("waiterName"),
                "updatedAt" to isoNow()
            ),
            SetOptions.merge()
        ).await()
    }

    private fun serializeOrderPayload(order: DiningOrder): JSONObject {
        val itemsArr = JSONArray()
        order.items.forEach { item ->
            itemsArr.put(
                JSONObject()
                    .put("menuItemId", item.menuItemId)
                    .put("name", item.name)
                    .put("quantity", item.quantity)
                    .put("unitPricePkr", item.unitPricePkr)
                    .put("variantName", item.variantName ?: JSONObject.NULL)
                    .put("notes", item.notes)
            )
        }
        return JSONObject()
            .put("id", order.id)
            .put("orderNumber", order.orderNumber)
            .put("tableId", order.tableId)
            .put("tableNumber", order.tableNumber)
            .put("waiterId", order.waiterId)
            .put("waiterName", order.waiterName)
            .put("status", order.status)
            .put("items", itemsArr)
            .put("subtotalPkr", order.subtotalPkr)
            .put("totalPkr", order.totalPkr)
            .put("notes", order.notes)
            .put("kotRound", order.kotRound)
            .put("createdAt", formatIso(order.createdAtMillis))
            .put("updatedAt", formatIso(order.updatedAtMillis))
    }

    private fun parseTableDoc(doc: DocumentSnapshot): RestaurantTable? {
        val parsedNum = readInt(doc, "number", readInt(doc, "tableNumber", 0))
        val fallbackLabel = if (parsedNum > 0) "Table $parsedNum" else doc.id
        return RestaurantTable(
            id = doc.id,
            number = parsedNum,
            label = doc.getString("label")?.takeIf { it.isNotBlank() } ?: fallbackLabel,
            floor = doc.getString("floor")?.takeIf { it.isNotBlank() } ?: "Main Hall",
            capacity = readInt(doc, "capacity", 4),
            status = doc.getString("status")?.lowercase(Locale.US) ?: "available",
            activeOrderId = doc.getString("activeOrderId"),
            assignedWaiterId = doc.getString("assignedWaiterId"),
            assignedWaiterName = doc.getString("assignedWaiterName"),
            updatedAtMillis = parseTimestampMillis(doc.get("updatedAt"))
        )
    }

    private fun parseOrderDoc(doc: DocumentSnapshot): DiningOrder? {
        val tableId = doc.getString("tableId").orEmpty()
        val parsedTableNum = readInt(doc, "tableNumber", readInt(doc, "number", 0))
        val rawItems = doc.get("items") as? List<*> ?: emptyList<Any>()
        val items = rawItems.mapNotNull { entry ->
            val map = entry as? Map<*, *> ?: return@mapNotNull null
            OrderItem(
                menuItemId = map["menuItemId"]?.toString().orEmpty(),
                name = map["name"]?.toString().orEmpty(),
                quantity = anyToInt(map["quantity"], 1),
                unitPricePkr = anyToDouble(map["unitPricePkr"], anyToDouble(map["price"], 0.0)),
                variantName = map["variantName"]?.toString()?.takeIf { it.isNotBlank() },
                notes = map["notes"]?.toString().orEmpty()
            )
        }
        val subtotal = readDouble(doc, "subtotalPkr", items.sumOf { it.lineTotalPkr })
        val total = readDouble(doc, "totalPkr", subtotal)

        return DiningOrder(
            id = doc.id,
            orderNumber = doc.getString("orderNumber")?.takeIf { it.isNotBlank() } ?: doc.id.take(8),
            tableId = tableId,
            tableNumber = parsedTableNum,
            waiterId = doc.getString("waiterId").orEmpty(),
            waiterName = doc.getString("waiterName")?.takeIf { it.isNotBlank() } ?: "Waiter",
            status = doc.getString("status")?.lowercase(Locale.US) ?: "pending",
            items = items,
            subtotalPkr = subtotal,
            totalPkr = total,
            notes = doc.getString("notes").orEmpty(),
            createdAtMillis = parseTimestampMillis(doc.get("createdAt")),
            updatedAtMillis = parseTimestampMillis(doc.get("updatedAt")),
            kotRound = readInt(doc, "kotRound", 1),
            isSynced = true
        )
    }

    /**
     * Supports both List and Map variants (`raw is Map<*, *>`) with "priceDeltaPkr".
     */
    private fun parseVariants(raw: Any?): List<MenuVariant> {
        return when (raw) {
            is List<*> -> raw.mapNotNull { entry ->
                when (entry) {
                    is Map<*, *> -> {
                        val name = entry["name"]?.toString()?.trim().orEmpty()
                        if (name.isEmpty()) null
                        else MenuVariant(
                            name = name,
                            priceDeltaPkr = anyToDouble(entry["priceDeltaPkr"], 0.0)
                        )
                    }
                    is String -> entry.trim().takeIf { it.isNotEmpty() }?.let { MenuVariant(it, 0.0) }
                    else -> null
                }
            }
            is Map<*, *> -> raw.entries.mapNotNull { (k, v) ->
                val keyName = k?.toString()?.trim().orEmpty()
                when (v) {
                    is Map<*, *> -> {
                        val name = v["name"]?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: keyName
                        if (name.isEmpty()) null
                        else MenuVariant(
                            name = name,
                            priceDeltaPkr = anyToDouble(v["priceDeltaPkr"], 0.0)
                        )
                    }
                    is Number -> if (keyName.isEmpty()) null else MenuVariant(keyName, v.toDouble())
                    is String -> if (keyName.isEmpty()) null else MenuVariant(keyName, v.toDoubleOrNull() ?: 0.0)
                    else -> null
                }
            }
            else -> emptyList()
        }
    }

    private fun readInt(doc: DocumentSnapshot, field: String, defaultValue: Int = 0): Int {
        val raw = doc.get(field) ?: return defaultValue
        return anyToInt(raw, defaultValue)
    }

    private fun readDouble(doc: DocumentSnapshot, field: String, defaultValue: Double = 0.0): Double {
        val raw = doc.get(field) ?: return defaultValue
        return anyToDouble(raw, defaultValue)
    }

    private fun anyToInt(raw: Any?, defaultValue: Int): Int {
        return when (raw) {
            is Int -> raw
            is Long -> raw.toInt()
            is Double -> raw.toInt()
            is Float -> raw.toInt()
            is Number -> raw.toInt()
            is String -> raw.trim().toIntOrNull()
                ?: raw.trim().replace(Regex("[^0-9-]"), "").toIntOrNull()
                ?: defaultValue
            else -> defaultValue
        }
    }

    private fun anyToDouble(raw: Any?, defaultValue: Double): Double {
        return when (raw) {
            is Double -> raw
            is Float -> raw.toDouble()
            is Long -> raw.toDouble()
            is Int -> raw.toDouble()
            is Number -> raw.toDouble()
            is String -> raw.trim().toDoubleOrNull() ?: defaultValue
            else -> defaultValue
        }
    }

    private fun parseTimestampMillis(raw: Any?): Long {
        return when (raw) {
            is Timestamp -> raw.toDate().time
            is Date -> raw.time
            is Number -> raw.toLong()
            is String -> {
                val clean = raw.trim().substringBefore(".").substringBefore("Z")
                runCatching {
                    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply {
                        timeZone = TimeZone.getTimeZone("UTC")
                    }.parse(clean)?.time ?: System.currentTimeMillis()
                }.getOrDefault(System.currentTimeMillis())
            }
            else -> System.currentTimeMillis()
        }
    }

    private fun formatIso(millis: Long): String {
        return SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date(millis))
    }

    private fun isoNow(): String = formatIso(System.currentTimeMillis())

    companion object {
        private const val ACTION_UPSERT_ORDER = "UPSERT_ORDER"
        private const val ACTION_UPDATE_STATUS = "UPDATE_STATUS"
    }
}
