package com.derashanwari.counter.data.repository

import android.content.Context
import android.content.SharedPreferences
import com.derashanwari.counter.BuildConfig
import com.derashanwari.counter.data.local.CounterLocalDb
import com.derashanwari.counter.data.model.CartItem
import com.derashanwari.counter.data.model.ChatMessage
import com.derashanwari.counter.data.model.CounterOrder
import com.derashanwari.counter.data.model.DailyOffer
import com.derashanwari.counter.data.model.MenuItem
import com.derashanwari.counter.data.model.MenuVariant
import com.derashanwari.counter.data.model.OrderStatus
import com.derashanwari.counter.data.model.OrderType
import com.derashanwari.counter.data.model.OutboxRecord
import com.derashanwari.counter.data.model.PrintJobRecord
import com.derashanwari.counter.data.model.PrinterPreferences
import com.derashanwari.counter.data.model.PublicSettings
import com.derashanwari.counter.data.model.RestaurantTable
import com.derashanwari.counter.data.model.StaffSession
import com.derashanwari.counter.network.ApiClient
import com.derashanwari.counter.printing.PrintOutcome
import com.derashanwari.counter.printing.RawBtPrinterManager
import com.derashanwari.counter.sync.CounterSyncWorker
import com.derashanwari.counter.ui.theme.ThemeMode
import com.derashanwari.counter.ui.theme.WorkspaceAccent
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

data class SyncFlushResult(
    val syncedCount: Int,
    val failedCount: Int
)

class CounterRepository(
    private val context: Context,
    val localDb: CounterLocalDb,
    val apiClient: ApiClient,
    val printerManager: RawBtPrinterManager
) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("dera_counter_prefs", Context.MODE_PRIVATE)

    private val auth: FirebaseAuth? = runCatching { FirebaseAuth.getInstance() }.getOrNull()
    private val firestore: FirebaseFirestore? = runCatching {
        FirebaseFirestore.getInstance(BuildConfig.FIRESTORE_DATABASE_ID)
    }.getOrNull()

    private val listeners = mutableListOf<ListenerRegistration>()
    private val sqlScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var sqlPollJob: Job? = null

    private val _session = MutableStateFlow<StaffSession?>(null)
    val session: StateFlow<StaffSession?> = _session.asStateFlow()

    private val _authError = MutableStateFlow("")
    val authError: StateFlow<String> = _authError.asStateFlow()

    private val _isCheckingAuth = MutableStateFlow(false)
    val isCheckingAuth: StateFlow<Boolean> = _isCheckingAuth.asStateFlow()

    private val _settings = MutableStateFlow(PublicSettings())
    val settings: StateFlow<PublicSettings> = _settings.asStateFlow()

    private val _menuItems = MutableStateFlow<List<MenuItem>>(emptyList())
    val menuItems: StateFlow<List<MenuItem>> = _menuItems.asStateFlow()

    private val _dailyOffers = MutableStateFlow<List<DailyOffer>>(emptyList())
    val dailyOffers: StateFlow<List<DailyOffer>> = _dailyOffers.asStateFlow()

    private val _orders = MutableStateFlow<List<CounterOrder>>(emptyList())
    val orders: StateFlow<List<CounterOrder>> = _orders.asStateFlow()

    private val _tables = MutableStateFlow<List<RestaurantTable>>(emptyList())
    val tables: StateFlow<List<RestaurantTable>> = _tables.asStateFlow()

    private val _cart = MutableStateFlow<List<CartItem>>(emptyList())
    val cart: StateFlow<List<CartItem>> = _cart.asStateFlow()

    private val _selectedOrderType = MutableStateFlow(OrderType.TAKEAWAY)
    val selectedOrderType: StateFlow<OrderType> = _selectedOrderType.asStateFlow()

    private val _selectedTableNumber = MutableStateFlow<Int?>(null)
    val selectedTableNumber: StateFlow<Int?> = _selectedTableNumber.asStateFlow()

    private val _variantPickerItem = MutableStateFlow<MenuItem?>(null)
    val variantPickerItem: StateFlow<MenuItem?> = _variantPickerItem.asStateFlow()

    private val _outbox = MutableStateFlow<List<OutboxRecord>>(emptyList())
    val outbox: StateFlow<List<OutboxRecord>> = _outbox.asStateFlow()

    private val _printJobs = MutableStateFlow<List<PrintJobRecord>>(emptyList())
    val printJobs: StateFlow<List<PrintJobRecord>> = _printJobs.asStateFlow()

    private val _chatMessages = MutableStateFlow<List<ChatMessage>>(
        listOf(
            ChatMessage(
                id = "welcome",
                role = "assistant",
                content = "Assalam-o-Alaikum! I am the Dera Shanwari Counter AI Assistant. Ask me about live orders, table turnover, daily offers, or WhatsApp order parsing.",
                timestampIso = CounterLocalDb.nowIso()
            )
        )
    )
    val chatMessages: StateFlow<List<ChatMessage>> = _chatMessages.asStateFlow()

    private val _themeMode = MutableStateFlow(loadThemeMode())
    val themeMode: StateFlow<ThemeMode> = _themeMode.asStateFlow()

    private val _workspaceAccent = MutableStateFlow(loadWorkspaceAccent())
    val workspaceAccent: StateFlow<WorkspaceAccent> = _workspaceAccent.asStateFlow()

    private val _printerPrefs = MutableStateFlow(loadPrinterPrefs())
    val printerPrefs: StateFlow<PrinterPreferences> = _printerPrefs.asStateFlow()

    private val _statusBanner = MutableStateFlow<String?>(null)
    val statusBanner: StateFlow<String?> = _statusBanner.asStateFlow()

    init {
        refreshLocalQueues()
        seedOfflineFallbackIfEmpty()
        restoreCurrentSession()
    }

    fun clearBanner() {
        _statusBanner.value = null
    }

    private fun postBanner(message: String) {
        _statusBanner.value = message
    }

    private fun restoreCurrentSession() {
        val current = auth?.currentUser ?: return
        val email = current.email?.lowercase().orEmpty()
        if (email.isBlank()) return
        _session.value = StaffSession(
            uid = current.uid,
            email = email,
            displayName = current.displayName ?: email.substringBefore("@"),
            role = if (email == BuildConfig.PRIMARY_OWNER_EMAIL.lowercase()) "owner" else "counter",
            isAuthorized = true
        )
        startRealtimeListeners()
    }

    suspend fun verifyAuthorizedCounterAccount(
        uid: String,
        emailRaw: String,
        displayName: String
    ): Boolean {
        _isCheckingAuth.value = true
        _authError.value = ""
        val email = emailRaw.trim().lowercase()

        return try {
            val isOwner = email == BuildConfig.PRIMARY_OWNER_EMAIL.lowercase()
            var authorized = isOwner
            var role = if (isOwner) "owner" else "counter"

            if (!authorized && firestore != null) {
                val doc = runCatching {
                    firestore?.collection("authorizedEmails")?.document(email)?.get()?.await()
                }.getOrNull()

                if (doc != null && doc.exists()) {
                    val active = doc.getBoolean("active") ?: true
                    val docRole = doc.getString("role")?.lowercase().orEmpty()
                    val portals = (doc.get("portals") as? List<*>)
                        ?.mapNotNull { it?.toString()?.lowercase() }
                        .orEmpty()
                    val allowedRole = docRole in setOf("owner", "admin", "manager", "counter", "cashier", "staff")
                    val allowedPortal = portals.isEmpty() || "counter" in portals || "all" in portals
                    authorized = active && (allowedRole || allowedPortal)
                    if (docRole.isNotBlank()) role = docRole
                } else {
                    // Fallback check on config/access or settings doc if collection uses list format
                    val listDoc = runCatching {
                        firestore?.collection("publicSettings")?.document("default")?.get()?.await()
                    }.getOrNull()
                    val listed = (listDoc?.get("authorizedEmails") as? List<*>)
                        ?.mapNotNull { it?.toString()?.lowercase() }
                        .orEmpty()
                    if (email in listed) {
                        authorized = true
                    }
                }
            }

            if (authorized) {
                _session.value = StaffSession(
                    uid = uid,
                    email = email,
                    displayName = displayName.ifBlank { email.substringBefore("@") },
                    role = role,
                    isAuthorized = true
                )
                startRealtimeListeners()
                true
            } else {
                _authError.value = "Account $email is not authorized for the Counter Portal. Ask the owner to add it to authorizedEmails."
                auth?.signOut()
                _session.value = null
                false
            }
        } finally {
            _isCheckingAuth.value = false
        }
    }

    fun signOut() {
        stopRealtimeListeners()
        auth?.signOut()
        _session.value = null
        _authError.value = ""
    }

    fun setThemeMode(mode: ThemeMode) {
        _themeMode.value = mode
        prefs.edit().putString("theme_mode", mode.name).apply()
    }

    fun setWorkspaceAccent(accent: WorkspaceAccent) {
        _workspaceAccent.value = accent
        prefs.edit().putString("workspace_accent", accent.name).apply()
    }

    fun updatePrinterPrefs(updated: PrinterPreferences) {
        _printerPrefs.value = updated
        prefs.edit()
            .putInt("paper_width_mm", updated.paperWidthMm)
            .putString("printer_transport", updated.transport)
            .putString("tcp_host", updated.tcpHost)
            .putInt("tcp_port", updated.tcpPort)
            .putBoolean("auto_print_kot", updated.autoPrintKot)
            .putBoolean("auto_print_receipt", updated.autoPrintReceipt)
            .apply()
    }

    private fun loadThemeMode(): ThemeMode {
        val raw = prefs.getString("theme_mode", ThemeMode.SYSTEM.name)
        return runCatching { ThemeMode.valueOf(raw ?: "SYSTEM") }.getOrDefault(ThemeMode.SYSTEM)
    }

    private fun loadWorkspaceAccent(): WorkspaceAccent {
        val raw = prefs.getString("workspace_accent", WorkspaceAccent.EMBER.name)
        return runCatching { WorkspaceAccent.valueOf(raw ?: "EMBER") }
            .getOrDefault(WorkspaceAccent.EMBER)
    }

    private fun loadPrinterPrefs(): PrinterPreferences = PrinterPreferences(
        paperWidthMm = prefs.getInt("paper_width_mm", 80),
        transport = prefs.getString("printer_transport", "rawbt") ?: "rawbt",
        tcpHost = prefs.getString("tcp_host", "") ?: "",
        tcpPort = prefs.getInt("tcp_port", 9100),
        autoPrintKot = prefs.getBoolean("auto_print_kot", true),
        autoPrintReceipt = prefs.getBoolean("auto_print_receipt", false)
    )

    // Safe Firestore field readers (handles Long, Double, Int, String, Timestamp, or Map safely)
    fun readInt(doc: DocumentSnapshot, key: String, fallback: Int = 0): Int {
        val raw = doc.get(key) ?: return fallback
        return when (raw) {
            is Number -> raw.toInt()
            is String -> raw.trim().toDoubleOrNull()?.toInt() ?: fallback
            else -> fallback
        }
    }

    fun readIsoTimestamp(doc: DocumentSnapshot, key: String): String {
        val raw = doc.get(key) ?: return ""
        return when (raw) {
            is String -> raw
            is Timestamp -> formatIso(raw.toDate())
            is Date -> formatIso(raw)
            is Number -> formatIso(Date(raw.toLong()))
            is Map<*, *> -> {
                val seconds = (raw["seconds"] as? Number)?.toLong()
                    ?: (raw["_seconds"] as? Number)?.toLong()
                if (seconds != null) formatIso(Date(seconds * 1000L)) else ""
            }
            else -> raw.toString()
        }
    }

    private fun formatIso(date: Date): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        return fmt.format(date)
    }

    fun startRealtimeListeners() {
        val db = firestore ?: return
        stopRealtimeListeners()

        // 1. Public Settings
        listeners.add(
            db.collection("publicSettings").document("default")
                .addSnapshotListener { doc, _ ->
                    if (doc != null && doc.exists()) {
                        _settings.value = PublicSettings(
                            restaurantName = doc.getString("restaurantName") ?: "Dera Shanwari",
                            branchName = doc.getString("branchName") ?: "Main Counter",
                            phone = doc.getString("phone").orEmpty(),
                            address = doc.getString("address").orEmpty(),
                            defaultDeliveryFeePkr = readInt(doc, "defaultDeliveryFeePkr", 150),
                            currency = doc.getString("currency") ?: "PKR",
                            taxPercent = (doc.get("taxPercent") as? Number)?.toDouble() ?: 0.0
                        )
                    }
                }
        )

        // 2. Menu Items
        listeners.add(
            db.collection("menuItems")
                .addSnapshotListener { snap, _ ->
                    if (snap != null && !snap.isEmpty) {
                        _menuItems.value = snap.documents.mapNotNull { doc ->
                            val name = doc.getString("name") ?: return@mapNotNull null
                            val category = doc.getString("categoryName")
                                ?: doc.getString("category")
                                ?: "General"
                            val variants = parseVariants(doc.get("variants"))
                            MenuItem(
                                id = doc.id,
                                name = name,
                                categoryName = category,
                                description = doc.getString("description").orEmpty(),
                                basePricePkr = readInt(doc, "pricePkr", readInt(doc, "price", 0)),
                                available = doc.getBoolean("available") ?: true,
                                variants = variants,
                                imageUrl = doc.getString("imageUrl").orEmpty()
                            )
                        }
                    }
                }
        )

        // 3. Daily Offers
        listeners.add(
            db.collection("dailyOffers")
                .addSnapshotListener { snap, _ ->
                    if (snap != null && !snap.isEmpty) {
                        _dailyOffers.value = snap.documents.mapNotNull { doc ->
                            val title = doc.getString("title")
                                ?: doc.getString("name")
                                ?: return@mapNotNull null
                            DailyOffer(
                                id = doc.id,
                                title = title,
                                description = doc.getString("description").orEmpty(),
                                originalPricePkr = readInt(doc, "originalPricePkr", readInt(doc, "originalPrice", 0)),
                                discountedPricePkr = readInt(doc, "discountedPricePkr", readInt(doc, "pricePkr", 0)),
                                active = doc.getBoolean("active") ?: true,
                                validUntil = readIsoTimestamp(doc, "validUntil")
                            )
                        }
                    }
                }
        )

        // 4. Tables
        listeners.add(
            db.collection("tables")
                .addSnapshotListener { snap, _ ->
                    if (snap != null && !snap.isEmpty) {
                        _tables.value = snap.documents.map { doc ->
                            val tableNum = readInt(doc, "number", readInt(doc, "tableNumber", 0))
                            RestaurantTable(
                                id = doc.id,
                                number = tableNum,
                                name = doc.getString("name") ?: "Table $tableNum",
                                capacity = readInt(doc, "capacity", 4),
                                status = doc.getString("status")?.lowercase() ?: "free",
                                currentOrderId = doc.getString("currentOrderId").orEmpty(),
                                currentTotalPkr = readInt(doc, "currentTotalPkr", 0),
                                occupiedSince = readIsoTimestamp(doc, "occupiedSince"),
                                updatedAt = readIsoTimestamp(doc, "updatedAt")
                            )
                        }.sortedBy { it.number }
                    }
                }
        )

        // 5. Orders
        listeners.add(
            db.collection("orders")
                .addSnapshotListener { snap, _ ->
                    if (snap != null && !snap.isEmpty) {
                        _orders.value = snap.documents.map { doc ->
                            val items = parseCartItems(doc.get("items"))
                            val subtotal = readInt(doc, "subtotalPkr", items.sumOf { it.lineTotalPkr })
                            val deliveryFee = readInt(doc, "deliveryFeePkr", 0)
                            val discount = readInt(doc, "discountPkr", 0)
                            val total = readInt(doc, "totalPkr", (subtotal + deliveryFee - discount).coerceAtLeast(0))
                            val tableNumRaw = readInt(doc, "tableNumber", 0)
                            CounterOrder(
                                id = doc.id,
                                orderNumber = doc.getString("orderNumber") ?: doc.id.takeLast(5).uppercase(),
                                orderType = OrderType.fromWire(doc.getString("orderType")),
                                status = OrderStatus.fromWire(doc.getString("status")),
                                items = items,
                                subtotalPkr = subtotal,
                                deliveryFeePkr = deliveryFee,
                                discountPkr = discount,
                                totalPkr = total,
                                paid = doc.getBoolean("paid") ?: false,
                                paymentMethod = doc.getString("paymentMethod") ?: "cash",
                                tableNumber = if (tableNumRaw > 0) tableNumRaw else null,
                                customerName = doc.getString("customerName").orEmpty(),
                                customerPhone = doc.getString("customerPhone").orEmpty(),
                                deliveryAddress = doc.getString("deliveryAddress").orEmpty(),
                                assignedRider = doc.getString("assignedRider").orEmpty(),
                                notes = doc.getString("notes").orEmpty(),
                                createdAtIso = readIsoTimestamp(doc, "createdAt"),
                                updatedAtIso = readIsoTimestamp(doc, "updatedAt"),
                                source = doc.getString("source") ?: "counter"
                            )
                        }.sortedByDescending { it.createdAtIso }
                    }
                }
        )

        // 6. Authoritative Supabase / SQL Orders Poll (Customer Website orders live here)
        sqlPollJob = sqlScope.launch {
            while (isActive) {
                runCatching { refreshOrdersFromSql() }
                delay(5000L)
            }
        }
    }

    private fun stopRealtimeListeners() {
        listeners.forEach { it.remove() }
        listeners.clear()
        sqlPollJob?.cancel()
        sqlPollJob = null
    }

    suspend fun refreshOrdersFromSql() {
        val idToken = getIdTokenOrNull() ?: return
        val result = apiClient.fetchSqlOrders(limit = 200, idToken = idToken)
        if (!result.ok || result.data == null) return
        val arr = result.data
        val pendingOrderIds = localDb.getPendingOutbox()
            .filter { it.entityType == "order" }
            .map { it.entityId }
            .toSet()

        val sqlOrders = mutableListOf<CounterOrder>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            sqlOrders.add(parseSqlOrder(obj))
        }
        if (sqlOrders.isEmpty()) return

        _orders.update { existing ->
            val byId = LinkedHashMap<String, CounterOrder>()
            // Keep pending local optimistic orders first
            existing.filter { it.id in pendingOrderIds }.forEach { byId[it.id] = it }
            // Merge authoritative SQL orders (preserving local pending mutations)
            sqlOrders.forEach { ord ->
                if (ord.id !in byId) {
                    byId[ord.id] = ord
                }
            }
            // Keep any Firestore-only orders not yet present in SQL
            existing.forEach { ord ->
                if (ord.id !in byId) {
                    byId[ord.id] = ord
                }
            }
            byId.values.sortedByDescending { it.createdAtIso }
        }
    }

    private fun parseSqlOrder(obj: JSONObject): CounterOrder {
        val id = obj.optString("id").ifBlank { UUID.randomUUID().toString() }
        val itemsArr = obj.optJSONArray("items") ?: JSONArray()
        val items = mutableListOf<CartItem>()
        for (j in 0 until itemsArr.length()) {
            val it = itemsArr.optJSONObject(j) ?: continue
            val name = it.optString("name", "Menu Item")
            val unitPrice = it.optInt("unitPricePkr", it.optInt("pricePkr", it.optInt("price", 0)))
            val qty = it.optInt("quantity", it.optInt("qty", 1)).coerceAtLeast(1)
            val variant = it.optString("variantLabel").ifBlank { it.optString("variantName") }
            val menuId = it.optString("itemId").ifBlank { it.optString("menuItemId", "item_$j") }
            items.add(
                CartItem(
                    key = it.optString("lineId").ifBlank { "${menuId}_$variant" },
                    menuItemId = menuId,
                    name = name,
                    variantName = variant,
                    unitPricePkr = unitPrice,
                    quantity = qty,
                    note = it.optString("note")
                )
            )
        }
        val subtotal = obj.optInt("subtotalPkr", items.sumOf { it.lineTotalPkr })
        val deliveryFee = obj.optInt("deliveryFeePkr", 0)
        val discount = obj.optInt("discountPkr", 0)
        val total = obj.optInt("totalPkr", (subtotal + deliveryFee - discount).coerceAtLeast(0))
        val payStatus = obj.optString("paymentStatus").lowercase()
        val isPaid = obj.optBoolean("paid", false) || payStatus == "paid"
        val rawTableNum = obj.optInt("tableNumber", 0)
        val tableLabelStr = obj.optString("tableLabel").ifBlank { obj.optString("tableId") }
        val tableNumFromLabel = tableLabelStr.filter { it.isDigit() }.toIntOrNull() ?: 0
        val effectiveTable = if (rawTableNum > 0) rawTableNum else tableNumFromLabel
        val rider = obj.optString("riderName").ifBlank { obj.optString("assignedRider") }
        val src = obj.optString("orderSource")
            .ifBlank { obj.optString("channel") }
            .ifBlank { obj.optString("source", "customer_web") }

        return CounterOrder(
            id = id,
            orderNumber = obj.optString("orderNumber").ifBlank { id.takeLast(5).uppercase() },
            orderType = OrderType.fromWire(obj.optString("orderType")),
            status = OrderStatus.fromWire(obj.optString("status")),
            items = items,
            subtotalPkr = subtotal,
            deliveryFeePkr = deliveryFee,
            discountPkr = discount,
            totalPkr = total,
            paid = isPaid,
            paymentMethod = obj.optString("paymentMethod", "cash").lowercase(),
            tableNumber = if (effectiveTable > 0) effectiveTable else null,
            customerName = obj.optString("customerName"),
            customerPhone = obj.optString("customerPhone"),
            deliveryAddress = obj.optString("deliveryAddress"),
            assignedRider = rider,
            notes = obj.optString("notes"),
            createdAtIso = obj.optString("createdAt"),
            updatedAtIso = obj.optString("updatedAt"),
            source = src
        )
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseVariants(raw: Any?): List<MenuVariant> {
        val list = raw as? List<*> ?: return emptyList()
        return list.mapIndexedNotNull { idx, item ->
            val map = item as? Map<String, Any?> ?: return@mapIndexedNotNull null
            val name = map["name"]?.toString() ?: return@mapIndexedNotNull null
            val price = (map["pricePkr"] as? Number)?.toInt()
                ?: (map["price"] as? Number)?.toInt()
                ?: 0
            MenuVariant(
                id = map["id"]?.toString() ?: "v_$idx",
                name = name,
                pricePkr = price
            )
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseCartItems(raw: Any?): List<CartItem> {
        val list = raw as? List<*> ?: return emptyList()
        return list.mapIndexedNotNull { idx, item ->
            val map = item as? Map<String, Any?> ?: return@mapIndexedNotNull null
            val name = map["name"]?.toString() ?: return@mapIndexedNotNull null
            val unitPrice = (map["unitPricePkr"] as? Number)?.toInt()
                ?: (map["pricePkr"] as? Number)?.toInt()
                ?: (map["price"] as? Number)?.toInt()
                ?: 0
            val qty = (map["quantity"] as? Number)?.toInt()
                ?: (map["qty"] as? Number)?.toInt()
                ?: 1
            val variantName = map["variantName"]?.toString().orEmpty()
            CartItem(
                key = map["key"]?.toString() ?: "${name}_$idx",
                menuItemId = map["menuItemId"]?.toString() ?: "item_$idx",
                name = name,
                variantName = variantName,
                unitPricePkr = unitPrice,
                quantity = qty,
                note = map["note"]?.toString().orEmpty()
            )
        }
    }

    // ---- POS Cart & Variant Logic ----

    fun setOrderType(type: OrderType) {
        _selectedOrderType.value = type
        if (type != OrderType.DINE_IN) _selectedTableNumber.value = null
    }

    fun selectTableNumber(number: Int?) {
        _selectedTableNumber.value = number
        if (number != null) _selectedOrderType.value = OrderType.DINE_IN
    }

    /**
     * If the MenuItem has variants, opens the variant picker modal;
     * otherwise immediately adds it to the cart.
     */
    fun chooseVariantOrAdd(item: MenuItem) {
        if (item.variants.isNotEmpty()) {
            _variantPickerItem.value = item
        } else {
            addToCart(item, variant = null)
        }
    }

    fun dismissVariantPicker() {
        _variantPickerItem.value = null
    }

    fun addToCart(item: MenuItem, variant: MenuVariant?) {
        val unitPrice = variant?.pricePkr ?: item.basePricePkr
        val variantLabel = variant?.name.orEmpty()
        val key = "${item.id}|$variantLabel"

        _cart.update { current ->
            val existing = current.find { it.key == key }
            if (existing != null) {
                current.map { if (it.key == key) it.copy(quantity = it.quantity + 1) else it }
            } else {
                current + CartItem(
                    key = key,
                    menuItemId = item.id,
                    name = item.name,
                    variantName = variantLabel,
                    unitPricePkr = unitPrice,
                    quantity = 1
                )
            }
        }
        _variantPickerItem.value = null
    }

    fun addOfferToCart(offer: DailyOffer) {
        val key = "offer|${offer.id}"
        _cart.update { current ->
            val existing = current.find { it.key == key }
            if (existing != null) {
                current.map { if (it.key == key) it.copy(quantity = it.quantity + 1) else it }
            } else {
                current + CartItem(
                    key = key,
                    menuItemId = offer.id,
                    name = "[OFFER] ${offer.title}",
                    variantName = "",
                    unitPricePkr = offer.discountedPricePkr,
                    quantity = 1
                )
            }
        }
        postBanner("Added offer: ${offer.title}")
    }

    fun updateCartQuantity(key: String, delta: Int) {
        _cart.update { current ->
            current.mapNotNull { item ->
                if (item.key != key) item
                else {
                    val next = item.quantity + delta
                    if (next <= 0) null else item.copy(quantity = next)
                }
            }
        }
    }

    fun clearCart() {
        _cart.value = emptyList()
    }

    // ---- Offline-First Mutations ----

    fun placeOrderOfflineFirst(
        customerName: String = "",
        customerPhone: String = "",
        deliveryAddress: String = "",
        notes: String = "",
        discountPkr: Int = 0,
        source: String = "counter",
        customItems: List<CartItem>? = null
    ): CounterOrder? {
        val items = customItems ?: _cart.value
        if (items.isEmpty()) return null

        val now = CounterLocalDb.nowIso()
        val id = UUID.randomUUID().toString()
        val orderNum = "DS-${(1000..9999).random()}"
        val type = _selectedOrderType.value
        val subtotal = items.sumOf { it.lineTotalPkr }
        val deliveryFee = if (type == OrderType.DELIVERY) _settings.value.defaultDeliveryFeePkr else 0
        val total = (subtotal + deliveryFee - discountPkr).coerceAtLeast(0)
        val tableNum = if (type == OrderType.DINE_IN) _selectedTableNumber.value else null

        val order = CounterOrder(
            id = id,
            orderNumber = orderNum,
            orderType = type,
            status = OrderStatus.NEW,
            items = items,
            subtotalPkr = subtotal,
            deliveryFeePkr = deliveryFee,
            discountPkr = discountPkr,
            totalPkr = total,
            paid = false,
            tableNumber = tableNum,
            customerName = customerName.trim(),
            customerPhone = customerPhone.trim(),
            deliveryAddress = deliveryAddress.trim(),
            notes = notes.trim(),
            createdAtIso = now,
            updatedAtIso = now,
            source = source
        )

        _orders.update { listOf(order) + it }
        if (tableNum != null) {
            _tables.update { list ->
                list.map { tbl ->
                    if (tbl.number == tableNum) tbl.copy(
                        status = "occupied",
                        currentOrderId = id,
                        currentTotalPkr = total,
                        occupiedSince = now,
                        updatedAt = now
                    ) else tbl
                }
            }
        }
        if (customItems == null) clearCart()

        val payload = orderToJson(order)
        localDb.enqueueOutbox("order", id, "upsert", payload.toString())
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
        postBanner("Order #$orderNum queued offline-first.")
        return order
    }

    fun bumpOrderOfflineFirst(orderId: String, targetStatus: OrderStatus? = null) {
        val existing = _orders.value.find { it.id == orderId } ?: return
        val next = targetStatus ?: existing.status.nextStage() ?: return
        val now = CounterLocalDb.nowIso()

        val updated = existing.copy(status = next, updatedAtIso = now)
        _orders.update { list -> list.map { if (it.id == orderId) updated else it } }

        val payload = JSONObject()
            .put("status", next.wireValue)
            .put("updatedAt", now)
        localDb.enqueueOutbox("order", orderId, "patch", payload.toString())
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
        postBanner("Order #${existing.orderNumber} → ${next.label}")
    }

    fun assignRiderOfflineFirst(orderId: String, riderName: String) {
        val existing = _orders.value.find { it.id == orderId } ?: return
        val now = CounterLocalDb.nowIso()
        val updated = existing.copy(assignedRider = riderName.trim(), updatedAtIso = now)
        _orders.update { list -> list.map { if (it.id == orderId) updated else it } }

        val payload = JSONObject()
            .put("assignedRider", riderName.trim())
            .put("riderName", riderName.trim())
            .put("updatedAt", now)
        localDb.enqueueOutbox("order", orderId, "patch", payload.toString())
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
    }

    fun collectOrderPaymentOfflineFirst(orderId: String, paymentMethod: String = "cash") {
        val existing = _orders.value.find { it.id == orderId } ?: return
        val now = CounterLocalDb.nowIso()
        val updated = existing.copy(paid = true, paymentMethod = paymentMethod, updatedAtIso = now)
        _orders.update { list -> list.map { if (it.id == orderId) updated else it } }

        val payload = JSONObject()
            .put("paid", true)
            .put("paidPkr", existing.totalPkr)
            .put("paymentStatus", "paid")
            .put("paymentMethod", paymentMethod)
            .put("updatedAt", now)
        localDb.enqueueOutbox("order", orderId, "patch", payload.toString())
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
        postBanner("Payment collected (PKR ${existing.totalPkr}) via ${paymentMethod.uppercase()}.")
    }

    fun transferTableOfflineFirst(fromTableId: String, toTableId: String) {
        val from = _tables.value.find { it.id == fromTableId } ?: return
        val to = _tables.value.find { it.id == toTableId } ?: return
        if (from.id == to.id || from.status != "occupied") return
        val now = CounterLocalDb.nowIso()
        val movedOrderId = from.currentOrderId
        val movedTotal = from.currentTotalPkr

        _tables.update { list ->
            list.map { tbl ->
                when (tbl.id) {
                    from.id -> tbl.copy(
                        status = "free",
                        currentOrderId = "",
                        currentTotalPkr = 0,
                        occupiedSince = "",
                        updatedAt = now
                    )
                    to.id -> tbl.copy(
                        status = "occupied",
                        currentOrderId = movedOrderId,
                        currentTotalPkr = movedTotal,
                        occupiedSince = from.occupiedSince.ifBlank { now },
                        updatedAt = now
                    )
                    else -> tbl
                }
            }
        }

        if (movedOrderId.isNotBlank()) {
            _orders.update { list ->
                list.map { ord ->
                    if (ord.id == movedOrderId) ord.copy(tableNumber = to.number, updatedAtIso = now)
                    else ord
                }
            }
            localDb.enqueueOutbox(
                "order",
                movedOrderId,
                "patch",
                JSONObject().put("tableNumber", to.number).put("updatedAt", now).toString()
            )
        }

        localDb.enqueueOutbox(
            "table",
            from.id,
            "patch",
            JSONObject()
                .put("status", "free")
                .put("currentOrderId", "")
                .put("currentTotalPkr", 0)
                .put("occupiedSince", "")
                .put("updatedAt", now)
                .toString()
        )
        localDb.enqueueOutbox(
            "table",
            to.id,
            "patch",
            JSONObject()
                .put("status", "occupied")
                .put("currentOrderId", movedOrderId)
                .put("currentTotalPkr", movedTotal)
                .put("occupiedSince", from.occupiedSince.ifBlank { now })
                .put("updatedAt", now)
                .toString()
        )
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
        postBanner("Transferred Table ${from.number} → Table ${to.number}")
    }

    fun toggleReserveTableOfflineFirst(tableId: String) {
        val tbl = _tables.value.find { it.id == tableId } ?: return
        if (tbl.status == "occupied") {
            postBanner("Table ${tbl.number} is occupied; settle it before reserving.")
            return
        }
        val nextStatus = if (tbl.status == "reserved") "free" else "reserved"
        val now = CounterLocalDb.nowIso()

        _tables.update { list ->
            list.map { if (it.id == tableId) it.copy(status = nextStatus, updatedAt = now) else it }
        }
        localDb.enqueueOutbox(
            "table",
            tableId,
            "patch",
            JSONObject().put("status", nextStatus).put("updatedAt", now).toString()
        )
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
        postBanner("Table ${tbl.number} marked as ${nextStatus.uppercase()}.")
    }

    fun settleAndReleaseTableWithDiscountOfflineFirst(
        tableId: String,
        discountPkr: Int,
        paymentMethod: String = "cash"
    ) {
        val tbl = _tables.value.find { it.id == tableId } ?: return
        val now = CounterLocalDb.nowIso()
        val orderId = tbl.currentOrderId

        if (orderId.isNotBlank()) {
            val ord = _orders.value.find { it.id == orderId }
            val newTotal = if (ord != null) {
                (ord.subtotalPkr + ord.deliveryFeePkr - discountPkr).coerceAtLeast(0)
            } else {
                (tbl.currentTotalPkr - discountPkr).coerceAtLeast(0)
            }

            _orders.update { list ->
                list.map {
                    if (it.id == orderId) it.copy(
                        discountPkr = discountPkr,
                        totalPkr = newTotal,
                        paid = true,
                        paymentMethod = paymentMethod,
                        status = OrderStatus.COMPLETED,
                        updatedAtIso = now
                    ) else it
                }
            }
            localDb.enqueueOutbox(
                "order",
                orderId,
                "patch",
                JSONObject()
                    .put("discountPkr", discountPkr)
                    .put("totalPkr", newTotal)
                    .put("paid", true)
                    .put("paymentMethod", paymentMethod)
                    .put("status", OrderStatus.COMPLETED.wireValue)
                    .put("updatedAt", now)
                    .toString()
            )
        }

        _tables.update { list ->
            list.map {
                if (it.id == tableId) it.copy(
                    status = "free",
                    currentOrderId = "",
                    currentTotalPkr = 0,
                    occupiedSince = "",
                    updatedAt = now
                ) else it
            }
        }
        localDb.enqueueOutbox(
            "table",
            tableId,
            "patch",
            JSONObject()
                .put("status", "free")
                .put("currentOrderId", "")
                .put("currentTotalPkr", 0)
                .put("occupiedSince", "")
                .put("updatedAt", now)
                .toString()
        )
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
        postBanner("Table ${tbl.number} settled (discount PKR $discountPkr) and released.")
    }

    // ---- Printing ----

    suspend fun printKotForOrder(order: CounterOrder, allowDuplicate: Boolean = false): PrintOutcome {
        val token = getIdTokenOrNull()
        val outcome = printerManager.printKot(order, _printerPrefs.value, allowDuplicate, token)
        refreshLocalQueues()
        postBanner(outcome.message)
        return outcome
    }

    suspend fun printReceiptForOrder(order: CounterOrder, allowDuplicate: Boolean = false): PrintOutcome {
        val token = getIdTokenOrNull()
        val outcome = printerManager.printReceipt(order, _settings.value, _printerPrefs.value, allowDuplicate, token)
        refreshLocalQueues()
        postBanner(outcome.message)
        return outcome
    }

    fun reprintJob(job: PrintJobRecord): PrintOutcome {
        val outcome = printerManager.reprintJob(job)
        refreshLocalQueues()
        postBanner(outcome.message)
        return outcome
    }

    // ---- AI Chat ----

    suspend fun sendAiPrompt(userText: String) {
        val trimmed = userText.trim()
        if (trimmed.isBlank()) return
        val now = CounterLocalDb.nowIso()
        _chatMessages.update {
            it + ChatMessage(UUID.randomUUID().toString(), "user", trimmed, now)
        }

        val history = _chatMessages.value.map { it.role to it.content }
        val idToken = getIdTokenOrNull()
        val res = apiClient.sendPortalChat(trimmed, history, idToken)

        val assistantMsg = if (res.ok && !res.data.isNullOrBlank()) {
            ChatMessage(
                id = UUID.randomUUID().toString(),
                role = "assistant",
                content = res.data,
                timestampIso = CounterLocalDb.nowIso(),
                isOfflineFallback = false
            )
        } else {
            ChatMessage(
                id = UUID.randomUUID().toString(),
                role = "assistant",
                content = buildOfflineAiFallback(trimmed),
                timestampIso = CounterLocalDb.nowIso(),
                isOfflineFallback = true
            )
        }
        _chatMessages.update { it + assistantMsg }
    }

    private fun buildOfflineAiFallback(prompt: String): String {
        val p = prompt.lowercase()
        val activeOrders = _orders.value.count { it.status != OrderStatus.COMPLETED && it.status != OrderStatus.CANCELLED }
        val occupiedTables = _tables.value.count { it.status == "occupied" }
        val pendingOutbox = _outbox.value.count { it.status == "pending" }
        return when {
            "order" in p || "queue" in p ->
                "Offline snapshot: $activeOrders active orders in pipeline, $pendingOutbox queued sync changes. Live AI backend is currently unreachable."
            "table" in p ->
                "Offline snapshot: $occupiedTables of ${_tables.value.size} tables are currently occupied. You can transfer, reserve, or settle tables offline-first."
            "offer" in p || "deal" in p ->
                "Offline snapshot: ${_dailyOffers.value.count { it.active }} active daily offers loaded from cache."
            else ->
                "AI backend is temporarily offline. Local Counter status: $activeOrders active orders, $occupiedTables occupied tables, $pendingOutbox pending sync items."
        }
    }

    // ---- Sync Flush ----

    suspend fun flushOutboxPending(): SyncFlushResult {
        val db = firestore
        val idToken = getIdTokenOrNull()
        val pending = localDb.getPendingOutbox()
        var synced = 0
        var failed = 0

        pending.forEach { rec ->
            try {
                var syncedViaSql = false
                if (rec.entityType == "order" && !idToken.isNullOrBlank()) {
                    val sqlRes = if (rec.action == "upsert") {
                        apiClient.upsertSqlOrder(rec.entityId, rec.payloadJson, idToken)
                    } else {
                        apiClient.patchSqlOrder(rec.entityId, rec.payloadJson, idToken)
                    }
                    syncedViaSql = sqlRes.ok
                }

                var syncedViaFirestore = false
                if (db != null) {
                    val collection = when (rec.entityType) {
                        "order" -> "orders"
                        "table" -> "tables"
                        else -> rec.entityType + "s"
                    }
                    val map = jsonToMap(JSONObject(rec.payloadJson))
                    val fsRes = runCatching {
                        db.collection(collection).document(rec.entityId)
                            .set(map, SetOptions.merge())
                            .await()
                    }
                    syncedViaFirestore = fsRes.isSuccess
                    if (!syncedViaSql && fsRes.isFailure) {
                        throw fsRes.exceptionOrNull() ?: RuntimeException("Firestore sync failed")
                    }
                } else if (!syncedViaSql) {
                    throw RuntimeException("No reachable backend for sync")
                }

                if (syncedViaSql || syncedViaFirestore) {
                    localDb.markOutboxSynced(rec.id)
                    synced++
                }
            } catch (ex: Exception) {
                localDb.markOutboxFailed(rec.id, ex.message ?: "Sync error", rec.attempts)
                failed++
            }
        }
        if (synced > 0) {
            runCatching { refreshOrdersFromSql() }
        }
        refreshLocalQueues()
        return SyncFlushResult(synced, failed)
    }

    fun retryFailedSync() {
        localDb.retryFailedOutbox()
        refreshLocalQueues()
        CounterSyncWorker.enqueueNow(context)
    }

    fun refreshLocalQueues() {
        _outbox.value = localDb.getAllOutbox()
        _printJobs.value = localDb.getPrintJobs()
    }

    private suspend fun getIdTokenOrNull(): String? = runCatching {
        auth?.currentUser?.getIdToken(false)?.await()?.token
    }.getOrNull()

    private fun orderToJson(order: CounterOrder): JSONObject {
        val itemsArr = JSONArray().apply {
            order.items.forEach { item ->
                put(
                    JSONObject()
                        .put("key", item.key)
                        .put("menuItemId", item.menuItemId)
                        .put("name", item.name)
                        .put("variantName", item.variantName)
                        .put("unitPricePkr", item.unitPricePkr)
                        .put("quantity", item.quantity)
                        .put("note", item.note)
                )
            }
        }
        return JSONObject()
            .put("orderNumber", order.orderNumber)
            .put("orderType", order.orderType.wireValue)
            .put("status", order.status.wireValue)
            .put("items", itemsArr)
            .put("subtotalPkr", order.subtotalPkr)
            .put("deliveryFeePkr", order.deliveryFeePkr)
            .put("discountPkr", order.discountPkr)
            .put("totalPkr", order.totalPkr)
            .put("paid", order.paid)
            .put("paymentMethod", order.paymentMethod)
            .put("tableNumber", order.tableNumber ?: 0)
            .put("customerName", order.customerName)
            .put("customerPhone", order.customerPhone)
            .put("deliveryAddress", order.deliveryAddress)
            .put("assignedRider", order.assignedRider)
            .put("notes", order.notes)
            .put("createdAt", order.createdAtIso)
            .put("updatedAt", order.updatedAtIso)
            .put("source", order.source)
    }

    private fun jsonToMap(obj: JSONObject): Map<String, Any?> {
        val map = mutableMapOf<String, Any?>()
        obj.keys().forEach { key ->
            val v = obj.opt(key)
            map[key] = when (v) {
                is JSONObject -> jsonToMap(v)
                is JSONArray -> jsonArrayToList(v)
                JSONObject.NULL -> null
                else -> v
            }
        }
        return map
    }

    private fun jsonArrayToList(arr: JSONArray): List<Any?> {
        val list = mutableListOf<Any?>()
        for (i in 0 until arr.length()) {
            val v = arr.opt(i)
            list.add(
                when (v) {
                    is JSONObject -> jsonToMap(v)
                    is JSONArray -> jsonArrayToList(v)
                    JSONObject.NULL -> null
                    else -> v
                }
            )
        }
        return list
    }

    private fun seedOfflineFallbackIfEmpty() {
        if (_menuItems.value.isEmpty()) {
            _menuItems.value = listOf(
                MenuItem(
                    id = "mutton_karahi",
                    name = "Shanwari Mutton Karahi",
                    categoryName = "Karahi",
                    basePricePkr = 2200,
                    variants = listOf(
                        MenuVariant("half", "Half KG", 2200),
                        MenuVariant("full", "Full KG", 4200)
                    )
                ),
                MenuItem(
                    id = "chicken_karahi",
                    name = "Dera Chicken Karahi",
                    categoryName = "Karahi",
                    basePricePkr = 1400,
                    variants = listOf(
                        MenuVariant("half", "Half KG", 1400),
                        MenuVariant("full", "Full KG", 2600)
                    )
                ),
                MenuItem(
                    id = "seekh_kabab",
                    name = "Beef Seekh Kabab",
                    categoryName = "BBQ",
                    basePricePkr = 650,
                    variants = listOf(
                        MenuVariant("half_dz", "6 pcs", 650),
                        MenuVariant("full_dz", "12 pcs", 1250)
                    )
                ),
                MenuItem(
                    id = "roghni_naan",
                    name = "Roghni Naan",
                    categoryName = "Tandoor",
                    basePricePkr = 80
                ),
                MenuItem(
                    id = "mint_margarita",
                    name = "Mint Margarita",
                    categoryName = "Drinks",
                    basePricePkr = 250
                )
            )
        }
        if (_tables.value.isEmpty()) {
            _tables.value = (1..8).map { n ->
                RestaurantTable(
                    id = "table_$n",
                    number = n,
                    name = "Table $n",
                    capacity = if (n <= 4) 4 else 6,
                    status = if (n == 2) "reserved" else "free"
                )
            }
        }
    }
}
