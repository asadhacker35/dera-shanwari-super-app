package com.derashanwari.admin.services

import android.content.Context
import com.derashanwari.admin.BuildConfig
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore

object FirebaseProvider {
    @Volatile
    private var initialized = false

    fun ensureInitialized(context: Context): FirebaseApp {
        if (!initialized) {
            synchronized(this) {
                if (!initialized) {
                    val existing = FirebaseApp.getApps(context)
                    if (existing.isEmpty()) {
                        val options = FirebaseOptions.Builder()
                            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                            .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                            .setApiKey(BuildConfig.FIREBASE_API_KEY)
                            .setStorageBucket("${BuildConfig.FIREBASE_PROJECT_ID}.firebasestorage.app")
                            .build()
                        FirebaseApp.initializeApp(context.applicationContext, options)
                    }
                    initialized = true
                }
            }
        }
        return FirebaseApp.getInstance()
    }

    fun auth(context: Context): FirebaseAuth {
        return FirebaseAuth.getInstance(ensureInitialized(context))
    }

    fun firestore(context: Context): FirebaseFirestore {
        val app = ensureInitialized(context)
        return FirebaseFirestore.getInstance(app, BuildConfig.FIRESTORE_DATABASE_ID)
    }

    fun isSuperAdmin(email: String?): Boolean {
        return !email.isNullOrBlank() &&
            email.trim().equals(BuildConfig.PRIMARY_OWNER_EMAIL, ignoreCase = true)
    }
}
