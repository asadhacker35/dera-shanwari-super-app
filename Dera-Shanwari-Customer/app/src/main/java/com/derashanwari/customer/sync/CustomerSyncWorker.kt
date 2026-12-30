package com.derashanwari.customer.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.derashanwari.customer.CustomerApplication

class CustomerSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? CustomerApplication ?: return Result.failure()
        return try {
            app.repository.syncPendingOrders()
            app.repository.refreshOrderStatuses()
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }
}
