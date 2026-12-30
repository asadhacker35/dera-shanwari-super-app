package com.derashanwari.counter.ui.screens

import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountCircle
import androidx.compose.material.icons.rounded.PointOfSale
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.BuildConfig
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusError
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

@Composable
fun LoginScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val authError by repository.authError.collectAsState()
    val isChecking by repository.isCheckingAuth.collectAsState()

    val gso = remember {
        GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(BuildConfig.WEB_CLIENT_ID)
            .requestEmail()
            .build()
    }
    val googleSignInClient = remember { GoogleSignIn.getClient(context, gso) }

    val launcher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val task = GoogleSignIn.getSignedInAccountFromIntent(result.data)
            scope.launch {
                runCatching {
                    val account = task.getResult(ApiException::class.java)
                    val idToken = account.idToken
                    val email = account.email.orEmpty()
                    val displayName = account.displayName.orEmpty()

                    var uid = account.id ?: email
                    if (!idToken.isNullOrBlank()) {
                        val firebaseAuth = runCatching { FirebaseAuth.getInstance() }.getOrNull()
                        if (firebaseAuth != null) {
                            val credential = GoogleAuthProvider.getCredential(idToken, null)
                            val authResult = firebaseAuth.signInWithCredential(credential).await()
                            uid = authResult.user?.uid ?: uid
                        }
                    }
                    repository.verifyAuthorizedCounterAccount(uid, email, displayName)
                }.onFailure { ex ->
                    repository.verifyAuthorizedCounterAccount(
                        uid = "",
                        emailRaw = "",
                        displayName = ""
                    )
                }
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas)
            .padding(24.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(20.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(72.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(colors.accent),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.PointOfSale,
                    contentDescription = "Dera Counter POS",
                    tint = colors.onBrandPrimary,
                    modifier = Modifier.size(38.dp)
                )
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = "Dera Shanwari",
                    style = MaterialTheme.typography.displaySmall,
                    color = colors.textPrimary
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Counter & POS Terminal",
                    style = MaterialTheme.typography.bodyLarge,
                    color = colors.textSecondary
                )
            }

            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Icon(
                    imageVector = Icons.Rounded.Shield,
                    contentDescription = "RBAC Protected",
                    tint = colors.accent,
                    modifier = Modifier.size(24.dp)
                )
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = "Authorized Staff Access Only",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.textPrimary
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Sign in with your Google Workspace/personal account listed in Firestore authorizedEmails to unlock live orders, tables, and thermal printing.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.textSecondary
                )

                if (authError.isNotBlank()) {
                    Spacer(modifier = Modifier.height(14.dp))
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = StatusError.copy(alpha = 0.12f),
                        border = BorderStroke(1.dp, StatusError.copy(alpha = 0.4f))
                    ) {
                        Text(
                            text = authError,
                            modifier = Modifier.padding(12.dp),
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusError
                        )
                    }
                }

                Spacer(modifier = Modifier.height(18.dp))
                Button(
                    onClick = { launcher.launch(googleSignInClient.signInIntent) },
                    enabled = !isChecking,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = colors.onBrandPrimary
                    )
                ) {
                    if (isChecking) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            strokeWidth = 2.dp,
                            color = colors.onBrandPrimary
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                        Text("Verifying authorizedEmails…")
                    } else {
                        Icon(Icons.Rounded.AccountCircle, contentDescription = null)
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "Sign in with Google",
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            Text(
                text = "Backend: ${BuildConfig.FIREBASE_PROJECT_ID}\nRawBT Printer: ${BuildConfig.RAWBT_PACKAGE}",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
                textAlign = TextAlign.Center
            )
        }
    }
}
