package com.derashanwari.rider

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeliveryDining
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.derashanwari.rider.data.model.RiderAuthState
import com.derashanwari.rider.data.repository.RiderRepository
import com.derashanwari.rider.ui.screens.DeliveriesScreen
import com.derashanwari.rider.ui.screens.HistoryScreen
import com.derashanwari.rider.ui.screens.LocationSosScreen
import com.derashanwari.rider.ui.screens.LoginScreen
import com.derashanwari.rider.ui.screens.SettingsScreen
import com.derashanwari.rider.ui.theme.DeraShanwariRiderTheme

private sealed class RiderRoute(
    val route: String,
    val label: String,
    val icon: ImageVector
) {
    data object Deliveries : RiderRoute("deliveries", "Deliveries", Icons.Rounded.DeliveryDining)
    data object History : RiderRoute("history", "History", Icons.Rounded.History)
    data object LocationSos : RiderRoute("location_sos", "GPS & SOS", Icons.Rounded.LocationOn)
    data object Settings : RiderRoute("settings", "Settings", Icons.Rounded.Settings)
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repository = RiderRepository.getInstance(applicationContext)

        setContent {
            val uiState by repository.uiState.collectAsStateWithLifecycle()

            DeraShanwariRiderTheme(
                themeMode = uiState.themeMode,
                accentPreset = uiState.accentPreset
            ) {
                when (uiState.authState) {
                    is RiderAuthState.Approved -> {
                        RiderMainShell(
                            repository = repository,
                            uiState = uiState
                        )
                    }
                    else -> {
                        LoginScreen(
                            authState = uiState.authState,
                            errorMessage = uiState.errorMessage,
                            onGoogleIdToken = { token -> repository.signInWithGoogleIdToken(token) },
                            onAuthError = { msg -> repository.reportAuthError(msg) },
                            onRecheckApproval = { repository.recheckApproval() },
                            onSignOut = { repository.signOut() }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RiderMainShell(
    repository: RiderRepository,
    uiState: com.derashanwari.rider.data.model.RiderUiState
) {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route ?: RiderRoute.Deliveries.route
    val snackbarHostState = remember { SnackbarHostState() }

    val items = remember {
        listOf(
            RiderRoute.Deliveries,
            RiderRoute.History,
            RiderRoute.LocationSos,
            RiderRoute.Settings
        )
    }

    LaunchedEffect(uiState.statusMessage, uiState.errorMessage) {
        val message = uiState.errorMessage ?: uiState.statusMessage
        if (!message.isNullOrBlank()) {
            snackbarHostState.showSnackbar(message)
            repository.clearBannerMessages()
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        bottomBar = {
            NavigationBar(
                containerColor = MaterialTheme.colorScheme.surface
            ) {
                items.forEach { dest ->
                    val selected = currentRoute == dest.route
                    NavigationBarItem(
                        selected = selected,
                        onClick = {
                            if (!selected) {
                                navController.navigate(dest.route) {
                                    popUpTo(RiderRoute.Deliveries.route) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            }
                        },
                        icon = {
                            val badgeCount = when (dest) {
                                RiderRoute.Deliveries -> uiState.activeDeliveries.size
                                RiderRoute.History -> uiState.pendingEvents.size
                                else -> 0
                            }
                            if (badgeCount > 0) {
                                BadgedBox(
                                    badge = {
                                        Badge(containerColor = MaterialTheme.colorScheme.primary) {
                                            Text(badgeCount.toString())
                                        }
                                    }
                                ) {
                                    Icon(dest.icon, contentDescription = dest.label)
                                }
                            } else {
                                Icon(dest.icon, contentDescription = dest.label)
                            }
                        },
                        label = { Text(dest.label, maxLines = 1) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = MaterialTheme.colorScheme.primary,
                            selectedTextColor = MaterialTheme.colorScheme.primary,
                            indicatorColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.16f),
                            unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                            unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    )
                }
            }
        }
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = RiderRoute.Deliveries.route,
            modifier = Modifier.padding(innerPadding)
        ) {
            composable(RiderRoute.Deliveries.route) {
                DeliveriesScreen(
                    uiState = uiState,
                    onToggleOnline = { repository.updateDutyOnline(it) },
                    onAdvanceStatus = { orderId, status -> repository.advanceOrderStatus(orderId, status) },
                    onManualSync = { repository.triggerManualSync() }
                )
            }
            composable(RiderRoute.History.route) {
                HistoryScreen(
                    uiState = uiState,
                    onRetrySync = { repository.triggerManualSync() }
                )
            }
            composable(RiderRoute.LocationSos.route) {
                LocationSosScreen(
                    uiState = uiState,
                    onToggleGpsSharing = { repository.setGpsSharingEnabled(it) },
                    onLocationSample = { lat, lng, acc -> repository.pushLocationSample(lat, lng, acc) },
                    onSendSos = { note -> repository.sendSosAlert(note) },
                    onClearSos = { repository.clearSosState() }
                )
            }
            composable(RiderRoute.Settings.route) {
                SettingsScreen(
                    uiState = uiState,
                    onSelectThemeMode = { repository.setThemeMode(it) },
                    onSelectAccent = { repository.setAccentPreset(it) },
                    onSignOut = { repository.signOut() }
                )
            }
        }
    }
}
