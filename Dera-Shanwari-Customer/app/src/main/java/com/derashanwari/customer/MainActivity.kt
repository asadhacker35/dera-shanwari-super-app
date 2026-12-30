package com.derashanwari.customer

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.LocalOffer
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.ShoppingCart
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.derashanwari.customer.ui.screens.CartCheckoutScreen
import com.derashanwari.customer.ui.screens.HomeScreen
import com.derashanwari.customer.ui.screens.OffersScreen
import com.derashanwari.customer.ui.screens.OrderTrackingScreen
import com.derashanwari.customer.ui.screens.SettingsScreen
import com.derashanwari.customer.ui.theme.DeraShanwariTheme
import com.derashanwari.customer.ui.theme.LocalDsColors
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.launch

private enum class CustomerTab(
    val route: String,
    val label: String,
    val icon: ImageVector
) {
    HOME("home", "Home", Icons.Rounded.Home),
    OFFERS("offers", "Offers", Icons.Rounded.LocalOffer),
    CART("cart", "Cart", Icons.Rounded.ShoppingCart),
    TRACK("track", "Track", Icons.Rounded.ReceiptLong),
    SETTINGS("settings", "Settings", Icons.Rounded.Settings)
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repository = (application as CustomerApplication).repository

        setContent {
            val themeMode by repository.themeMode.collectAsStateWithLifecycle()
            val accentPreset by repository.accentPreset.collectAsStateWithLifecycle()

            DeraShanwariTheme(
                themeMode = themeMode,
                accentPreset = accentPreset
            ) {
                CustomerAppRoot(
                    activity = this,
                    repository = repository
                )
            }
        }
    }
}

@Composable
private fun CustomerAppRoot(
    activity: ComponentActivity,
    repository: com.derashanwari.customer.data.repository.CustomerRepository
) {
    val navController = rememberNavController()
    val snackbarHostState = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val colors = LocalDsColors.current

    val categories by repository.categories.collectAsStateWithLifecycle()
    val menuItems by repository.menuItems.collectAsStateWithLifecycle()
    val offers by repository.dailyOffers.collectAsStateWithLifecycle()
    val cart by repository.cart.collectAsStateWithLifecycle()
    val addresses by repository.addresses.collectAsStateWithLifecycle()
    val orders by repository.orders.collectAsStateWithLifecycle()
    val settings by repository.settings.collectAsStateWithLifecycle()
    val serviceType by repository.serviceType.collectAsStateWithLifecycle()
    val currentUser by repository.currentUser.collectAsStateWithLifecycle()
    val themeMode by repository.themeMode.collectAsStateWithLifecycle()
    val accentPreset by repository.accentPreset.collectAsStateWithLifecycle()
    val isRefreshing by repository.isRefreshing.collectAsStateWithLifecycle()
    val statusBanner by repository.statusBanner.collectAsStateWithLifecycle()

    var isSubmittingOrder by remember { mutableStateOf(false) }

    val totalCartCount = remember(cart) { cart.sumOf { it.quantity } }

    // Google Sign-In launcher
    val googleSignInLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val task = GoogleSignIn.getSignedInAccountFromIntent(result.data)
        try {
            val account = task.getResult(ApiException::class.java)
            val idToken = account.idToken
            if (!idToken.isNullOrBlank()) {
                val credential = GoogleAuthProvider.getCredential(idToken, null)
                FirebaseAuth.getInstance().signInWithCredential(credential)
                    .addOnCompleteListener { authTask ->
                        repository.refreshAuthState()
                        scope.launch {
                            snackbarHostState.showSnackbar(
                                if (authTask.isSuccessful) {
                                    "Signed in successfully"
                                } else {
                                    "Sign-in failed. Please try again."
                                }
                            )
                        }
                    }
            }
        } catch (_: Exception) {
            scope.launch {
                snackbarHostState.showSnackbar("Google Sign-In cancelled or not configured yet.")
            }
        }
    }

    LaunchedEffect(Unit) {
        repository.refreshCatalog()
    }

    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route ?: CustomerTab.HOME.route

    Scaffold(
        containerColor = colors.bg,
        snackbarHost = { SnackbarHost(snackbarHostState) },
        bottomBar = {
            NavigationBar(containerColor = colors.surface) {
                CustomerTab.entries.forEach { tab ->
                    val selected = currentRoute == tab.route
                    NavigationBarItem(
                        selected = selected,
                        onClick = {
                            navController.navigate(tab.route) {
                                popUpTo(CustomerTab.HOME.route) { saveState = true }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = {
                            if (tab == CustomerTab.CART && totalCartCount > 0) {
                                BadgedBox(
                                    badge = {
                                        Badge(containerColor = colors.accent) {
                                            Text(
                                                text = "$totalCartCount",
                                                color = colors.onBrandPrimary
                                            )
                                        }
                                    }
                                ) {
                                    Icon(tab.icon, contentDescription = tab.label)
                                }
                            } else {
                                Icon(tab.icon, contentDescription = tab.label)
                            }
                        },
                        label = { Text(tab.label) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = colors.accent,
                            selectedTextColor = colors.accent,
                            indicatorColor = colors.accent.copy(alpha = 0.14f),
                            unselectedIconColor = colors.textMuted,
                            unselectedTextColor = colors.textMuted
                        )
                    )
                }
            }
        }
    ) { innerPadding ->
        Box(modifier = Modifier.padding(innerPadding)) {
            NavHost(
                navController = navController,
                startDestination = CustomerTab.HOME.route
            ) {
                composable(CustomerTab.HOME.route) {
                    HomeScreen(
                        settings = settings,
                        serviceType = serviceType,
                        categories = categories,
                        menuItems = menuItems,
                        isRefreshing = isRefreshing,
                        statusBanner = statusBanner,
                        onSelectServiceType = { repository.setServiceType(it) },
                        onRefresh = { scope.launch { repository.refreshCatalog() } },
                        onDismissBanner = { repository.clearBanner() },
                        onAddToCart = { item, variant ->
                            repository.addItemToCart(item, variant)
                            scope.launch {
                                val v = variant?.let { " (${it.label})" }.orEmpty()
                                snackbarHostState.showSnackbar("Added ${item.name}$v to cart")
                            }
                        }
                    )
                }
                composable(CustomerTab.OFFERS.route) {
                    OffersScreen(
                        offers = offers,
                        onRefresh = { scope.launch { repository.refreshCatalog() } },
                        onAddOfferToCart = { offer ->
                            repository.addOfferToCart(offer)
                            scope.launch {
                                snackbarHostState.showSnackbar("Added offer: ${offer.title}")
                            }
                        }
                    )
                }
                composable(CustomerTab.CART.route) {
                    CartCheckoutScreen(
                        cart = cart,
                        serviceType = serviceType,
                        settings = settings,
                        addresses = addresses,
                        defaultName = currentUser?.displayName.orEmpty(),
                        isSubmitting = isSubmittingOrder,
                        onUpdateQuantity = { key, delta ->
                            repository.updateCartQuantity(key, delta)
                        },
                        onPlaceOrder = { name, phone, addr, payment, notes ->
                            scope.launch {
                                isSubmittingOrder = true
                                val res = repository.placeOrder(name, phone, addr, payment, notes)
                                isSubmittingOrder = false
                                res.onSuccess { order ->
                                    val msg = if (order.syncStatus == "SYNCED") {
                                        "Order #${order.orderNumber} placed!"
                                    } else {
                                        "Saved offline draft. Will auto-sync when online."
                                    }
                                    snackbarHostState.showSnackbar(msg)
                                    navController.navigate(CustomerTab.TRACK.route) {
                                        popUpTo(CustomerTab.HOME.route) { saveState = true }
                                        launchSingleTop = true
                                    }
                                }.onFailure { err ->
                                    snackbarHostState.showSnackbar(err.message ?: "Failed to place order")
                                }
                            }
                        },
                        onBuildWhatsAppDraft = { name, phone, addr, payment, notes ->
                            repository.buildWhatsAppDraftText(name, phone, addr, payment, notes)
                        }
                    )
                }
                composable(CustomerTab.TRACK.route) {
                    OrderTrackingScreen(
                        orders = orders,
                        onRefreshStatus = {
                            scope.launch {
                                repository.syncPendingOrders()
                                repository.refreshOrderStatuses()
                            }
                        },
                        onReorder = { order ->
                            repository.reorderFromHistory(order)
                            navController.navigate(CustomerTab.CART.route) {
                                popUpTo(CustomerTab.HOME.route) { saveState = true }
                                launchSingleTop = true
                            }
                        }
                    )
                }
                composable(CustomerTab.SETTINGS.route) {
                    SettingsScreen(
                        currentUser = currentUser,
                        addresses = addresses,
                        themeMode = themeMode,
                        accentPreset = accentPreset,
                        onSelectThemeMode = { repository.setThemeMode(it) },
                        onSelectAccent = { repository.setAccentPreset(it) },
                        onSaveAddress = { repository.saveAddress(it) },
                        onDeleteAddress = { repository.removeAddress(it) },
                        onSignInClick = {
                            runCatching {
                                val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                                    .requestIdToken(BuildConfig.WEB_CLIENT_ID)
                                    .requestEmail()
                                    .build()
                                val client = GoogleSignIn.getClient(activity, gso)
                                googleSignInLauncher.launch(client.signInIntent)
                            }.onFailure {
                                scope.launch {
                                    snackbarHostState.showSnackbar("Add app/google-services.json & SHA-1 to enable Google Sign-In.")
                                }
                            }
                        },
                        onSignOutClick = {
                            repository.signOut()
                            scope.launch {
                                snackbarHostState.showSnackbar("Signed out")
                            }
                        }
                    )
                }
            }
        }
    }
}
