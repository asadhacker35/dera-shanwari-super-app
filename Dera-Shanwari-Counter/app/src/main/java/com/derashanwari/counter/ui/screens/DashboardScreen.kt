package com.derashanwari.counter.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Chat
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudSync
import androidx.compose.material.icons.rounded.LocalOffer
import androidx.compose.material.icons.rounded.Payments
import androidx.compose.material.icons.rounded.Print
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.TableRestaurant
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.model.OrderStatus
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.MetricBentoTile
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.components.StatusPill
import com.derashanwari.counter.ui.navigation.CounterRoute
import com.derashanwari.counter.ui.theme.AccentEmerald
import com.derashanwari.counter.ui.theme.AccentGold
import com.derashanwari.counter.ui.theme.AccentRoyal
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusWarning

@Composable
fun DashboardScreen(
    repository: CounterRepository,
    onNavigate: (CounterRoute) -> Unit
) {
    val colors = LocalCounterColors.current
    val session by repository.session.collectAsState()
    val settings by repository.settings.collectAsState()
    val orders by repository.orders.collectAsState()
    val tables by repository.tables.collectAsState()
    val outbox by repository.outbox.collectAsState()
    val offers by repository.dailyOffers.collectAsState()

    val activeOrders = orders.count {
        it.status != OrderStatus.COMPLETED && it.status != OrderStatus.CANCELLED
    }
    val paidRevenue = orders.filter { it.paid }.sumOf { it.totalPkr }
    val occupiedTables = tables.count { it.status == "occupied" }
    val pendingSync = outbox.count { it.status == "pending" }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = settings.restaurantName,
                        style = MaterialTheme.typography.headlineMedium,
                        color = colors.textPrimary
                    )
                    Text(
                        text = "${session?.displayName ?: "Counter Staff"} • ${settings.branchName}",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary
                    )
                }
                StatusPill(
                    text = if (pendingSync > 0) "$pendingSync PENDING" else "SYNCED",
                    color = if (pendingSync > 0) StatusWarning else AccentEmerald
                )
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                MetricBentoTile(
                    label = "Active Orders",
                    value = activeOrders.toString(),
                    icon = Icons.Rounded.ReceiptLong,
                    tint = colors.accent,
                    subtitle = "${orders.size} total loaded",
                    modifier = Modifier.weight(1f)
                )
                MetricBentoTile(
                    label = "Paid Sales",
                    value = "PKR $paidRevenue",
                    icon = Icons.Rounded.Payments,
                    tint = AccentEmerald,
                    subtitle = "Fee: PKR ${settings.defaultDeliveryFeePkr}",
                    modifier = Modifier.weight(1f)
                )
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                MetricBentoTile(
                    label = "Tables",
                    value = "$occupiedTables/${tables.size}",
                    icon = Icons.Rounded.TableRestaurant,
                    tint = AccentRoyal,
                    subtitle = "Occupied right now",
                    modifier = Modifier.weight(1f)
                )
                MetricBentoTile(
                    label = "Sync Queue",
                    value = pendingSync.toString(),
                    icon = if (pendingSync > 0) Icons.Rounded.CloudSync else Icons.Rounded.CloudDone,
                    tint = if (pendingSync > 0) StatusWarning else AccentGold,
                    subtitle = "${offers.count { it.active }} active offers",
                    modifier = Modifier.weight(1f)
                )
            }
        }

        item {
            SectionHeader(
                title = "Counter Tools",
                subtitle = "Quick access to secondary workflows"
            )
        }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    QuickActionTile(
                        title = "WhatsApp Import",
                        subtitle = "Parse pasted orders",
                        icon = Icons.Rounded.Chat,
                        tint = AccentEmerald,
                        onClick = { onNavigate(CounterRoute.WHATSAPP) },
                        modifier = Modifier.weight(1f)
                    )
                    QuickActionTile(
                        title = "Daily Offers",
                        subtitle = "${offers.count { it.active }} deals ready",
                        icon = Icons.Rounded.LocalOffer,
                        tint = AccentGold,
                        onClick = { onNavigate(CounterRoute.OFFERS) },
                        modifier = Modifier.weight(1f)
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    QuickActionTile(
                        title = "AI Assistant",
                        subtitle = "Ask portal copilot",
                        icon = Icons.Rounded.AutoAwesome,
                        tint = AccentRoyal,
                        onClick = { onNavigate(CounterRoute.AI_CHAT) },
                        modifier = Modifier.weight(1f)
                    )
                    QuickActionTile(
                        title = "Print Queue",
                        subtitle = "RawBT 58/80mm",
                        icon = Icons.Rounded.Print,
                        tint = colors.accent,
                        onClick = { onNavigate(CounterRoute.PRINT_QUEUE) },
                        modifier = Modifier.weight(1f)
                    )
                }
                QuickActionTile(
                    title = "Sync History & Outbox",
                    subtitle = "Inspect offline-first SQLite mutations and retry failures",
                    icon = Icons.Rounded.Sync,
                    tint = colors.accent,
                    onClick = { onNavigate(CounterRoute.SYNC_HISTORY) },
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

@Composable
private fun QuickActionTile(
    title: String,
    subtitle: String,
    icon: ImageVector,
    tint: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalCounterColors.current
    BentoCard(modifier = modifier, onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(tint.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(icon, contentDescription = title, tint = tint, modifier = Modifier.size(22.dp))
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary
                )
            }
        }
    }
}
