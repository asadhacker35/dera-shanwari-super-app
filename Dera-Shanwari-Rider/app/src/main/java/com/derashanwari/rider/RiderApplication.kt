package com.derashanwari.rider

import android.app.Application
import com.derashanwari.rider.data.repository.RiderRepository
import com.derashanwari.rider.sync.RiderSyncWorker
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class RiderApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        ensureFirebaseInitialized()
        // Initialize repository (Firebase + local SQLite cache) and periodic WorkManager sync.
        RiderRepository.getInstance(this)
        RiderSyncWorker.schedulePeriodic(this)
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
