package com.derashanwari.admin.auth;

import android.content.Context;
import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.derashanwari.admin.BuildConfig;
import com.derashanwari.admin.firebase.Constants;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.tasks.Task;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;

import java.util.Locale;

public class SuperAdminAuthManager {

    private final FirebaseAuth firebaseAuth;
    private final GoogleSignInClient googleSignInClient;

    public SuperAdminAuthManager(@NonNull Context context) {
        this.firebaseAuth = FirebaseAuth.getInstance();
        GoogleSignInOptions.Builder gsoBuilder = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestEmail();
        String webClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID;
        if (webClientId != null && !webClientId.startsWith("REPLACE_WITH_")) {
            gsoBuilder.requestIdToken(webClientId);
        }
        this.googleSignInClient = GoogleSignIn.getClient(context, gsoBuilder.build());
    }

    public Intent getSignInIntent() {
        return googleSignInClient.getSignInIntent();
    }

    @Nullable
    public FirebaseUser getCurrentUser() {
        return firebaseAuth.getCurrentUser();
    }

    public boolean isAuthorizedSuperAdmin(@Nullable FirebaseUser user) {
        if (user == null || user.getEmail() == null) {
            return false;
        }
        String email = user.getEmail().trim().toLowerCase(Locale.US);
        return email.equals(Constants.MASTER_SUPER_ADMIN_EMAIL.toLowerCase(Locale.US));
    }

    public Task<com.google.firebase.auth.AuthResult> signInWithGoogleAccount(@NonNull GoogleSignInAccount account) {
        AuthCredential credential = GoogleAuthProvider.getCredential(account.getIdToken(), null);
        return firebaseAuth.signInWithCredential(credential);
    }

    public void signOut(@Nullable Runnable onComplete) {
        firebaseAuth.signOut();
        googleSignInClient.signOut().addOnCompleteListener(task -> {
            if (onComplete != null) {
                onComplete.run();
            }
        });
    }
}
