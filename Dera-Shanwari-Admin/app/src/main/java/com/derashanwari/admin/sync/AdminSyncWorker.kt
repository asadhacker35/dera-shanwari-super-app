package com.derashanwari.admin.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.derashanwari.admin.AdminApplication
import com.derashanwari.admin.services.FirebaseProvider
import kotlinx.coroutines.tasks.await

class AdminSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? AdminApplication ?: return Result.failure()
        return try {
            val token = runCatching {
                FirebaseProvider.auth(applicationContext).currentUser?.getIdToken(false)?.await()?.token
            }.getOrNull()

            app.orderRepository.fetchOrders(idToken = token)
            app.offerRepository.fetchOffers()
            app.menuRepository.fetchMenu()
            app.adminRepository.fetchStaff()
            app.markSynced()
            Result.success()
        } catch (e: Exception) {
            app.markSyncError(e.message ?: "Background sync failed")
            Result.retry()
        }
    }

    companion object {
        const val WORK_NAME = "dera_shanwari_admin_periodic_sync"
    }
}
