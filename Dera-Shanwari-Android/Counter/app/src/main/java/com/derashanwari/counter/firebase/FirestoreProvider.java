package com.derashanwari.counter.firebase;

import com.google.firebase.FirebaseApp;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.PersistentCacheSettings;

public final class FirestoreProvider {
    private static volatile FirebaseFirestore instance;

    private FirestoreProvider() {}

    public static FirebaseFirestore getDb() {
        if (instance == null) {
            synchronized (FirestoreProvider.class) {
                if (instance == null) {
                    FirebaseFirestore db = FirebaseFirestore.getInstance(
                            FirebaseApp.getInstance(),
                            Constants.FIRESTORE_DATABASE_ID
                    );
                    FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                            .setLocalCacheSettings(PersistentCacheSettings.newBuilder().build())
                            .build();
                    db.setFirestoreSettings(settings);
                    instance = db;
                }
            }
        }
        return instance;
    }
}
