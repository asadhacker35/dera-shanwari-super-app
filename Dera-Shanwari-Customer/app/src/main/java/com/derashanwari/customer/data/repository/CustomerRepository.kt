package com.derashanwari.customer.data.repository

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.derashanwari.customer.BuildConfig
import com.derashanwari.customer.data.local.CustomerLocalDb
import com.derashanwari.customer.data.model.CartLine
import com.derashanwari.customer.data.model.CustomerOrder
import com.derashanwari.customer.data.model.DailyOffer
import com.derashanwari.customer.data.model.MenuCategory
import com.derashanwari.customer.data.model.MenuItem
import com.derashanwari.customer.data.model.MenuVariant
import com.derashanwari.customer.data.model.OrderStage
import com.derashanwari.customer.data.model.PaymentMethod
import com.derashanwari.customer.data.model.PublicSettings
import com.derashanwari.customer.data.model.SavedAddress
import com.derashanwari.customer.data.model.ServiceType
import com.derashanwari.customer.sync.CustomerSyncWorker
import com.derashanwari.customer.ui.theme.AccentPreset
import com.derashanwari.customer.ui.theme.ThemeMode
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.firestore.FirebaseFirestore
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
import java.util.UUID
import java.util.concurrent.TimeUnit

class CustomerRepository(private val appContext: Context) {

    private val localDb = CustomerLocalDb(appContext)
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val firestore: FirebaseFirestore? by lazy {
        runCatching {
            val app = FirebaseApp.getInstance()
            FirebaseFirestore.getInstance(app, BuildConfig.FIRESTORE_DATABASE_ID)
        }.getOrNull()
    }

    private val auth: FirebaseAuth? by lazy {
        runCatching { FirebaseAuth.getInstance() }.getOrNull()
    }

    private val _categories = MutableStateFlow(localDb.getCategories())
    val categories: StateFlow<List<MenuCategory>> = _categories.asStateFlow()

    private val _menuItems = MutableStateFlow(localDb.getMenuItems())
    val menuItems: StateFlow<List<MenuItem>> = _menuItems.asStateFlow()

    private val _dailyOffers = MutableStateFlow(localDb.getDailyOffers())
    val dailyOffers: StateFlow<List<DailyOffer>> = _dailyOffers.asStateFlow()

    private val _cart = MutableStateFlow(localDb.getCart())
    val cart: StateFlow<List<CartLine>> = _cart.asStateFlow()

    private val _addresses = MutableStateFlow(localDb.getAddresses())
    val addresses: StateFlow<List<SavedAddress>> = _addresses.asStateFlow()

    private val _orders = MutableStateFlow(localDb.getOrders())
    val orders: StateFlow<List<CustomerOrder>> = _orders.asStateFlow()

    private val _settings = MutableStateFlow(PublicSettings())
    val settings: StateFlow<PublicSettings> = _settings.asStateFlow()

    private val _serviceType = MutableStateFlow(ServiceType.DELIVERY)
    val serviceType: StateFlow<ServiceType> = _serviceType.asStateFlow()

    private val _currentUser = MutableStateFlow(auth?.currentUser)
    val currentUser: StateFlow<FirebaseUser?> = _currentUser.asStateFlow()

    private val _themeMode = MutableStateFlow(loadThemeMode())
    val themeMode: StateFlow<ThemeMode> = _themeMode.asStateFlow()

    private val _accentPreset = MutableStateFlow(loadAccentPreset())
    val accentPreset: StateFlow<AccentPreset> = _accentPreset.asStateFlow()

    private val _isRefreshing = MutableStateFlow(false)
    val isRefreshing: StateFlow<Boolean> = _isRefreshing.asStateFlow()

    private val _statusBanner = MutableStateFlow<String?>(null)
    val statusBanner: StateFlow<String?> = _statusBanner.asStateFlow()

    init {
        auth?.addAuthStateListener { firebaseAuth ->
            _currentUser.value = firebaseAuth.currentUser
        }
    }

    fun clearBanner() {
        _statusBanner.value = null
    }

    fun setServiceType(type: ServiceType) {
        _serviceType.value = type
    }

    fun setThemeMode(mode: ThemeMode) {
        _themeMode.value = mode
        prefs.edit().putString(KEY_THEME_MODE, mode.name).apply()
    }

    fun setAccentPreset(preset: AccentPreset) {
        _accentPreset.value = preset
        prefs.edit().putString(KEY_ACCENT_PRESET, preset.name).apply()
    }

    fun signOut() {
        runCatching { auth?.signOut() }
        _currentUser.value = null
    }

    fun refreshAuthState() {
        _currentUser.value = auth?.currentUser
    }

    // --- Firestore Sync ---
    suspend fun refreshCatalog() = withContext(Dispatchers.IO) {
        _isRefreshing.value = true
        try {
            val db = firestore
            if (db == null) {
                _statusBanner.value = "Offline mode: showing cached menu."
                return@withContext
            }

            // 1. Public Settings
            runCatching {
                val doc = db.collection("publicSettings").document("default").get().await()
                if (doc.exists()) {
                    _settings.value = PublicSettings(
                        restaurantName = doc.getString("restaurantName") ?: "Dera Shanwari",
                        whatsappPhone = doc.getString("whatsappPhone")
                            ?: doc.getString("phone").orEmpty(),
                        deliveryFeePkr = (doc.getLong("deliveryFeePkr") ?: 150L).toInt(),
                        minOrderPkr = (doc.getLong("minOrderPkr") ?: 300L).toInt(),
                        isOpen = doc.getBoolean("isOpen") ?: true,
                        addressLine = doc.getString("addressLine").orEmpty()
                    )
                }
            }

            // 2. Categories
            runCatching {
                val snap = db.collection("menuCategories").get().await()
                val cats = snap.documents.mapNotNull { doc ->
                    val name = doc.getString("name") ?: return@mapNotNull null
                    val order = (doc.getLong("sortOrder") ?: doc.getLong("order") ?: 0L).toInt()
                    MenuCategory(id = doc.id, name = name, sortOrder = order)
                }.sortedWith(compareBy({ it.sortOrder }, { it.name }))
                if (cats.isNotEmpty()) {
                    localDb.replaceCategories(cats)
                    _categories.value = cats
                }
            }

            // 3. Menu Items
            runCatching {
                val snap = db.collection("menuItems").get().await()
                val items = snap.documents.mapNotNull { doc ->
                    val name = doc.getString("name") ?: return@mapNotNull null
                    val price = (doc.getLong("pricePkr")
                        ?: doc.getLong("basePricePkr")
                        ?: doc.getLong("price")
                        ?: 0L).toInt()
                    val variants = extractVariants(doc.get("variants"))
                    MenuItem(
                        id = doc.id,
                        categoryId = doc.getString("categoryId").orEmpty(),
                        name = name,
                        description = doc.getString("description").orEmpty(),
                        basePricePkr = price,
                        isAvailable = doc.getBoolean("isAvailable")
                            ?: doc.getBoolean("available")
                            ?: true,
                        isPopular = doc.getBoolean("isPopular") ?: false,
                        imageUrl = doc.getString("imageUrl").orEmpty(),
                        variants = variants
                    )
                }
                if (items.isNotEmpty()) {
                    localDb.replaceMenuItems(items)
                    _menuItems.value = items
                }
            }

            // 4. Daily Offers
            runCatching {
                val snap = db.collection("dailyOffers").get().await()
                val offers = snap.documents.mapNotNull { doc ->
                    val published = doc.getBoolean("isPublished")
                        ?: doc.getBoolean("published")
                        ?: true
                    if (!published) return@mapNotNull null
                    val title = doc.getString("title")
                        ?: doc.getString("name")
                        ?: return@mapNotNull null
                    val discounted = (doc.getLong("discountedPricePkr")
                        ?: doc.getLong("offerPricePkr")
                        ?: doc.getLong("pricePkr")
                        ?: 0L).toInt()
                    val original = (doc.getLong("originalPricePkr")
                        ?: doc.getLong("regularPricePkr")
                        ?: discounted.toLong()).toInt()
                    DailyOffer(
                        id = doc.id,
                        title = title,
                        description = doc.getString("description").orEmpty(),
                        originalPricePkr = original,
                        discountedPricePkr = discounted,
                        menuItemId = doc.getString("menuItemId").orEmpty(),
                        badgeText = doc.getString("badgeText").orEmpty(),
                        isPublished = true
                    )
                }
                localDb.replaceDailyOffers(offers)
                _dailyOffers.value = offers
            }

            // Seed official Dera Shanwari fallback menu if Firestore is empty/unreachable
            if (_menuItems.value.isEmpty()) {
                val fallbackCats = listOf(
                    MenuCategory("beef_karahi", "Beef Karahi", 1),
                    MenuCategory("chicken_karahi", "Chicken Karahi", 2),
                    MenuCategory("mutton_karahi", "Mutton Karahi", 3),
                    MenuCategory("bbq", "BBQ", 4),
                    MenuCategory("tandoor", "Tandoor", 5),
                    MenuCategory("drinks", "Drinks", 6)
                )
                val fallbackItems = listOf(
                    MenuItem(
                        id = "06ee7bfb-6ccd-4e4d-a385-615108d0ca44",
                        categoryId = "beef_karahi",
                        name = "Special Shanwari Beef Karahi",
                        description = "House specialty Shanwari beef karahi cooked in traditional style.",
                        basePricePkr = 1250,
                        isAvailable = true,
                        isPopular = true
                    ),
                    MenuItem(
                        id = "chicken_karahi_half",
                        categoryId = "chicken_karahi",
                        name = "Dera Chicken Karahi",
                        description = "Fresh tomato & black pepper Shanwari chicken karahi.",
                        basePricePkr = 1400,
                        isAvailable = true,
                        isPopular = true
                    ),
                    MenuItem(
                        id = "mutton_karahi_half",
                        categoryId = "mutton_karahi",
                        name = "Shanwari Mutton Karahi",
                        description = "Tender mutton karahi cooked in pure desi ghee.",
                        basePricePkr = 2200,
                        isAvailable = true,
                        isPopular = true
                    ),
                    MenuItem(
                        id = "beef_seekh_kabab",
                        categoryId = "bbq",
                        name = "Beef Seekh Kabab",
                        description = "Charcoal-grilled spiced beef seekh kababs.",
                        basePricePkr = 650,
                        isAvailable = true,
                        isPopular = true
                    ),
                    MenuItem(
                        id = "roghni_naan",
                        categoryId = "tandoor",
                        name = "Roghni Naan",
                        description = "Fresh tandoori roghni naan with sesame seeds.",
                        basePricePkr = 80,
                        isAvailable = true,
                        isPopular = false
                    ),
                    MenuItem(
                        id = "mint_margarita",
                        categoryId = "drinks",
                        name = "Mint Margarita",
                        description = "Chilled mint & lemon refresher.",
                        basePricePkr = 250,
                        isAvailable = true,
                        isPopular = false
                    )
                )
                localDb.replaceCategories(fallbackCats)
                localDb.replaceMenuItems(fallbackItems)
                _categories.value = fallbackCats
                _menuItems.value = fallbackItems
            }

            // 5. Refresh live tracking stages for local orders
            refreshOrderStatuses()
        } catch (_: Exception) {
            _statusBanner.value = "Could not reach server. Showing cached data."
        } finally {
            _isRefreshing.value = false
        }
    }

    suspend fun refreshOrderStatuses() = withContext(Dispatchers.IO) {
        val currentOrders = _orders.value
        val db = firestore
        val apiBase = BuildConfig.API_BASE_URL.trimEnd('/')
        var changed = false
        val updated = currentOrders.map { order ->
            val trackId = order.idempotencyKey.ifBlank { order.localId }.ifBlank { order.orderNumber }
            if (trackId.isBlank()) return@map order

            // 1. Primary authoritative live tracker: Cloud Run -> Supabase
            val sqlStage = runCatching {
                val req = Request.Builder()
                    .url("$apiBase/api/sql/orders/$trackId/tracking")
                    .get()
                    .build()
                httpClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    val body = resp.body?.string().orEmpty()
                    val json = runCatching { JSONObject(body) }.getOrNull() ?: return@use null
                    val trackingObj = json.optJSONObject("tracking") ?: json
                    val rawStatus = trackingObj.optString("status")
                        .ifBlank { trackingObj.optString("stage") }
                    if (rawStatus.isBlank()) null else OrderStage.fromKey(rawStatus)
                }
            }.getOrNull()

            if (sqlStage != null) {
                if (sqlStage != order.stage || order.syncStatus != "SYNCED") {
                    val copy = order.copy(stage = sqlStage, syncStatus = "SYNCED")
                    localDb.upsertOrder(copy)
                    changed = true
                    return@map copy
                }
                return@map order
            }

            // 2. Fallback: Firestore publicOrderTracking
            if (db == null) return@map order
            runCatching {
                val snap = db.collection("publicOrderTracking")
                    .document(order.orderNumber.ifBlank { trackId })
                    .get()
                    .await()
                if (snap.exists()) {
                    val stageRaw = snap.getString("stage") ?: snap.getString("status")
                    val stage = OrderStage.fromKey(stageRaw)
                    if (stage != order.stage) {
                        val copy = order.copy(stage = stage, syncStatus = "SYNCED")
                        localDb.upsertOrder(copy)
                        changed = true
                        return@runCatching copy
                    }
                }
                order
            }.getOrDefault(order)
        }
        if (changed) {
            _orders.value = updated
        }
    }

    // --- Cart Actions ---
    fun addItemToCart(item: MenuItem, variant: MenuVariant? = null) {
        val label = variant?.label.orEmpty()
        val unitPrice = variant?.pricePkr ?: item.basePricePkr
        val key = "${item.id}::${label}"
        val mutable = _cart.value.toMutableList()
        val existingIndex = mutable.indexOfFirst { it.lineKey == key }
        if (existingIndex >= 0) {
            val prev = mutable[existingIndex]
            mutable[existingIndex] = prev.copy(quantity = prev.quantity + 1)
        } else {
            mutable.add(
                CartLine(
                    lineKey = key,
                    itemId = item.id,
                    name = item.name,
                    variantLabel = label,
                    unitPricePkr = unitPrice,
                    quantity = 1,
                    isOffer = false
                )
            )
        }
        persistCart(mutable)
    }

    fun addOfferToCart(offer: DailyOffer) {
        val key = "offer::${offer.id}"
        val mutable = _cart.value.toMutableList()
        val existingIndex = mutable.indexOfFirst { it.lineKey == key }
        if (existingIndex >= 0) {
            val prev = mutable[existingIndex]
            mutable[existingIndex] = prev.copy(quantity = prev.quantity + 1)
        } else {
            mutable.add(
                CartLine(
                    lineKey = key,
                    itemId = offer.menuItemId.ifBlank { offer.id },
                    name = offer.title,
                    variantLabel = "Daily Offer",
                    unitPricePkr = offer.discountedPricePkr,
                    quantity = 1,
                    isOffer = true
                )
            )
        }
        persistCart(mutable)
    }

    fun updateCartQuantity(lineKey: String, delta: Int) {
        val mutable = _cart.value.toMutableList()
        val idx = mutable.indexOfFirst { it.lineKey == lineKey }
        if (idx < 0) return
        val nextQty = mutable[idx].quantity + delta
        if (nextQty <= 0) {
            mutable.removeAt(idx)
        } else {
            mutable[idx] = mutable[idx].copy(quantity = nextQty)
        }
        persistCart(mutable)
    }

    fun clearCart() {
        persistCart(emptyList())
    }

    fun reorderFromHistory(order: CustomerOrder) {
        persistCart(order.items)
        _serviceType.value = order.serviceType
    }

    private fun persistCart(lines: List<CartLine>) {
        localDb.saveCart(lines)
        _cart.value = lines
    }

    // --- Saved Addresses ---
    fun saveAddress(address: SavedAddress) {
        localDb.upsertAddress(address)
        _addresses.value = localDb.getAddresses()
    }

    fun removeAddress(id: String) {
        localDb.deleteAddress(id)
        _addresses.value = localDb.getAddresses()
    }

    // --- Order Submission with Idempotency & Offline Queue ---
    suspend fun placeOrder(
        customerName: String,
        customerPhone: String,
        address: String,
        paymentMethod: PaymentMethod,
        notes: String
    ): Result<CustomerOrder> = withContext(Dispatchers.IO) {
        val lines = _cart.value
        if (lines.isEmpty()) {
            return@withContext Result.failure(IllegalStateException("Your cart is empty."))
        }
        val svc = _serviceType.value
        val subtotal = lines.sumOf { it.lineTotalPkr }
        val fee = if (svc == ServiceType.DELIVERY) _settings.value.deliveryFeePkr else 0
        val total = subtotal + fee

        val order = CustomerOrder(
            localId = UUID.randomUUID().toString(),
            idempotencyKey = UUID.randomUUID().toString(),
            serviceType = svc,
            paymentMethod = paymentMethod,
            customerName = customerName.trim(),
            customerPhone = customerPhone.trim(),
            address = if (svc == ServiceType.DELIVERY) address.trim() else svc.label,
            notes = notes.trim(),
            items = lines,
            subtotalPkr = subtotal,
            deliveryFeePkr = fee,
            totalPkr = total,
            stage = OrderStage.NEW,
            syncStatus = "PENDING_SYNC",
            createdAtMs = System.currentTimeMillis()
        )

        // Persist immediately as safe offline draft
        localDb.upsertOrder(order)
        _orders.value = localDb.getOrders()

        val syncedOrder = postOrderToServer(order)
        if (syncedOrder != null) {
            localDb.upsertOrder(syncedOrder)
            _orders.value = localDb.getOrders()
            persistCart(emptyList())
            return@withContext Result.success(syncedOrder)
        }

        // Queue background auto-sync
        enqueueSyncWork()
        persistCart(emptyList())
        Result.success(order)
    }

    suspend fun syncPendingOrders(): Int = withContext(Dispatchers.IO) {
        val pending = localDb.getPendingOrders()
        var syncedCount = 0
        pending.forEach { order ->
            val synced = postOrderToServer(order)
            if (synced != null) {
                localDb.upsertOrder(synced)
                syncedCount++
            }
        }
        if (syncedCount > 0) {
            _orders.value = localDb.getOrders()
        }
        syncedCount
    }

    private suspend fun postOrderToServer(order: CustomerOrder): CustomerOrder? {
        return runCatching {
            val itemsArray = JSONArray()
            order.items.forEach { line ->
                val obj = JSONObject()
                if (line.isOffer) {
                    obj.put("offerId", line.itemId)
                } else {
                    obj.put("itemId", line.itemId)
                }
                obj.put("name", line.name)
                if (line.variantLabel.isNotBlank()) {
                    obj.put("variantLabel", line.variantLabel)
                }
                obj.put("quantity", line.quantity.coerceAtLeast(1))
                obj.put("fallbackUnitPricePkr", line.unitPricePkr)
                itemsArray.put(obj)
            }
            val payload = JSONObject()
                .put("clientOrderId", order.idempotencyKey)
                .put("orderType", order.serviceType.key)
                .put("orderSource", "ANDROID_CUSTOMER")
                .put("paymentMethod", order.paymentMethod.key)
                .put("customerName", order.customerName)
                .put("customerPhone", order.customerPhone)
                .put("deliveryAddress", order.address)
                .put("notes", order.notes)
                .put("items", itemsArray)

            val idToken = runCatching {
                auth?.currentUser?.getIdToken(false)?.await()?.token
            }.getOrNull()

            val requestBuilder = Request.Builder()
                .url("${BuildConfig.API_BASE_URL.trimEnd('/')}/api/orders/create")
                .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
                .header("X-Idempotency-Key", order.idempotencyKey)
                .header("Content-Type", "application/json")

            if (!idToken.isNullOrBlank()) {
                requestBuilder.header("Authorization", "Bearer $idToken")
            }

            httpClient.newCall(requestBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(body) }.getOrNull() ?: return null
                if (!json.optBoolean("ok", true)) return null
                val serverOrderId = json.optString("orderId").ifBlank { order.idempotencyKey }
                val serverOrderNum = json.optString("orderNumber")
                    .ifBlank { serverOrderId }
                val serverTotal = json.optInt("totalPkr", order.totalPkr)
                val serverStage = OrderStage.fromKey(
                    json.optString("status").ifBlank { json.optString("stage") }
                )
                order.copy(
                    orderNumber = serverOrderNum.ifBlank { order.localId.take(8).uppercase() },
                    idempotencyKey = serverOrderId,
                    totalPkr = if (serverTotal > 0) serverTotal else order.totalPkr,
                    stage = serverStage,
                    syncStatus = "SYNCED"
                )
            }
        }.getOrNull()
    }

    fun buildWhatsAppDraftText(
        customerName: String,
        customerPhone: String,
        address: String,
        paymentMethod: PaymentMethod,
        notes: String
    ): String {
        val lines = _cart.value
        val svc = _serviceType.value
        val subtotal = lines.sumOf { it.lineTotalPkr }
        val fee = if (svc == ServiceType.DELIVERY) _settings.value.deliveryFeePkr else 0
        val total = subtotal + fee
        val sb = StringBuilder()
        sb.appendLine("[UNCONFIRMED OFFLINE DRAFT - Dera Shanwari]")
        sb.appendLine("Order Type: ${svc.label}")
        sb.appendLine("Payment: ${paymentMethod.label}")
        sb.appendLine("Customer: $customerName ($customerPhone)")
        if (svc == ServiceType.DELIVERY) {
            sb.appendLine("Address: $address")
        }
        sb.appendLine("--- Items ---")
        lines.forEach {
            val variant = if (it.variantLabel.isNotBlank()) " (${it.variantLabel})" else ""
            sb.appendLine("${it.quantity}x ${it.name}$variant - Rs. ${it.lineTotalPkr}")
        }
        sb.appendLine("Subtotal: Rs. $subtotal")
        if (fee > 0) sb.appendLine("Delivery Fee: Rs. $fee")
        sb.appendLine("Estimated Total: Rs. $total")
        if (notes.isNotBlank()) sb.appendLine("Notes: $notes")
        sb.appendLine("Note: This is an unconfirmed offline WhatsApp draft until accepted by counter.")
        return sb.toString()
    }

    fun enqueueSyncWork() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val req = OneTimeWorkRequestBuilder<CustomerSyncWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(appContext).enqueueUniqueWork(
            SYNC_WORK_NAME,
            ExistingWorkPolicy.KEEP,
            req
        )
    }

    private fun extractVariants(raw: Any?): List<MenuVariant> {
        val list = raw as? List<*> ?: return emptyList()
        return list.mapNotNull { entry ->
            val map = entry as? Map<*, *> ?: return@mapNotNull null
            val label = (map["label"] ?: map["name"])?.toString() ?: return@mapNotNull null
            val price = when (val p = map["pricePkr"] ?: map["price"]) {
                is Number -> p.toInt()
                is String -> p.toIntOrNull() ?: 0
                else -> 0
            }
            val id = map["id"]?.toString() ?: label.lowercase().replace(" ", "_")
            MenuVariant(id = id, label = label, pricePkr = price)
        }
    }

    private fun loadThemeMode(): ThemeMode {
        val raw = prefs.getString(KEY_THEME_MODE, ThemeMode.SYSTEM.name)
        return ThemeMode.entries.find { it.name == raw } ?: ThemeMode.SYSTEM
    }

    private fun loadAccentPreset(): AccentPreset {
        val raw = prefs.getString(KEY_ACCENT_PRESET, AccentPreset.EMBER.name)
        return AccentPreset.entries.find { it.name == raw } ?: AccentPreset.EMBER
    }

    companion object {
        private const val PREFS_NAME = "dera_shanwari_customer_prefs"
        private const val KEY_THEME_MODE = "theme_mode"
        private const val KEY_ACCENT_PRESET = "accent_preset"
        private const val SYNC_WORK_NAME = "dera_customer_pending_order_sync"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
