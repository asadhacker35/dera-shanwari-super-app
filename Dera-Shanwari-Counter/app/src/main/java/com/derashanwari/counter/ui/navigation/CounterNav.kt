package com.derashanwari.counter.ui.navigation

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Chat
import androidx.compose.material.icons.rounded.Dashboard
import androidx.compose.material.icons.rounded.LocalOffer
import androidx.compose.material.icons.rounded.PointOfSale
import androidx.compose.material.icons.rounded.Print
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.TableRestaurant
import androidx.compose.ui.graphics.vector.ImageVector

enum class CounterRoute(
    val route: String,
    val label: String,
    val icon: ImageVector,
    val showInBottomBar: Boolean = false
) {
    DASHBOARD("dashboard", "Home", Icons.Rounded.Dashboard, true),
    POS("pos", "POS", Icons.Rounded.PointOfSale, true),
    ORDERS("orders", "Orders", Icons.Rounded.ReceiptLong, true),
    TABLES("tables", "Tables", Icons.Rounded.TableRestaurant, true),
    SETTINGS("settings", "More", Icons.Rounded.Settings, true),
    WHATSAPP("whatsapp", "WhatsApp", Icons.Rounded.Chat, false),
    OFFERS("offers", "Offers", Icons.Rounded.LocalOffer, false),
    AI_CHAT("ai_chat", "AI Chat", Icons.Rounded.AutoAwesome, false),
    PRINT_QUEUE("print_queue", "Print Queue", Icons.Rounded.Print, false),
    SYNC_HISTORY("sync_history", "Sync Queue", Icons.Rounded.Sync, false);

    companion object {
        val bottomBarItems = entries.filter { it.showInBottomBar }
    }
}
