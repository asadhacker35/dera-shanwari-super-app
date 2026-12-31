package com.derashanwari.rider.data.repository

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.derashanwari.rider.BuildConfig
import com.derashanwari.rider.data.local.DeliveryAssignmentEntity
import com.derashanwari.rider.data.local.RiderLocalDb
import com.derashanwari.rider.data.model.AccentPreset
import com.derashanwari.rider.data.model.DeliveryStatus
import com.derashanwari.rider.data.model.RiderAuthState
import com.derashanwari.rider.data.model.RiderProfile
import com.derashanwari.rider.data.model.RiderUiState
import com.derashanwari.rider.data.model.SosAlertState
import com.derashanwari.rider.data.model.ThemeMode
import com.derashanwari.rider.sync.RiderSyncWorker
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Single source of truth for Rider authentication, approval gating,
 * own-orders-only Firestore sync, offline SQLite queue, GPS sharing, and SOS alerts.
 *
 * Security contract: ONLY sends operational `orderPatch` updates.
 */
class RiderRepository private constructor(private val appContext: Context) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val localDb = RiderLocalDb.getInstance(appContext)
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    private val _uiState = MutableStateFlow(
        RiderUiState(
            themeMode = loadSavedThemeMode(),
            accentPreset = loadSavedAccentPreset()
        )
    )
    val uiState: StateFlow<RiderUiState> = _uiState.asStateFlow()

    private var auth: FirebaseAuth? = null
    private var firestore: FirebaseFirestore? = null
    private var ordersListener: ListenerRegistration? = null
    private var activeUid: String? = null

    init {
        ensureFirebaseInitialized()
        restoreSessionAndQueue()
    }

    private fun ensureFirebaseInitialized() {
        try {
            val app = if (FirebaseApp.getApps(appContext).isEmpty()) {
                val options = FirebaseOptions.Builder()
                    .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                    .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                    .setApiKey(BuildConfig.FIREBASE_API_KEY)
                    .build()
                FirebaseApp.initializeApp(appContext, options)
            } else {
                FirebaseApp.getInstance()
            }
            auth = FirebaseAuth.getInstance(app)
            firestore = FirebaseFirestore.getInstance(app, BuildConfig.FIRESTORE_DATABASE_ID)
        } catch (t: Throwable) {
            _uiState.update {
                it.copy(
                    authState = RiderAuthState.Error(
                        "Firebase initialization failed: ${t.localizedMessage ?: "Unknown error"}"
                    )
                )
            }
        }
    }

    private fun restoreSessionAndQueue() {
        scope.launch {
            refreshPendingQueueState()
            val currentUser = auth?.currentUser
            if (currentUser == null) {
                _uiState.update { it.copy(authState = RiderAuthState.SignedOut) }
            } else {
                verifyRiderApproval(currentUser)
            }
        }
    }

    suspend fun signInWithGoogleIdToken(idToken: String): Result<Unit> = withContext(Dispatchers.IO) {
        val firebaseAuth = auth ?: return@withContext Result.failure(
            IllegalStateException("Firebase Auth is not ready.")
        )
        _uiState.update { it.copy(authState = RiderAuthState.Loading, errorMessage = null) }
        return@withContext try {
            val credential = GoogleAuthProvider.getCredential(idToken, null)
            val result = firebaseAuth.signInWithCredential(credential).await()
            val user = result.user ?: throw IllegalStateException("Google sign-in returned no user.")
            verifyRiderApproval(user)
            Result.success(Unit)
        } catch (t: Throwable) {
            val message = t.localizedMessage ?: "Google Sign-In failed."
            _uiState.update {
                it.copy(
                    authState = RiderAuthState.SignedOut,
                    errorMessage = message
                )
            }
            Result.failure(t)
        }
    }

    fun reportAuthError(message: String) {
        _uiState.update {
            it.copy(
                authState = RiderAuthState.SignedOut,
                errorMessage = message
            )
        }
    }

    suspend fun recheckApproval() = withContext(Dispatchers.IO) {
        val user = auth?.currentUser
        if (user == null) {
            _uiState.update { it.copy(authState = RiderAuthState.SignedOut) }
        } else {
            _uiState.update { it.copy(authState = RiderAuthState.Loading, errorMessage = null) }
            verifyRiderApproval(user)
        }
    }

    private suspend fun verifyRiderApproval(user: FirebaseUser) {
        val db = firestore ?: return
        val email = (user.email ?: "").trim().lowercase()
        val uid = user.uid
        activeUid = uid

        // Load cached own orders immediately for offline resilience.
        val cachedOrders = localDb.getAssignmentsForRider(uid)
        if (cachedOrders.isNotEmpty()) {
            _uiState.update { it.copy(assignments = cachedOrders) }
        }

        val isOwnerEmail = email.isNotEmpty() &&
            email.equals(BuildConfig.PRIMARY_OWNER_EMAIL.trim(), ignoreCase = true)

        var authorizedByEmailDoc = false
        var approvedByRiderDoc = false
        var riderDoc: DocumentSnapshot? = null

        try {
            if (email.isNotEmpty()) {
                val authEmailSnap = db.collection("authorizedEmails")
                    .document(email)
                    .get()
                    .await()
                if (authEmailSnap.exists()) {
                    val role = authEmailSnap.getString("role")?.lowercase() ?: ""
                    val active = authEmailSnap.getBoolean("active") ?: true
                    authorizedByEmailDoc = active && (
                        role == "rider" || role == "admin" || role == "owner" || role == "driver"
                    )
                }
            }

            val riderSnap = db.collection("riders").document(uid).get().await()
            if (riderSnap.exists()) {
                riderDoc = riderSnap
                val status = riderSnap.getString("status")?.lowercase() ?: ""
                val approvedFlag = riderSnap.getBoolean("approved") ?: false
                val isActive = riderSnap.getBoolean("active") ?: true
                approvedByRiderDoc = isActive && (
                    approvedFlag || status == "approved" || status == "active"
                )
            }
        } catch (t: Throwable) {
            if (!isNetworkAvailable() && cachedOrders.isNotEmpty()) {
                val fallbackProfile = RiderProfile(
                    uid = uid,
                    email = email,
                    displayName = user.displayName ?: "Rider",
                    isApproved = true,
                    isOnline = prefs.getBoolean(KEY_LAST_ONLINE, false),
                    isGpsSharing = prefs.getBoolean(KEY_LAST_GPS_SHARING, false)
                )
                _uiState.update {
                    it.copy(
                        authState = RiderAuthState.Approved(fallbackProfile),
                        isOfflineBannerVisible = true,
                        statusMessage = "Offline mode: showing cached deliveries"
                    )
                }
                return
            }
            _uiState.update {
                it.copy(
                    authState = RiderAuthState.PendingApproval(
                        email = email,
                        uid = uid,
                        reason = "Unable to verify rider approval right now (${t.localizedMessage ?: "network error"})."
                    )
                )
            }
            return
        }

        val isApproved = isOwnerEmail || authorizedByEmailDoc || approvedByRiderDoc
        if (!isApproved) {
            detachOrdersListener()
            _uiState.update {
                it.copy(
                    authState = RiderAuthState.PendingApproval(
                        email = email,
                        uid = uid,
                        reason = "Your account is signed in, but not yet approved by admin in authorizedEmails or riders/$uid."
                    ),
                    assignments = emptyList()
                )
            }
            return
        }

        val profile = RiderProfile(
            uid = uid,
            email = email,
            displayName = riderDoc?.getString("name")
                ?: riderDoc?.getString("displayName")
                ?: user.displayName
                ?: "Dera Rider",
            phone = riderDoc?.getString("phone") ?: "",
            vehicleLabel = riderDoc?.getString("vehicle") ?: "Bike",
            isApproved = true,
            isOnline = riderDoc?.getBoolean("isOnline") ?: prefs.getBoolean(KEY_LAST_ONLINE, false),
            isGpsSharing = riderDoc?.getBoolean("isGpsSharing") ?: prefs.getBoolean(KEY_LAST_GPS_SHARING, false),
            lastLat = riderDoc?.getDouble("lat"),
            lastLng = riderDoc?.getDouble("lng"),
            lastLocationAtMs = riderDoc?.getLong("locationUpdatedAtMs")
        )

        _uiState.update {
            it.copy(
                authState = RiderAuthState.Approved(profile),
                isOfflineBannerVisible = !isNetworkAvailable(),
                errorMessage = null
            )
        }

        attachOwnOrdersListener(uid)
        RiderSyncWorker.enqueueImmediate(appContext)
    }

    private fun attachOwnOrdersListener(currentUid: String) {
        detachOrdersListener()
        val db = firestore ?: return

        // Own-orders-only listener scoped strictly to riderId == currentUid
        ordersListener = db.collection("orders")
            .whereEqualTo("riderId", currentUid)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    _uiState.update {
                        it.copy(
                            isOfflineBannerVisible = !isNetworkAvailable(),
                            errorMessage = "Live dispatch sync paused: ${error.localizedMessage ?: "retrying"}"
                        )
                    }
                    return@addSnapshotListener
                }
                if (snapshot == null) return@addSnapshotListener

                scope.launch {
                    val mapped = snapshot.documents
                        .filter { doc -> doc.getString("riderId") == currentUid }
                        .mapNotNull { doc -> doc.toDeliveryAssignment(currentUid) }

                    val pendingOrderIds = localDb.getPendingEvents()
                        .filter { it.eventType == RiderLocalDb.EVENT_ORDER_STATUS }
                        .map { it.orderId }
                        .toSet()

                    val toPersist = mapped.filter { it.orderId !in pendingOrderIds }
                    localDb.upsertAssignments(toPersist)
                    localDb.deleteAssignmentsNotIn(
                        riderId = currentUid,
                        keepOrderIds = mapped.map { it.orderId }.toSet()
                    )

                    val refreshed = localDb.getAssignmentsForRider(currentUid)
                    _uiState.update {
                        it.copy(
                            assignments = refreshed,
                            isOfflineBannerVisible = false,
                            lastSyncedAtMs = System.currentTimeMillis()
                        )
                    }
                }
            }
    }

    private fun detachOrdersListener() {
        ordersListener?.remove()
        ordersListener = null
    }

    fun updateDutyOnline(isOnline: Boolean) {
        val current = _uiState.value.riderProfile ?: return
        prefs.edit().putBoolean(KEY_LAST_ONLINE, isOnline).apply()

        _uiState.update { state ->
            val updated = current.copy(isOnline = isOnline)
            state.copy(
                authState = RiderAuthState.Approved(updated),
                statusMessage = if (isOnline) "You are now Online for deliveries" else "You are now Offline"
            )
        }

        scope.launch {
            val payload = JSONObject().apply {
                put("riderId", current.uid)
                put("isOnline", isOnline)
                put("updatedAtMs", System.currentTimeMillis())
            }
            if (isNetworkAvailable()) {
                try {
                    pushRiderDutyUpdate(current.uid, isOnline)
                } catch (_: Throwable) {
                    enqueueAndSchedule(RiderLocalDb.EVENT_RIDER_DUTY, current.uid, payload)
                }
            } else {
                enqueueAndSchedule(RiderLocalDb.EVENT_RIDER_DUTY, current.uid, payload)
            }
        }
    }

    fun advanceOrderStatus(orderId: String, targetStatus: DeliveryStatus) {
        val current = _uiState.value.riderProfile ?: return
        val existing = localDb.getAssignmentById(orderId) ?: return
        if (existing.riderId != current.uid) {
            _uiState.update { it.copy(errorMessage = "You can only update your own assigned orders.") }
            return
        }

        val nowMs = System.currentTimeMillis()
        val acceptedAt = if (targetStatus == DeliveryStatus.ACCEPTED) nowMs else existing.acceptedAtMs
        val pickedUpAt = if (targetStatus == DeliveryStatus.PICKED_UP) nowMs else existing.pickedUpAtMs
        val deliveredAt = if (targetStatus == DeliveryStatus.DELIVERED) nowMs else existing.deliveredAtMs

        localDb.updateAssignmentStatus(
            orderId = orderId,
            newStatus = targetStatus.wireValue,
            updatedAtMs = nowMs,
            acceptedAtMs = acceptedAt,
            pickedUpAtMs = pickedUpAt,
            deliveredAtMs = deliveredAt,
            pendingSync = true
        )

        _uiState.update {
            it.copy(
                assignments = localDb.getAssignmentsForRider(current.uid),
                statusMessage = "Order ${existing.orderNumber} marked ${targetStatus.label}"
            )
        }

        scope.launch {
            // Operational orderPatch ONLY — strictly omits all financial fields
            val orderPatch = JSONObject().apply {
                put("orderId", orderId)
                put("riderId", current.uid)
                put("status", targetStatus.wireValue)
                put("updatedAtMs", nowMs)
                acceptedAt?.let { put("acceptedAtMs", it) }
                pickedUpAt?.let { put("pickedUpAtMs", it) }
                deliveredAt?.let { put("deliveredAtMs", it) }
            }

            if (isNetworkAvailable()) {
                try {
                    pushOperationalOrderPatch(orderId, current.uid, targetStatus.wireValue, nowMs, acceptedAt, pickedUpAt, deliveredAt)
                    localDb.markAssignmentSynced(orderId)
                    _uiState.update {
                        it.copy(
                            assignments = localDb.getAssignmentsForRider(current.uid),
                            lastSyncedAtMs = System.currentTimeMillis(),
                            isOfflineBannerVisible = false
                        )
                    }
                } catch (_: Throwable) {
                    enqueueAndSchedule(RiderLocalDb.EVENT_ORDER_STATUS, orderId, orderPatch)
                }
            } else {
                enqueueAndSchedule(RiderLocalDb.EVENT_ORDER_STATUS, orderId, orderPatch)
            }
        }
    }

    fun setGpsSharingEnabled(enabled: Boolean) {
        val current = _uiState.value.riderProfile ?: return
        prefs.edit().putBoolean(KEY_LAST_GPS_SHARING, enabled).apply()

        _uiState.update {
            it.copy(
                authState = RiderAuthState.Approved(current.copy(isGpsSharing = enabled)),
                statusMessage = if (enabled) "Live GPS sharing enabled" else "Live GPS sharing paused"
            )
        }

        scope.launch {
            try {
                firestore?.collection("riders")?.document(current.uid)?.set(
                    mapOf(
                        "isGpsSharing" to enabled,
                        "locationUpdatedAtMs" to System.currentTimeMillis()
                    ),
                    SetOptions.merge()
                )?.await()
            } catch (_: Throwable) {
                // Keep local toggle responsive even offline
            }
        }
    }

    fun pushLocationSample(lat: Double, lng: Double, accuracyMeters: Float? = null) {
        val current = _uiState.value.riderProfile ?: return
        val nowMs = System.currentTimeMillis()

        _uiState.update {
            val updated = current.copy(lastLat = lat, lastLng = lng, lastLocationAtMs = nowMs)
            it.copy(authState = RiderAuthState.Approved(updated))
        }

        scope.launch {
            val payload = JSONObject().apply {
                put("riderId", current.uid)
                put("lat", lat)
                put("lng", lng)
                accuracyMeters?.let { put("accuracy", it.toDouble()) }
                put("updatedAtMs", nowMs)
            }
            if (isNetworkAvailable()) {
                try {
                    pushRiderLocation(current.uid, lat, lng, accuracyMeters, nowMs)
                } catch (_: Throwable) {
                    enqueueAndSchedule(RiderLocalDb.EVENT_LOCATION_UPDATE, current.uid, payload)
                }
            } else {
                enqueueAndSchedule(RiderLocalDb.EVENT_LOCATION_UPDATE, current.uid, payload)
            }
        }
    }

    fun sendSosAlert(note: String = "Rider requested immediate assistance") {
        val current = _uiState.value.riderProfile ?: return
        val nowMs = System.currentTimeMillis()
        _uiState.update {
            it.copy(
                sosState = it.sosState.copy(
                    isSending = true,
                    statusMessage = "Sending SOS alert..."
                )
            )
        }

        scope.launch {
            val payload = JSONObject().apply {
                put("riderId", current.uid)
                put("riderName", current.displayName)
                put("phone", current.phone)
                put("note", note)
                current.lastLat?.let { put("lat", it) }
                current.lastLng?.let { put("lng", it) }
                put("createdAtMs", nowMs)
            }

            if (isNetworkAvailable()) {
                try {
                    pushSosAlert(current, note, nowMs)
                    _uiState.update {
                        it.copy(
                            sosState = SosAlertState(
                                isActive = true,
                                isSending = false,
                                lastSentAtMs = nowMs,
                                statusMessage = "SOS alert delivered to dispatch."
                            ),
                            statusMessage = "Emergency SOS sent!"
                        )
                    }
                } catch (t: Throwable) {
                    enqueueAndSchedule(RiderLocalDb.EVENT_SOS_ALERT, current.uid, payload)
                    _uiState.update {
                        it.copy(
                            sosState = SosAlertState(
                                isActive = true,
                                isSending = false,
                                lastSentAtMs = nowMs,
                                statusMessage = "Offline — SOS queued for immediate retry."
                            ),
                            errorMessage = "SOS queued: ${t.localizedMessage ?: "network error"}"
                        )
                    }
                }
            } else {
                enqueueAndSchedule(RiderLocalDb.EVENT_SOS_ALERT, current.uid, payload)
                _uiState.update {
                    it.copy(
                        sosState = SosAlertState(
                            isActive = true,
                            isSending = false,
                            lastSentAtMs = nowMs,
                            statusMessage = "Offline — SOS queued and will auto-send when online."
                        )
                    )
                }
            }
        }
    }

    fun clearSosState() {
        _uiState.update {
            it.copy(sosState = SosAlertState())
        }
    }

    suspend fun flushPendingQueue(): Result<Int> = withContext(Dispatchers.IO) {
        if (!isNetworkAvailable()) {
            _uiState.update { it.copy(isOfflineBannerVisible = true) }
            return@withContext Result.failure(IllegalStateException("No network connection."))
        }

        val pending = localDb.getPendingEvents()
        if (pending.isEmpty()) {
            refreshPendingQueueState()
            return@withContext Result.success(0)
        }

        _uiState.update { it.copy(isSyncing = true, isOfflineBannerVisible = false) }
        var syncedCount = 0
        var lastError: Throwable? = null

        for (event in pending) {
            try {
                val json = JSONObject(event.payloadJson)
                when (event.eventType) {
                    RiderLocalDb.EVENT_ORDER_STATUS -> {
                        val orderId = json.getString("orderId")
                        val riderId = json.getString("riderId")
                        val status = json.getString("status")
                        val updatedAtMs = json.optLong("updatedAtMs", System.currentTimeMillis())
                        val acceptedAt = if (json.has("acceptedAtMs")) json.optLong("acceptedAtMs") else null
                        val pickedUpAt = if (json.has("pickedUpAtMs")) json.optLong("pickedUpAtMs") else null
                        val deliveredAt = if (json.has("deliveredAtMs")) json.optLong("deliveredAtMs") else null
                        pushOperationalOrderPatch(orderId, riderId, status, updatedAtMs, acceptedAt, pickedUpAt, deliveredAt)
                        localDb.markAssignmentSynced(orderId)
                    }
                    RiderLocalDb.EVENT_RIDER_DUTY -> {
                        pushRiderDutyUpdate(
                            riderId = json.getString("riderId"),
                            isOnline = json.optBoolean("isOnline", false)
                        )
                    }
                    RiderLocalDb.EVENT_LOCATION_UPDATE -> {
                        pushRiderLocation(
                            riderId = json.getString("riderId"),
                            lat = json.getDouble("lat"),
                            lng = json.getDouble("lng"),
                            accuracy = if (json.has("accuracy")) json.optDouble("accuracy").toFloat() else null,
                            updatedAtMs = json.optLong("updatedAtMs", System.currentTimeMillis())
                        )
                    }
                    RiderLocalDb.EVENT_SOS_ALERT -> {
                        val profile = _uiState.value.riderProfile
                        val riderId = json.optString("riderId", profile?.uid ?: "")
                        pushSosAlertRaw(
                            riderId = riderId,
                            riderName = json.optString("riderName", profile?.displayName ?: "Rider"),
                            phone = json.optString("phone", profile?.phone ?: ""),
                            note = json.optString("note", "Rider SOS"),
                            lat = if (json.has("lat")) json.optDouble("lat") else null,
                            lng = if (json.has("lng")) json.optDouble("lng") else null,
                            createdAtMs = json.optLong("createdAtMs", System.currentTimeMillis())
                        )
                    }
                }
                localDb.deleteSyncEvent(event.id)
                syncedCount++
            } catch (t: Throwable) {
                lastError = t
                localDb.recordSyncFailure(event.id, t.localizedMessage ?: "Sync error")
            }
        }

        val uid = activeUid
        _uiState.update { state ->
            state.copy(
                isSyncing = false,
                assignments = if (uid != null) localDb.getAssignmentsForRider(uid) else state.assignments,
                pendingEvents = localDb.getPendingEvents(),
                lastSyncedAtMs = if (syncedCount > 0) System.currentTimeMillis() else state.lastSyncedAtMs,
                statusMessage = if (syncedCount > 0) "Synced $syncedCount queued update(s)" else state.statusMessage
            )
        }

        return@withContext if (lastError == null) {
            Result.success(syncedCount)
        } else {
            Result.failure(lastError)
        }
    }

    fun triggerManualSync() {
        scope.launch {
            flushPendingQueue()
        }
    }

    fun setThemeMode(mode: ThemeMode) {
        prefs.edit().putString(KEY_THEME_MODE, mode.name).apply()
        _uiState.update { it.copy(themeMode = mode) }
    }

    fun setAccentPreset(accent: AccentPreset) {
        prefs.edit().putString(KEY_ACCENT_PRESET, accent.name).apply()
        _uiState.update { it.copy(accentPreset = accent) }
    }

    fun clearBannerMessages() {
        _uiState.update { it.copy(statusMessage = null, errorMessage = null) }
    }

    fun signOut() {
        detachOrdersListener()
        activeUid = null
        auth?.signOut()
        localDb.clearAll()
        prefs.edit()
            .putBoolean(KEY_LAST_ONLINE, false)
            .putBoolean(KEY_LAST_GPS_SHARING, false)
            .apply()
        _uiState.update {
            RiderUiState(
                authState = RiderAuthState.SignedOut,
                themeMode = it.themeMode,
                accentPreset = it.accentPreset
            )
        }
    }

    private suspend fun pushOperationalOrderPatch(
        orderId: String,
        riderId: String,
        status: String,
        updatedAtMs: Long,
        acceptedAtMs: Long?,
        pickedUpAtMs: Long?,
        deliveredAtMs: Long?
    ) {
        val db = firestore ?: throw IllegalStateException("Firestore unavailable")
        val orderPatch = hashMapOf<String, Any>(
            "status" to status,
            "riderId" to riderId,
            "updatedAtMs" to updatedAtMs
        )
        acceptedAtMs?.let { orderPatch["acceptedAtMs"] = it }
        pickedUpAtMs?.let { orderPatch["pickedUpAtMs"] = it }
        deliveredAtMs?.let { orderPatch["deliveredAtMs"] = it }

        db.collection("orders")
            .document(orderId)
            .set(orderPatch, SetOptions.merge())
            .await()

        // Best-effort notification to the unified backend SQL rider-assignments endpoint (zero financial fields)
        postBackendJson(
            path = "/api/sql/rider-assignments/$orderId",
            body = JSONObject().apply {
                put("status", status)
                put("orderPatch", JSONObject(orderPatch as Map<*, *>))
            },
            method = "PATCH"
        )
    }

    private suspend fun pushRiderDutyUpdate(riderId: String, isOnline: Boolean) {
        val db = firestore ?: throw IllegalStateException("Firestore unavailable")
        db.collection("riders")
            .document(riderId)
            .set(
                mapOf(
                    "isOnline" to isOnline,
                    "updatedAtMs" to System.currentTimeMillis()
                ),
                SetOptions.merge()
            )
            .await()
    }

    private suspend fun pushRiderLocation(
        riderId: String,
        lat: Double,
        lng: Double,
        accuracy: Float?,
        updatedAtMs: Long
    ) {
        val db = firestore ?: throw IllegalStateException("Firestore unavailable")
        val data = hashMapOf<String, Any>(
            "lat" to lat,
            "lng" to lng,
            "locationUpdatedAtMs" to updatedAtMs,
            "isGpsSharing" to true
        )
        accuracy?.let { data["accuracyMeters"] = it.toDouble() }
        db.collection("riders")
            .document(riderId)
            .set(data, SetOptions.merge())
            .await()
    }

    private suspend fun pushSosAlert(profile: RiderProfile, note: String, createdAtMs: Long) {
        pushSosAlertRaw(
            riderId = profile.uid,
            riderName = profile.displayName,
            phone = profile.phone,
            note = note,
            lat = profile.lastLat,
            lng = profile.lastLng,
            createdAtMs = createdAtMs
        )
    }

    private suspend fun pushSosAlertRaw(
        riderId: String,
        riderName: String,
        phone: String,
        note: String,
        lat: Double?,
        lng: Double?,
        createdAtMs: Long
    ) {
        val db = firestore ?: throw IllegalStateException("Firestore unavailable")
        val alert = hashMapOf<String, Any>(
            "riderId" to riderId,
            "riderName" to riderName,
            "phone" to phone,
            "note" to note,
            "status" to "open",
            "createdAtMs" to createdAtMs
        )
        lat?.let { alert["lat"] = it }
        lng?.let { alert["lng"] = it }
        db.collection("sosAlerts").add(alert).await()

        postBackendJson(
            path = "/api/rider/sos",
            body = JSONObject(alert as Map<*, *>)
        )
    }

    private suspend fun postBackendJson(path: String, body: JSONObject, method: String = "POST") {
        try {
            val token = auth?.currentUser?.getIdToken(false)?.await()?.token ?: return
            val request = Request.Builder()
                .url("${BuildConfig.API_BASE_URL.trimEnd('/')}$path")
                .header("Authorization", "Bearer $token")
                .method(method, body.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            httpClient.newCall(request).execute().use { /* best-effort mirror */ }
        } catch (_: Throwable) {
            // Firestore direct write is the authoritative channel.
        }
    }

    private fun enqueueAndSchedule(eventType: String, orderId: String, payload: JSONObject) {
        localDb.enqueueEvent(eventType, orderId, payload.toString())
        refreshPendingQueueState()
        _uiState.update { it.copy(isOfflineBannerVisible = !isNetworkAvailable()) }
        RiderSyncWorker.enqueueImmediate(appContext)
    }

    private fun refreshPendingQueueState() {
        _uiState.update { it.copy(pendingEvents = localDb.getPendingEvents()) }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun DocumentSnapshot.toDeliveryAssignment(currentUid: String): DeliveryAssignmentEntity? {
        val orderRiderId = getString("riderId") ?: return null
        if (orderRiderId != currentUid) return null

        val itemsList = (get("items") as? List<*>) ?: emptyList<Any>()
        val summary = itemsList.mapNotNull { entry ->
            when (entry) {
                is Map<*, *> -> {
                    val qty = (entry["quantity"] as? Number)?.toInt() ?: 1
                    val name = entry["name"]?.toString()?.trim().orEmpty()
                    if (name.isNotEmpty()) "${qty}x $name" else null
                }
                else -> entry?.toString()?.takeIf { it.isNotBlank() }
            }
        }.take(4).joinToString(", ").ifBlank { getString("itemSummary") ?: "Delivery order" }

        val orderNum = getString("orderNumber")
            ?: getString("shortId")
            ?: "#${id.takeLast(5).uppercase()}"

        val now = System.currentTimeMillis()
        return DeliveryAssignmentEntity(
            orderId = id,
            orderNumber = orderNum,
            riderId = currentUid,
            customerName = getString("customerName") ?: "Customer",
            customerPhone = getString("customerPhone") ?: "",
            deliveryAddress = getString("deliveryAddress")
                ?: getString("address")
                ?: "Address not provided",
            deliveryLat = getDouble("deliveryLat") ?: getDouble("lat"),
            deliveryLng = getDouble("deliveryLng") ?: getDouble("lng"),
            itemSummary = summary,
            itemCount = if (itemsList.isNotEmpty()) itemsList.size else (getLong("itemCount")?.toInt() ?: 1),
            instructions = getString("instructions") ?: getString("notes") ?: "",
            status = getString("status") ?: DeliveryStatus.ASSIGNED.wireValue,
            assignedAtMs = getLong("assignedAtMs") ?: getLong("createdAtMs") ?: now,
            updatedAtMs = getLong("updatedAtMs") ?: now,
            acceptedAtMs = getLong("acceptedAtMs"),
            pickedUpAtMs = getLong("pickedUpAtMs"),
            deliveredAtMs = getLong("deliveredAtMs"),
            isPendingSync = false
        )
    }

    private fun loadSavedThemeMode(): ThemeMode {
        val raw = prefs.getString(KEY_THEME_MODE, ThemeMode.DARK.name)
        return ThemeMode.entries.firstOrNull { it.name == raw } ?: ThemeMode.DARK
    }

    private fun loadSavedAccentPreset(): AccentPreset {
        val raw = prefs.getString(KEY_ACCENT_PRESET, AccentPreset.EMBER.name)
        return AccentPreset.entries.firstOrNull { it.name == raw } ?: AccentPreset.EMBER
    }

    companion object {
        private const val PREFS_NAME = "dera_rider_prefs"
        private const val KEY_THEME_MODE = "theme_mode"
        private const val KEY_ACCENT_PRESET = "accent_preset"
        private const val KEY_LAST_ONLINE = "last_online"
        private const val KEY_LAST_GPS_SHARING = "last_gps_sharing"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        @Volatile
        private var instance: RiderRepository? = null

        fun getInstance(context: Context): RiderRepository {
            return instance ?: synchronized(this) {
                instance ?: RiderRepository(context.applicationContext).also { instance = it }
            }
        }
    }
}
