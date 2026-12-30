package com.derashanwari.waiter.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Kitchen
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.waiter.data.model.DiningOrder
import com.derashanwari.waiter.data.model.PaperWidth
import com.derashanwari.waiter.data.repository.WaiterRepository
import com.derashanwari.waiter.printing.RawBtPrinterManager
import com.derashanwari.waiter.ui.theme.StatusAvailable
import com.derashanwari.waiter.ui.theme.StatusBilling
import com.derashanwari.waiter.ui.theme.StatusOccupied
import com.derashanwari.waiter.ui.theme.StatusReserved
import kotlinx.coroutines.launch

@Composable
fun ActiveOrdersScreen(
    orders: List<DiningOrder>,
    paperWidth: PaperWidth,
    repository: WaiterRepository,
    onFeedback: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val activeOrders = remember(orders) {
        orders.filter { it.status !in setOf("paid", "completed", "cancelled") }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text(
                    text = "Active Orders",
                    style = MaterialTheme.typography.headlineSmall,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Text(
                    text = "${activeOrders.size} open dine-in ticket${if (activeOrders.size == 1) "" else "s"}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            IconButton(onClick = { scope.launch { repository.refreshOrders() } }) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh Orders")
            }
        }

        Spacer(Modifier.height(10.dp))

        if (activeOrders.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        imageVector = Icons.Default.ReceiptLong,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(48.dp)
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "No active dine-in orders",
                        style = MaterialTheme.typography.titleMedium
                    )
                    Text(
                        text = "Select a table from the Tables tab to take an order.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 24.dp)
            ) {
                items(activeOrders, key = { it.id }) { order ->
                    ActiveOrderCard(
                        order = order,
                        onSendToKitchen = {
                            scope.launch {
                                repository.updateOrderStatus(order, "preparing")
                                    .onSuccess {
                                        RawBtPrinterManager.printKot(context, it, it.items, paperWidth)
                                        onFeedback("Sent ${it.orderNumber} to kitchen")
                                    }
                                    .onFailure { onFeedback(it.localizedMessage ?: "Update failed") }
                            }
                        },
                        onMarkServed = {
                            scope.launch {
                                repository.updateOrderStatus(order, "served")
                                    .onSuccess { onFeedback("Marked ${it.orderNumber} as served") }
                                    .onFailure { onFeedback(it.localizedMessage ?: "Update failed") }
                            }
                        },
                        onPrintBill = {
                            RawBtPrinterManager.printTableBill(context, order, paperWidth)
                                .onSuccess { onFeedback("Table bill sent to RawBT") }
                                .onFailure { onFeedback(it.localizedMessage ?: "Print failed") }
                        },
                        onReprintKot = {
                            RawBtPrinterManager.printKot(context, order, order.items, paperWidth)
                                .onSuccess { onFeedback("KOT reprinted via RawBT") }
                                .onFailure { onFeedback(it.localizedMessage ?: "Print failed") }
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun ActiveOrderCard(
    order: DiningOrder,
    onSendToKitchen: () -> Unit,
    onMarkServed: () -> Unit,
    onPrintBill: () -> Unit,
    onReprintKot: () -> Unit
) {
    val badgeColor = when (order.status.lowercase()) {
        "pending" -> StatusBilling
        "preparing" -> StatusOccupied
        "ready" -> StatusReserved
        "served" -> StatusAvailable
        else -> MaterialTheme.colorScheme.primary
    }

    Card(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = "Table ${order.tableNumber} • ${order.orderNumber}",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = "${order.items.sumOf { it.quantity }} items • PKR ${order.totalPkr.toInt()}" +
                            if (!order.isSynced) " • Offline Queued" else "",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (!order.isSynced) StatusBilling else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = badgeColor.copy(alpha = 0.14f)
                ) {
                    Text(
                        text = order.status.replaceFirstChar { it.uppercase() },
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = badgeColor
                    )
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                order.items.take(5).forEach { item ->
                    val variantLabel = if (!item.variantName.isNullOrBlank()) " (${item.variantName})" else ""
                    Text(
                        text = "• ${item.quantity}x ${item.name}$variantLabel",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
                if (order.items.size > 5) {
                    Text(
                        text = "+${order.items.size - 5} more item(s)",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (order.status.equals("pending", ignoreCase = true)) {
                    Button(
                        onClick = onSendToKitchen,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.Kitchen, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Send to Kitchen", maxLines = 1)
                    }
                } else if (!order.status.equals("served", ignoreCase = true)) {
                    Button(
                        onClick = onMarkServed,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.CheckCircle, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Mark Served", maxLines = 1)
                    }
                }

                OutlinedButton(
                    onClick = onReprintKot,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Reprint KOT", maxLines = 1)
                }
            }

            OutlinedButton(
                onClick = onPrintBill,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(Icons.Default.ReceiptLong, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Print Bill")
            }
        }
    }
}
