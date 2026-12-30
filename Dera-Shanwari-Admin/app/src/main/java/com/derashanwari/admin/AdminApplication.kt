package com.derashanwari.admin

import android.app.Application
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.derashanwari.admin.data.local.AdminLocalDb
import com.derashanwari.admin.data.models.SyncStatus
import com.derashanwari.admin.repositories.AdminRepository
import com.derashanwari.admin.repositories.MenuRepository
import com.derashanwari.admin.repositories.OfferRepository
import com.derashanwari.admin.repositories.OrderRepository
import com.derashanwari.admin.services.FirebaseProvider
import com.derashanwari.admin.services.ThemePreferences
import com.derashanwari.admin.sync.AdminSyncWorker
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.TimeUnit

class AdminApplication : Application() {
    lateinit var localDb: AdminLocalDb
        private set
    lateinit var themePreferences: ThemePreferences
        private set
    lateinit var orderRepository: OrderRepository
        private set
    lateinit var menuRepository: MenuRepository
        private set
    lateinit var offerRepository: OfferRepository
        private set
    lateinit var adminRepository: AdminRepository
        private set

    private val _syncStatus = MutableStateFlow(SyncStatus())
    val syncStatus: StateFlow<SyncStatus> = _syncStatus.asStateFlow()

    override fun onCreate() {
        super.onCreate()
        FirebaseProvider.ensureInitialized(this)
        localDb = AdminLocalDb(this)
        themePreferences = ThemePreferences(this)
        orderRepository = OrderRepository(this, localDb)
        menuRepository = MenuRepository(this)
        offerRepository = OfferRepository(this, localDb)
        adminRepository = AdminRepository(this, localDb)
        schedulePeriodicSync()
    }

    fun markSyncing() {
        _syncStatus.value = _syncStatus.value.copy(
            state = "Syncing...",
            pendingQueueCount = localDb.pendingSyncCount(),
            lastError = null
        )
    }

    fun markSynced() {
        _syncStatus.value = SyncStatus(
            lastSyncMs = System.currentTimeMillis(),
            state = "Healthy",
            pendingQueueCount = localDb.pendingSyncCount(),
            lastError = null
        )
    }

    fun markSyncError(message: String) {
        _syncStatus.value = _syncStatus.value.copy(
            state = "Error",
            pendingQueueCount = localDb.pendingSyncCount(),
            lastError = message
        )
    }

    private fun schedulePeriodicSync() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val request = PeriodicWorkRequestBuilder<AdminSyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()

        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            AdminSyncWorker.WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
    }
}
