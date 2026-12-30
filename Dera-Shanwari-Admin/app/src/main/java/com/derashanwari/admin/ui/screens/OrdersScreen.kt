package com.derashanwari.admin.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.admin.data.models.AdminOrder
import com.derashanwari.admin.ui.components.BentoCard
import com.derashanwari.admin.ui.components.SectionHeader
import com.derashanwari.admin.ui.components.StatusPill
import com.derashanwari.admin.ui.components.formatPkr
import com.derashanwari.admin.ui.components.formatTime
import com.derashanwari.admin.ui.theme.AccentRoyal
import com.derashanwari.admin.ui.theme.StatusError
import com.derashanwari.admin.ui.theme.StatusSuccess
import com.derashanwari.admin.ui.theme.StatusWarning

@Composable
fun OrdersScreen(
    orders: List<AdminOrder>,
    errorMessage: String?,
    onRefresh: () -> Unit,
    onEmergencyOverride: (orderId: String, newStatus: String, reason: String) -> Unit
) {
    var selectedFilter by remember { mutableStateOf("All") }
    var inspectingOrder by remember { mutableStateOf<AdminOrder?>(null) }
    var overrideStatus by remember { mutableStateOf("completed") }
    var overrideReason by remember { mutableStateOf("") }

    val filters = listOf("All", "pending", "preparing", "ready", "completed", "cancelled", "dine_in", "delivery", "takeaway")
    val filtered = remember(orders, selectedFilter) {
        when (selectedFilter) {
            "All" -> orders
            "dine_in", "delivery", "takeaway" -> orders.filter { it.channel.equals(selectedFilter, ignoreCase = true) }
            else -> orders.filter { it.status.equals(selectedFilter, ignoreCase = true) }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp)
    ) {
        SectionHeader(
            title = "All-Channel Orders",
            subtitle = "${filtered.size} orders shown",
            trailing = {
                FilledTonalIconButton(onClick = onRefresh) {
                    Icon(Icons.Filled.Refresh, contentDescription = "Refresh Orders")
                }
            }
        )

        if (!errorMessage.isNullOrBlank()) {
            Spacer(Modifier.height(8.dp))
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = StatusError.copy(alpha = 0.12f),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Filled.Warning, contentDescription = null, tint = StatusError)
                    Text(errorMessage, color = StatusError, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }

        Spacer(Modifier.height(8.dp))
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            filters.forEach { f ->
                FilterChip(
                    selected = selectedFilter == f,
                    onClick = { selectedFilter = f },
                    label = { Text(f.replace('_', ' ').replaceFirstChar { it.uppercase() }) }
                )
            }
        }

        Spacer(Modifier.height(10.dp))

        if (filtered.isEmpty()) {
            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = "No orders match the current filter. Tap refresh to sync live orders.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(filtered, key = { it.id }) { order ->
                    val statusColor = when (order.status.lowercase()) {
                        "completed" -> StatusSuccess
                        "cancelled" -> StatusError
                        "preparing", "ready" -> AccentRoyal
                        else -> StatusWarning
                    }
                    BentoCard(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                inspectingOrder = order
                                overrideStatus = order.status
                                overrideReason = ""
                            }
                    ) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = order.orderNumber.ifBlank { order.id },
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold
                                )
                                StatusPill(label = order.status, color = statusColor)
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = "${order.customerName} • ${order.channel.uppercase()}" +
                                    if (order.tableNumber.isNotBlank()) " • Table ${order.tableNumber}" else "",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Spacer(Modifier.height(6.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = formatPkr(order.totalPkr),
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.primary
                                )
                                Text(
                                    text = "${order.paymentStatus.uppercase()} (${order.paymentMethod.uppercase()})",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            if (order.overrideReason.isNotBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = "Override: ${order.overrideReason}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = StatusWarning
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    inspectingOrder?.let { order ->
        AlertDialog(
            onDismissRequest = { inspectingOrder = null },
            title = { Text("Order ${order.orderNumber.ifBlank { order.id }}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Customer: ${order.customerName} (${order.customerPhone.ifBlank { "N/A" }})")
                    Text("Channel: ${order.channel.uppercase()} • Placed: ${formatTime(order.createdAt)}")
                    Text("Total: ${formatPkr(order.totalPkr)} • Payment: ${order.paymentStatus.uppercase()}")
                    if (order.items.isNotEmpty()) {
                        Text("Items:", fontWeight = FontWeight.SemiBold)
                        order.items.forEach {
                            Text("• ${it.quantity}× ${it.name} ${if (it.variant.isNotBlank()) "(${it.variant})" else ""} — ${formatPkr(it.unitPricePkr)}")
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text("Emergency Override Status:", fontWeight = FontWeight.SemiBold)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        listOf("pending", "preparing", "ready", "completed", "cancelled").forEach { st ->
                            FilterChip(
                                selected = overrideStatus == st,
                                onClick = { overrideStatus = st },
                                label = { Text(st.uppercase()) }
                            )
                        }
                    }
                    OutlinedTextField(
                        value = overrideReason,
                        onValueChange = { overrideReason = it },
                        label = { Text("Mandatory Audit Reason") },
                        singleLine = false,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onEmergencyOverride(order.id, overrideStatus, overrideReason.trim())
                        inspectingOrder = null
                    },
                    enabled = overrideReason.trim().length >= 3
                ) {
                    Text("Apply Override")
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { inspectingOrder = null }) {
                    Text("Close")
                }
            }
        )
    }
}
