package com.shanwari.rider;

import com.shanwari.rider.data.FirebaseContract;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class FirebaseContractTest {

    @Test
    public void authoritativeIdentifiersMatchEcosystem() {
        assertEquals("com.shanwari.rider", FirebaseContract.PACKAGE_NAME);
        assertEquals("gen-lang-client-0720723059", FirebaseContract.FIREBASE_PROJECT_ID);
        assertEquals("1062585678016", FirebaseContract.FIREBASE_PROJECT_NUMBER);
        assertEquals(
                "ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693",
                FirebaseContract.FIRESTORE_DATABASE_ID
        );
        assertEquals(
                "1:1062585678016:android:7de6405131e483164a1525",
                FirebaseContract.RIDER_ANDROID_APP_ID
        );
        assertEquals(
                "1062585678016-avs4bdtvu58q64rqnbor32jhaa3f8p3e.apps.googleusercontent.com",
                FirebaseContract.OAUTH_WEB_CLIENT_ID
        );
    }
}
