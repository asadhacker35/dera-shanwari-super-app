package com.derashanwari.waiter

import android.app.Application
import com.derashanwari.waiter.data.preferences.WaiterPreferences
import com.derashanwari.waiter.data.repository.WaiterRepository
import com.derashanwari.waiter.sync.WaiterSyncWorker
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class WaiterApplication : Application() {
    lateinit var preferences: WaiterPreferences
        private set

    lateinit var repository: WaiterRepository
        private set

    override fun onCreate() {
        super.onCreate()
        ensureFirebaseInitialized()
        preferences = WaiterPreferences(this)
        repository = WaiterRepository(this)
        WaiterSyncWorker.schedulePeriodic(this)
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
