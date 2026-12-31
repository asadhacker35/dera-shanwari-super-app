package com.derashanwari.counter

import android.app.Application
import com.derashanwari.counter.data.local.CounterLocalDb
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.network.ApiClient
import com.derashanwari.counter.printing.RawBtPrinterManager
import com.derashanwari.counter.sync.CounterSyncWorker
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class CounterApplication : Application() {
    lateinit var localDb: CounterLocalDb
        private set
    lateinit var apiClient: ApiClient
        private set
    lateinit var printerManager: RawBtPrinterManager
        private set
    lateinit var repository: CounterRepository
        private set

    override fun onCreate() {
        super.onCreate()
        ensureFirebaseInitialized()
        localDb = CounterLocalDb(this)
        apiClient = ApiClient(BuildConfig.API_BASE_URL)
        printerManager = RawBtPrinterManager(this, localDb, apiClient)
        repository = CounterRepository(this, localDb, apiClient, printerManager)
        CounterSyncWorker.schedulePeriodic(this)
    }

    private fun ensureFirebaseInitialized() {
        if (FirebaseApp.getApps(this).isNotEmpty()) return
        runCatching {
            val options = FirebaseOptions.Builder()
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setStorageBucket("${BuildConfig.FIREBASE_PROJECT_ID}.firebasestorage.app")
                .setGcmSenderId("1062585678016")
                .build()
            FirebaseApp.initializeApp(this, options)
        }
    }
}
