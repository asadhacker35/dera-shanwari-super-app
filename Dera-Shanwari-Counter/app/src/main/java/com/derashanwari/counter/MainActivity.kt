package com.derashanwari.counter

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.navigation.CounterRoute
import com.derashanwari.counter.ui.screens.AiChatScreen
import com.derashanwari.counter.ui.screens.DashboardScreen
import com.derashanwari.counter.ui.screens.LoginScreen
import com.derashanwari.counter.ui.screens.OffersScreen
import com.derashanwari.counter.ui.screens.OrdersQueueScreen
import com.derashanwari.counter.ui.screens.PosMenuScreen
import com.derashanwari.counter.ui.screens.PrintQueueScreen
import com.derashanwari.counter.ui.screens.SettingsScreen
import com.derashanwari.counter.ui.screens.SyncHistoryScreen
import com.derashanwari.counter.ui.screens.TablesScreen
import com.derashanwari.counter.ui.screens.WhatsAppImportScreen
import com.derashanwari.counter.ui.theme.DeraShanwariCounterTheme
import com.derashanwari.counter.ui.theme.LocalCounterColors

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as CounterApplication

        setContent {
            val themeMode by app.repository.themeMode.collectAsState()
            val accent by app.repository.workspaceAccent.collectAsState()
            val session by app.repository.session.collectAsState()

            DeraShanwariCounterTheme(themeMode = themeMode, accent = accent) {
                if (session == null || session?.isAuthorized != true) {
                    LoginScreen(repository = app.repository)
                } else {
                    CounterAppShell(repository = app.repository)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CounterAppShell(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val navController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRouteStr = backStack?.destination?.route ?: CounterRoute.DASHBOARD.route
    val currentRoute = CounterRoute.entries.firstOrNull { it.route == currentRouteStr }
        ?: CounterRoute.DASHBOARD

    val snackbarHostState = remember { SnackbarHostState() }
    val bannerMessage by repository.statusBanner.collectAsState()

    LaunchedEffect(bannerMessage) {
        val msg = bannerMessage ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(msg)
        repository.clearBanner()
    }

    val navigateTo: (CounterRoute) -> Unit = { target ->
        navController.navigate(target.route) {
            if (target.showInBottomBar) {
                popUpTo(navController.graph.findStartDestination().id) {
                    saveState = true
                }
                launchSingleTop = true
                restoreState = true
            }
        }
    }

    Scaffold(
        containerColor = colors.canvas,
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        topBar = {
            if (!currentRoute.showInBottomBar) {
                TopAppBar(
                    title = { Text(currentRoute.label) },
                    navigationIcon = {
                        IconButton(onClick = { navController.popBackStack() }) {
                            Icon(Icons.Rounded.ArrowBack, contentDescription = "Back")
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = colors.surface,
                        titleContentColor = colors.textPrimary
                    )
                )
            }
        },
        bottomBar = {
            NavigationBar(containerColor = colors.surface) {
                CounterRoute.bottomBarItems.forEach { item ->
                    NavigationBarItem(
                        selected = currentRoute == item,
                        onClick = { navigateTo(item) },
                        icon = { Icon(item.icon, contentDescription = item.label) },
                        label = { Text(item.label) }
                    )
                }
            }
        }
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = CounterRoute.DASHBOARD.route,
            modifier = Modifier.padding(innerPadding)
        ) {
            composable(CounterRoute.DASHBOARD.route) {
                DashboardScreen(repository = repository, onNavigate = navigateTo)
            }
            composable(CounterRoute.POS.route) {
                PosMenuScreen(repository = repository)
            }
            composable(CounterRoute.ORDERS.route) {
                OrdersQueueScreen(repository = repository)
            }
            composable(CounterRoute.TABLES.route) {
                TablesScreen(repository = repository)
            }
            composable(CounterRoute.SETTINGS.route) {
                SettingsScreen(repository = repository, onNavigate = navigateTo)
            }
            composable(CounterRoute.WHATSAPP.route) {
                WhatsAppImportScreen(repository = repository)
            }
            composable(CounterRoute.OFFERS.route) {
                OffersScreen(repository = repository)
            }
            composable(CounterRoute.AI_CHAT.route) {
                AiChatScreen(repository = repository)
            }
            composable(CounterRoute.PRINT_QUEUE.route) {
                PrintQueueScreen(repository = repository)
            }
            composable(CounterRoute.SYNC_HISTORY.route) {
                SyncHistoryScreen(repository = repository)
            }
        }
    }
}
