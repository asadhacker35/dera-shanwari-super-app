package com.derashanwari.admin.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AttachMoney
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.PendingActions
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.TableRestaurant
import androidx.compose.material.icons.filled.Wallet
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.admin.data.models.DashboardKpis
import com.derashanwari.admin.ui.components.BentoCard
import com.derashanwari.admin.ui.components.KpiTile
import com.derashanwari.admin.ui.components.SectionHeader
import com.derashanwari.admin.ui.components.StatusPill
import com.derashanwari.admin.ui.components.formatPkr
import com.derashanwari.admin.ui.theme.AccentEmerald
import com.derashanwari.admin.ui.theme.AccentGold
import com.derashanwari.admin.ui.theme.AccentRoyal
import com.derashanwari.admin.ui.theme.StatusError
import com.derashanwari.admin.ui.theme.StatusSuccess
import com.derashanwari.admin.ui.theme.StatusWarning

@Composable
fun DashboardScreen(
    kpis: DashboardKpis,
    ownerEmail: String,
    syncState: String,
    onToggleRestaurantOpen: (Boolean) -> Unit,
    onRefresh: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        SectionHeader(
            title = "Owner Dashboard",
            subtitle = "Signed in as $ownerEmail • Sync: $syncState",
            trailing = {
                FilledTonalIconButton(onClick = onRefresh) {
                    Icon(Icons.Filled.Refresh, contentDescription = "Refresh Dashboard")
                }
            }
        )

        // Restaurant Operational Status Toggle
        BentoCard(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Restaurant Status",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Spacer(Modifier.height(4.dp))
                    StatusPill(
                        label = if (kpis.isRestaurantOpen) "OPEN FOR ORDERS" else "TEMPORARILY CLOSED",
                        color = if (kpis.isRestaurantOpen) StatusSuccess else StatusError
                    )
                }
                Switch(
                    checked = kpis.isRestaurantOpen,
                    onCheckedChange = onToggleRestaurantOpen
                )
            }
        }

        // Row 1: Revenue & Orders
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            KpiTile(
                title = "Daily Revenue",
                value = formatPkr(kpis.dailyRevenuePkr),
                subtitle = "${kpis.completedOrders} completed",
                icon = Icons.Filled.AttachMoney,
                accentColor = AccentEmerald,
                modifier = Modifier.weight(1f)
            )
            KpiTile(
                title = "Orders Today",
                value = kpis.totalOrdersToday.toString(),
                subtitle = "${kpis.cancelledOrders} cancelled",
                icon = Icons.Filled.ReceiptLong,
                accentColor = MaterialTheme.colorScheme.primary,
                modifier = Modifier.weight(1f)
            )
        }

        // Row 2: Pending Payments & Cash Collection
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            KpiTile(
                title = "Pending Payments",
                value = formatPkr(kpis.pendingPaymentsPkr),
                subtitle = "Awaiting settlement",
                icon = Icons.Filled.PendingActions,
                accentColor = StatusWarning,
                modifier = Modifier.weight(1f)
            )
            KpiTile(
                title = "Cash Collection",
                value = formatPkr(kpis.cashCollectionPkr),
                subtitle = "Paid via cash",
                icon = Icons.Filled.Wallet,
                accentColor = AccentGold,
                modifier = Modifier.weight(1f)
            )
        }

        // Row 3: Table Occupancy & Active Staff
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            KpiTile(
                title = "Table Occupancy",
                value = "${kpis.occupiedTables}/${kpis.totalTables}",
                subtitle = "Active dine-in tables",
                icon = Icons.Filled.TableRestaurant,
                accentColor = AccentRoyal,
                modifier = Modifier.weight(1f)
            )
            KpiTile(
                title = "Active Staff",
                value = kpis.activeStaffCount.toString(),
                subtitle = "Authorized Gmail roles",
                icon = Icons.Filled.Groups,
                accentColor = AccentEmerald,
                modifier = Modifier.weight(1f)
            )
        }

        // Orders Pipeline Summary
        BentoCard(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = "Live Orders Pipeline",
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    PipelineStat("Pending", kpis.pendingOrders, StatusWarning)
                    PipelineStat("Preparing", kpis.preparingOrders, AccentRoyal)
                    PipelineStat("Completed", kpis.completedOrders, StatusSuccess)
                    PipelineStat("Cancelled", kpis.cancelledOrders, StatusError)
                }
            }
        }
    }
}

@Composable
private fun PipelineStat(label: String, count: Int, color: androidx.compose.ui.graphics.Color) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            text = count.toString(),
            style = MaterialTheme.typography.headlineMedium,
            color = color,
            fontWeight = FontWeight.Bold
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
