package com.derashanwari.waiter

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material.icons.filled.TableRestaurant
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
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
import com.derashanwari.waiter.data.model.RestaurantTable
import com.derashanwari.waiter.ui.screens.ActiveOrdersScreen
import com.derashanwari.waiter.ui.screens.AiChatScreen
import com.derashanwari.waiter.ui.screens.LoginScreen
import com.derashanwari.waiter.ui.screens.SettingsScreen
import com.derashanwari.waiter.ui.screens.TableOrderScreen
import com.derashanwari.waiter.ui.screens.TablesGridScreen
import com.derashanwari.waiter.ui.theme.DeraShanwariWaiterTheme
import kotlinx.coroutines.launch

private enum class WaiterTab(val label: String, val icon: ImageVector) {
    TABLES("Tables", Icons.Default.TableRestaurant),
    ORDERS("Orders", Icons.Default.ReceiptLong),
    AI("AI", Icons.Default.SmartToy),
    SETTINGS("Settings", Icons.Default.Settings)
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as WaiterApplication
        setContent {
            WaiterRoot(app = app)
        }
    }
}

@Composable
private fun WaiterRoot(app: WaiterApplication) {
    val preferences = app.preferences
    val repository = app.repository

    val themeMode by preferences.themeMode.collectAsState()
    val accent by preferences.accent.collectAsState()
    val paperWidth by preferences.paperWidth.collectAsState()

    val currentUser by repository.currentUser.collectAsState()
    val categories by repository.menuCategories.collectAsState()
    val menuItems by repository.menuItems.collectAsState()
    val tables by repository.tables.collectAsState()
    val orders by repository.orders.collectAsState()
    val chatMessages by repository.chatMessages.collectAsState()
    val pendingSyncCount by repository.pendingSyncCount.collectAsState()
    val lastSyncMillis by repository.lastSyncMillis.collectAsState()
    val isSyncing by repository.isSyncing.collectAsState()
    val statusMessage by repository.statusMessage.collectAsState()

    val snackbarHostState = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    var currentTab by remember { mutableStateOf(WaiterTab.TABLES) }
    var selectedTableForOrder by remember { mutableStateOf<RestaurantTable?>(null) }

    LaunchedEffect(Unit) {
        val restored = repository.restoreSession()
        if (restored?.isApproved == true) {
            repository.refreshMenu()
            repository.refreshTables()
            repository.refreshOrders()
        }
    }

    LaunchedEffect(statusMessage) {
        val msg = statusMessage ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(msg)
        repository.clearStatusMessage()
    }

    DeraShanwariWaiterTheme(themeMode = themeMode, accent = accent) {
        val user = currentUser
        if (user == null || !user.isApproved) {
            LoginScreen(
                repository = repository,
                pendingApprovalUser = user,
                onSignedInApproved = {
                    currentTab = WaiterTab.TABLES
                }
            )
            return@DeraShanwariWaiterTheme
        }

        val activeTable = selectedTableForOrder
        if (activeTable != null) {
            val existingOrder = orders.firstOrNull {
                it.tableId == activeTable.id && it.status !in setOf("paid", "completed", "cancelled")
            }
            Scaffold(snackbarHost = { SnackbarHost(snackbarHostState) }) { padding ->
                Box(modifier = Modifier.fillMaxSize().padding(padding)) {
                    TableOrderScreen(
                        table = activeTable,
                        existingOrder = existingOrder,
                        categories = categories,
                        menuItems = menuItems,
                        paperWidth = paperWidth,
                        isSyncing = isSyncing,
                        repository = repository,
                        onBack = { selectedTableForOrder = null },
                        onOrderSubmitted = { msg ->
                            selectedTableForOrder = null
                            currentTab = WaiterTab.ORDERS
                            scope.launch { snackbarHostState.showSnackbar(msg) }
                        }
                    )
                }
            }
        } else {
            Scaffold(
                snackbarHost = { SnackbarHost(snackbarHostState) },
                bottomBar = {
                    NavigationBar {
                        WaiterTab.entries.forEach { tab ->
                            NavigationBarItem(
                                selected = currentTab == tab,
                                onClick = { currentTab = tab },
                                icon = { Icon(tab.icon, contentDescription = tab.label) },
                                label = { Text(tab.label) }
                            )
                        }
                    }
                }
            ) { padding ->
                Box(modifier = Modifier.fillMaxSize().padding(padding)) {
                    when (currentTab) {
                        WaiterTab.TABLES -> TablesGridScreen(
                            tables = tables,
                            orders = orders,
                            repository = repository,
                            onTableSelected = { selectedTableForOrder = it }
                        )
                        WaiterTab.ORDERS -> ActiveOrdersScreen(
                            orders = orders,
                            paperWidth = paperWidth,
                            repository = repository,
                            onFeedback = { msg ->
                                scope.launch { snackbarHostState.showSnackbar(msg) }
                            }
                        )
                        WaiterTab.AI -> AiChatScreen(
                            messages = chatMessages,
                            repository = repository
                        )
                        WaiterTab.SETTINGS -> SettingsScreen(
                            user = user,
                            themeMode = themeMode,
                            accent = accent,
                            paperWidth = paperWidth,
                            pendingSyncCount = pendingSyncCount,
                            lastSyncMillis = lastSyncMillis,
                            preferences = preferences,
                            repository = repository,
                            onSignedOut = {
                                selectedTableForOrder = null
                                currentTab = WaiterTab.TABLES
                            },
                            onFeedback = { msg ->
                                scope.launch { snackbarHostState.showSnackbar(msg) }
                            }
                        )
                    }
                }
            }
        }
    }
}
