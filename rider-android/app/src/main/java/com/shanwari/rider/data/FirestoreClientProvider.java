package com.shanwari.rider.data;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.PersistentCacheSettings;

public final class FirestoreClientProvider {
    private static volatile FirebaseFirestore instance;

    private FirestoreClientProvider() {}

    @NonNull
    public static FirebaseApp ensureApp(@Nullable Context context) {
        if (context != null) {
            Context appCtx = context.getApplicationContext();
            if (FirebaseApp.getApps(appCtx).isEmpty()) {
                FirebaseApp initialized = null;
                try {
                    initialized = FirebaseApp.initializeApp(appCtx);
                } catch (Throwable ignored) {
                }
                if (initialized == null && FirebaseApp.getApps(appCtx).isEmpty()) {
                    FirebaseOptions options = new FirebaseOptions.Builder()
                            .setProjectId(FirebaseContract.FIREBASE_PROJECT_ID)
                            .setApplicationId(FirebaseContract.RIDER_ANDROID_APP_ID)
                            .setApiKey(FirebaseContract.FIREBASE_API_KEY)
                            .setGcmSenderId(FirebaseContract.FIREBASE_PROJECT_NUMBER)
                            .setStorageBucket(FirebaseContract.FIREBASE_STORAGE_BUCKET)
                            .build();
                    return FirebaseApp.initializeApp(appCtx, options);
                }
            }
        }
        return FirebaseApp.getInstance();
    }

    @NonNull
    public static FirebaseFirestore getDb() {
        return getDb(null);
    }

    @NonNull
    public static FirebaseFirestore getDb(@Nullable Context context) {
        if (instance == null) {
            synchronized (FirestoreClientProvider.class) {
                if (instance == null) {
                    FirebaseApp app = ensureApp(context);
                    FirebaseFirestore db = FirebaseFirestore.getInstance(
                            app,
                            FirebaseContract.FIRESTORE_DATABASE_ID
                    );
                    try {
                        FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                                .setLocalCacheSettings(PersistentCacheSettings.newBuilder().build())
                                .build();
                        db.setFirestoreSettings(settings);
                    } catch (Throwable ignored) {
                        // Settings already applied or persistence unavailable
                    }
                    instance = db;
                }
            }
        }
        return instance;
    }

    @NonNull
    public static FirebaseAuth getAuth() {
        return getAuth(null);
    }

    @NonNull
    public static FirebaseAuth getAuth(@Nullable Context context) {
        ensureApp(context);
        return FirebaseAuth.getInstance();
    }
}
