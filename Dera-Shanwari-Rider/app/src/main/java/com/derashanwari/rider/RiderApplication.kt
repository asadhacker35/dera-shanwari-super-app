package com.derashanwari.rider

import android.app.Application
import com.derashanwari.rider.data.repository.RiderRepository
import com.derashanwari.rider.sync.RiderSyncWorker

class RiderApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Initialize repository (Firebase + local SQLite cache) and periodic WorkManager sync.
        RiderRepository.getInstance(this)
        RiderSyncWorker.schedulePeriodic(this)
    }
}
