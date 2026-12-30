package com.derashanwari.admin

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountBalance
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.LocalOffer
import androidx.compose.material.icons.filled.ManageAccounts
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.RestaurantMenu
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.derashanwari.admin.data.models.AiChatMessage
import com.derashanwari.admin.data.models.DashboardKpis
import com.derashanwari.admin.services.FirebaseProvider
import com.derashanwari.admin.ui.screens.AiManagerScreen
import com.derashanwari.admin.ui.screens.DashboardScreen
import com.derashanwari.admin.ui.screens.FinanceInventoryScreen
import com.derashanwari.admin.ui.screens.LoginScreen
import com.derashanwari.admin.ui.screens.MenuScreen
import com.derashanwari.admin.ui.screens.OffersScreen
import com.derashanwari.admin.ui.screens.OrdersScreen
import com.derashanwari.admin.ui.screens.SettingsScreen
import com.derashanwari.admin.ui.screens.StaffRbacScreen
import com.derashanwari.admin.ui.theme.DeraShanwariAdminTheme
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.util.UUID

sealed class AdminRoute(val route: String, val label: String, val icon: ImageVector) {
    data object Dashboard : AdminRoute("dashboard", "Home", Icons.Filled.Dashboard)
    data object Orders : AdminRoute("orders", "Orders", Icons.Filled.ReceiptLong)
    data object Offers : AdminRoute("offers", "Offers", Icons.Filled.LocalOffer)
    data object Staff : AdminRoute("staff", "Staff", Icons.Filled.ManageAccounts)
    data object Finance : AdminRoute("finance", "Finance", Icons.Filled.AccountBalance)
    data object Menu : AdminRoute("menu", "Menu", Icons.Filled.RestaurantMenu)
    data object AiManager : AdminRoute("ai", "AI", Icons.Filled.AutoAwesome)
    data object Settings : AdminRoute("settings", "Settings", Icons.Filled.Settings)
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as AdminApplication

        setContent {
            val themeMode by app.themePreferences.themeMode.collectAsState()
            val accent by app.themePreferences.accent.collectAsState()

            DeraShanwariAdminTheme(themeMode = themeMode, accent = accent) {
                AdminAppRoot(app = app)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AdminAppRoot(app: AdminApplication) {
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }
    val firebaseAuth = remember { FirebaseProvider.auth(app) }

    var currentUserEmail by remember {
        mutableStateOf(
            firebaseAuth.currentUser?.email?.takeIf { FirebaseProvider.isSuperAdmin(it) }
        )
    }
    var currentUserName by remember { mutableStateOf(firebaseAuth.currentUser?.displayName ?: "") }
    var authLoading by remember { mutableStateOf(false) }
    var authError by remember { mutableStateOf<String?>(null) }

    val gso = remember {
        GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(BuildConfig.WEB_CLIENT_ID)
            .requestEmail()
            .build()
    }
    val googleSignInClient = remember { GoogleSignIn.getClient(app, gso) }

    val signInLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val task = GoogleSignIn.getSignedInAccountFromIntent(result.data)
        try {
            val account = task.getResult(ApiException::class.java)
            val email = account.email
            if (!FirebaseProvider.isSuperAdmin(email)) {
                authLoading = false
                authError = "Access denied: $email is not the primary Super Admin owner."
                googleSignInClient.signOut()
                return@rememberLauncherForActivityResult
            }
            val idToken = account.idToken
            if (idToken.isNullOrBlank()) {
                authLoading = false
                authError = "Missing Google ID token. Check google-services.json & SHA-1."
                return@rememberLauncherForActivityResult
            }
            scope.launch {
                try {
                    val cred = GoogleAuthProvider.getCredential(idToken, null)
                    val authResult = firebaseAuth.signInWithCredential(cred).await()
                    val signedEmail = authResult.user?.email
                    if (!FirebaseProvider.isSuperAdmin(signedEmail)) {
                        firebaseAuth.signOut()
                        googleSignInClient.signOut()
                        authError = "Access denied: only ${BuildConfig.PRIMARY_OWNER_EMAIL} is allowed."
                    } else {
                        currentUserEmail = signedEmail
                        currentUserName = authResult.user?.displayName ?: ""
                        authError = null
                    }
                } catch (e: Exception) {
                    authError = e.message ?: "Firebase authentication failed."
                } finally {
                    authLoading = false
                }
            }
        } catch (e: ApiException) {
            authLoading = false
            authError = "Google Sign-In failed (code ${e.statusCode}). Configure SHA-1 in Firebase Console."
        }
    }

    if (currentUserEmail == null) {
        LoginScreen(
            isLoading = authLoading,
            errorMessage = authError,
            onGoogleSignInClick = {
                authLoading = true
                authError = null
                signInLauncher.launch(googleSignInClient.signInIntent)
            }
        )
        return
    }

    val orders by app.orderRepository.orders.collectAsState()
    val ordersError by app.orderRepository.lastError.collectAsState()
    val offers by app.offerRepository.offers.collectAsState()
    val menuItems by app.menuRepository.menuItems.collectAsState()
    val staffList by app.adminRepository.staff.collectAsState()
    val auditLogs by app.adminRepository.auditLogs.collectAsState()
    val expenses by app.adminRepository.expenses.collectAsState()
    val stockAlerts by app.adminRepository.stockAlerts.collectAsState()
    val isRestaurantOpen by app.adminRepository.isRestaurantOpen.collectAsState()
    val syncStatus by app.syncStatus.collectAsState()
    val themeMode by app.themePreferences.themeMode.collectAsState()
    val accent by app.themePreferences.accent.collectAsState()

    var aiMessages by remember {
        mutableStateOf(
            listOf(
                AiChatMessage(
                    id = "welcome",
                    role = "assistant",
                    text = "Assalam-o-Alaikum! I'm your Dera Shanwari AI Manager. Ask me about daily revenue, order bottlenecks, staffing, or offers."
                )
            )
        )
    }
    var aiSending by remember { mutableStateOf(false) }

    val refreshAll: () -> Unit = {
        scope.launch {
            app.markSyncing()
            val token = runCatching { firebaseAuth.currentUser?.getIdToken(false)?.await()?.token }.getOrNull()
            app.orderRepository.fetchOrders(idToken = token)
            app.offerRepository.fetchOffers()
            app.menuRepository.fetchMenu()
            app.adminRepository.fetchStaff()
            app.markSynced()
        }
    }

    LaunchedEffect(currentUserEmail) {
        refreshAll()
    }

    val kpis = remember(orders, staffList, isRestaurantOpen) {
        val completed = orders.filter { it.status == "completed" }
        val pending = orders.count { it.status == "pending" }
        val preparing = orders.count { it.status == "preparing" || it.status == "ready" }
        val cancelled = orders.count { it.status == "cancelled" }
        val paidRevenue = orders.filter { it.paymentStatus == "paid" || it.status == "completed" }.sumOf { it.totalPkr }
        val pendingPay = orders.filter { it.paymentStatus != "paid" && it.status != "cancelled" }.sumOf { it.totalPkr }
        val cashColl = orders.filter { it.paymentMethod == "cash" && it.paymentStatus == "paid" }.sumOf { it.totalPkr }
        val occupiedTables = orders.filter { it.channel == "dine_in" && it.tableNumber.isNotBlank() && it.status !in listOf("completed", "cancelled") }
            .map { it.tableNumber }.distinct().size
        DashboardKpis(
            totalOrdersToday = orders.size,
            pendingOrders = pending,
            preparingOrders = preparing,
            completedOrders = completed.size,
            cancelledOrders = cancelled,
            dailyRevenuePkr = paidRevenue,
            pendingPaymentsPkr = pendingPay,
            cashCollectionPkr = cashColl,
            occupiedTables = occupiedTables,
            totalTables = 24,
            activeStaffCount = staffList.count { it.status == "active" },
            isRestaurantOpen = isRestaurantOpen
        )
    }

    val navController = rememberNavController()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStackEntry?.destination?.route ?: AdminRoute.Dashboard.route

    val bottomTabs = listOf(
        AdminRoute.Dashboard,
        AdminRoute.Orders,
        AdminRoute.Offers,
        AdminRoute.Staff,
        AdminRoute.Settings
    )
    val allRoutes = listOf(
        AdminRoute.Dashboard,
        AdminRoute.Orders,
        AdminRoute.Offers,
        AdminRoute.Staff,
        AdminRoute.Finance,
        AdminRoute.Menu,
        AdminRoute.AiManager,
        AdminRoute.Settings
    )

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Text(
                    text = "Dera Shanwari Admin",
                    modifier = Modifier.padding(16.dp)
                )
                allRoutes.forEach { dest ->
                    NavigationDrawerItem(
                        label = { Text(dest.label) },
                        icon = { Icon(dest.icon, contentDescription = dest.label) },
                        selected = currentRoute == dest.route,
                        onClick = {
                            navController.navigate(dest.route) {
                                launchSingleTop = true
                                popUpTo(AdminRoute.Dashboard.route)
                            }
                            scope.launch { drawerState.close() }
                        },
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 2.dp)
                    )
                }
            }
        }
    ) {
        Scaffold(
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                TopAppBar(
                    title = {
                        Text(allRoutes.firstOrNull { it.route == currentRoute }?.label ?: "Admin")
                    },
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Filled.Menu, contentDescription = "Open Menu")
                        }
                    }
                )
            },
            bottomBar = {
                NavigationBar {
                    bottomTabs.forEach { dest ->
                        NavigationBarItem(
                            selected = currentRoute == dest.route,
                            onClick = {
                                navController.navigate(dest.route) {
                                    launchSingleTop = true
                                    popUpTo(AdminRoute.Dashboard.route)
                                }
                            },
                            icon = { Icon(dest.icon, contentDescription = dest.label) },
                            label = { Text(dest.label) }
                        )
                    }
                }
            }
        ) { innerPadding ->
            NavHost(
                navController = navController,
                startDestination = AdminRoute.Dashboard.route,
                modifier = Modifier.padding(innerPadding)
            ) {
                composable(AdminRoute.Dashboard.route) {
                    DashboardScreen(
                        kpis = kpis,
                        ownerEmail = currentUserEmail ?: "",
                        syncState = syncStatus.state,
                        onToggleRestaurantOpen = { isOpen ->
                            scope.launch {
                                app.adminRepository.toggleRestaurantStatus(isOpen, currentUserEmail ?: "")
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        },
                        onRefresh = refreshAll
                    )
                }
                composable(AdminRoute.Orders.route) {
                    OrdersScreen(
                        orders = orders,
                        errorMessage = ordersError,
                        onRefresh = refreshAll,
                        onEmergencyOverride = { orderId, newStatus, reason ->
                            scope.launch {
                                app.orderRepository.emergencyOverride(
                                    orderId = orderId,
                                    newStatus = newStatus,
                                    reason = reason,
                                    actorEmail = currentUserEmail ?: ""
                                ).onSuccess {
                                    app.adminRepository.recordAuditLog(
                                        action = "ORDER_OVERRIDE",
                                        actorEmail = currentUserEmail ?: "",
                                        target = "orders/$orderId",
                                        reason = "$newStatus: $reason"
                                    )
                                    snackbarHostState.showSnackbar("Emergency override applied.")
                                }.onFailure {
                                    snackbarHostState.showSnackbar("Override failed: ${it.message}")
                                }
                            }
                        }
                    )
                }
                composable(AdminRoute.Offers.route) {
                    OffersScreen(
                        offers = offers,
                        onSaveOffer = { offer ->
                            scope.launch {
                                app.offerRepository.saveOffer(offer)
                                    .onSuccess { snackbarHostState.showSnackbar("Offer saved.") }
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        },
                        onTogglePublished = { id, published ->
                            scope.launch {
                                app.offerRepository.togglePublished(id, published)
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        },
                        onDeleteOffer = { id ->
                            scope.launch {
                                app.offerRepository.deleteOffer(id)
                                    .onSuccess { snackbarHostState.showSnackbar("Offer deleted.") }
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        }
                    )
                }
                composable(AdminRoute.Staff.route) {
                    StaffRbacScreen(
                        staffList = staffList,
                        auditLogs = auditLogs,
                        onUpsertStaff = { member, reason ->
                            scope.launch {
                                app.adminRepository.upsertStaff(member, currentUserEmail ?: "", reason)
                                    .onSuccess { snackbarHostState.showSnackbar("Staff access updated.") }
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        },
                        onUpdateStatus = { email, status, reason ->
                            scope.launch {
                                app.adminRepository.updateStaffStatus(email, status, currentUserEmail ?: "", reason)
                                    .onSuccess { snackbarHostState.showSnackbar("Staff marked $status.") }
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        }
                    )
                }
                composable(AdminRoute.Finance.route) {
                    FinanceInventoryScreen(
                        dailyRevenuePkr = kpis.dailyRevenuePkr,
                        expenses = expenses,
                        stockAlerts = stockAlerts,
                        onAddExpense = { title, cat, amount ->
                            app.adminRepository.addExpense(title, cat, amount)
                        }
                    )
                }
                composable(AdminRoute.Menu.route) {
                    MenuScreen(
                        items = menuItems,
                        onRefresh = refreshAll,
                        onToggleAvailability = { itemId, available ->
                            scope.launch {
                                app.menuRepository.toggleAvailability(itemId, available)
                                    .onFailure { snackbarHostState.showSnackbar("Failed: ${it.message}") }
                            }
                        }
                    )
                }
                composable(AdminRoute.AiManager.route) {
                    AiManagerScreen(
                        messages = aiMessages,
                        isSending = aiSending,
                        onSendMessage = { prompt ->
                            aiMessages = aiMessages + AiChatMessage(
                                id = UUID.randomUUID().toString(),
                                role = "user",
                                text = prompt
                            )
                            aiSending = true
                            scope.launch {
                                val token = runCatching {
                                    firebaseAuth.currentUser?.getIdToken(false)?.await()?.token
                                }.getOrNull()
                                val reply = app.adminRepository.askAiManager(prompt, token)
                                    .getOrElse { "Error: ${it.message}" }
                                aiMessages = aiMessages + AiChatMessage(
                                    id = UUID.randomUUID().toString(),
                                    role = "assistant",
                                    text = reply
                                )
                                aiSending = false
                            }
                        }
                    )
                }
                composable(AdminRoute.Settings.route) {
                    SettingsScreen(
                        ownerEmail = currentUserEmail ?: "",
                        ownerDisplayName = currentUserName,
                        themeMode = themeMode,
                        accent = accent,
                        syncStatus = syncStatus,
                        onSelectThemeMode = { app.themePreferences.setThemeMode(it) },
                        onSelectAccent = { app.themePreferences.setAccent(it) },
                        onForceSync = refreshAll,
                        onSignOut = {
                            firebaseAuth.signOut()
                            googleSignInClient.signOut()
                            currentUserEmail = null
                        }
                    )
                }
            }
        }
    }
}
