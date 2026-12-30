package com.derashanwari.waiter

import android.app.Application
import com.derashanwari.waiter.data.preferences.WaiterPreferences
import com.derashanwari.waiter.data.repository.WaiterRepository
import com.derashanwari.waiter.sync.WaiterSyncWorker

class WaiterApplication : Application() {
    lateinit var preferences: WaiterPreferences
        private set

    lateinit var repository: WaiterRepository
        private set

    override fun onCreate() {
        super.onCreate()
        preferences = WaiterPreferences(this)
        repository = WaiterRepository(this)
        WaiterSyncWorker.schedulePeriodic(this)
    }
}
