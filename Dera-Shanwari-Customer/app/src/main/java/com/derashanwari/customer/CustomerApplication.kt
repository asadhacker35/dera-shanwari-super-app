package com.derashanwari.customer

import android.app.Application
import com.derashanwari.customer.data.repository.CustomerRepository
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class CustomerApplication : Application() {

    lateinit var repository: CustomerRepository
        private set

    override fun onCreate() {
        super.onCreate()
        initFirebaseSafely()
        repository = CustomerRepository(this)
        repository.enqueueSyncWork()
    }

    private fun initFirebaseSafely() {
        if (FirebaseApp.getApps(this).isNotEmpty()) return
        runCatching {
            val options = FirebaseOptions.Builder()
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setStorageBucket(BuildConfig.FIREBASE_STORAGE_BUCKET)
                .setGcmSenderId(BuildConfig.FIREBASE_MESSAGING_SENDER_ID)
                .build()
            FirebaseApp.initializeApp(this, options)
        }
    }
}
