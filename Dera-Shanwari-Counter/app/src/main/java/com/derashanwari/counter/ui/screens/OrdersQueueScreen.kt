package com.derashanwari.counter.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowForward
import androidx.compose.material.icons.rounded.DeliveryDining
import androidx.compose.material.icons.rounded.Payments
import androidx.compose.material.icons.rounded.Print
import androidx.compose.material.icons.rounded.Receipt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.model.CounterOrder
import com.derashanwari.counter.data.model.OrderStatus
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.components.StatusPill
import com.derashanwari.counter.ui.theme.AccentEmerald
import com.derashanwari.counter.ui.theme.AccentGold
import com.derashanwari.counter.ui.theme.AccentRoyal
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusError
import com.derashanwari.counter.ui.theme.StatusWarning
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

@Composable
fun OrdersQueueScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val scope = rememberCoroutineScope()
    val orders by repository.orders.collectAsState()

    var selectedStage by remember { mutableStateOf<OrderStatus?>(null) }
    var riderDialogOrder by remember { mutableStateOf<CounterOrder?>(null) }
    var paymentDialogOrder by remember { mutableStateOf<CounterOrder?>(null) }

    val stages = remember { OrderStatus.entries }
    val filtered = remember(orders, selectedStage) {
        if (selectedStage == null) orders else orders.filter { it.status == selectedStage }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas)
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Spacer(modifier = Modifier.height(12.dp))
            Row(modifier = Modifier.fillMaxWidth()) {
                Spacer(modifier = Modifier.width(16.dp))
                Column(modifier = Modifier.weight(1f)) {
                    SectionHeader(
                        title = "Orders Pipeline",
                        subtitle = "8-stage live kitchen & dispatch queue"
                    )
                }
                Spacer(modifier = Modifier.width(16.dp))
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Spacer(modifier = Modifier.width(8.dp))
                FilterChip(
                    selected = selectedStage == null,
                    onClick = { selectedStage = null },
                    label = { Text("ALL (${orders.size})") },
                    shape = RoundedCornerShape(12.dp)
                )
                stages.forEach { stage ->
                    val count = orders.count { it.status == stage }
                    FilterChip(
                        selected = selectedStage == stage,
                        onClick = { selectedStage = stage },
                        label = { Text("${stage.label} ($count)") },
                        shape = RoundedCornerShape(12.dp)
                    )
                }
                Spacer(modifier = Modifier.width(8.dp))
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(filtered, key = { it.id }) { order ->
                val stageColor = statusColor(order.status, colors.accent)
                val elapsed = elapsedMinutesLabel(order.createdAtIso)
                BentoCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "#${order.orderNumber} • ${order.orderType.label}",
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.textPrimary
                            )
                            Text(
                                text = buildString {
                                    if (order.tableNumber != null) append("Table ${order.tableNumber} • ")
                                    if (order.customerName.isNotBlank()) append("${order.customerName} • ")
                                    append(elapsed)
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary
                            )
                        }
                        StatusPill(order.status.label, stageColor)
                    }

                    Spacer(modifier = Modifier.height(8.dp))
                    order.items.take(4).forEach { item ->
                        Text(
                            text = "${item.quantity}x ${item.name}${if (item.variantName.isNotBlank()) " (${item.variantName})" else ""}",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textPrimary
                        )
                    }
                    if (order.items.size > 4) {
                        Text(
                            text = "+${order.items.size - 4} more items",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary
                        )
                    }

                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "PKR ${order.totalPkr}",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = colors.accent
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            StatusPill(
                                text = if (order.paid) "PAID (${order.paymentMethod.uppercase()})" else "UNPAID",
                                color = if (order.paid) AccentEmerald else StatusWarning
                            )
                            if (order.assignedRider.isNotBlank()) {
                                StatusPill("RIDER: ${order.assignedRider}", AccentRoyal)
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        val nextStage = order.status.nextStage()
                        if (nextStage != null) {
                            Button(
                                onClick = { repository.bumpOrderOfflineFirst(order.id, nextStage) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accent,
                                    contentColor = colors.onBrandPrimary
                                )
                            ) {
                                Text("→ ${nextStage.label}", style = MaterialTheme.typography.labelMedium)
                                Spacer(modifier = Modifier.width(4.dp))
                                Icon(Icons.Rounded.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
                            }
                        }
                        if (!order.paid) {
                            OutlinedButton(
                                onClick = { paymentDialogOrder = order },
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Rounded.Payments, contentDescription = "Pay", modifier = Modifier.size(16.dp))
                            }
                        }
                        OutlinedButton(
                            onClick = { riderDialogOrder = order },
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Rounded.DeliveryDining, contentDescription = "Rider", modifier = Modifier.size(16.dp))
                        }
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = { scope.launch { repository.printKotForOrder(order) } },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Rounded.Print, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Print KOT")
                        }
                        OutlinedButton(
                            onClick = { scope.launch { repository.printReceiptForOrder(order) } },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Rounded.Receipt, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Receipt")
                        }
                    }
                }
            }
        }
    }

    riderDialogOrder?.let { order ->
        var riderName by remember(order.id) { mutableStateOf(order.assignedRider) }
        AlertDialog(
            onDismissRequest = { riderDialogOrder = null },
            title = { Text("Assign Rider — #${order.orderNumber}") },
            text = {
                OutlinedTextField(
                    value = riderName,
                    onValueChange = { riderName = it },
                    label = { Text("Rider Name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            dismissButton = { TextButton(onClick = { riderDialogOrder = null }) { Text("Cancel") } },
            confirmButton = {
                Button(onClick = {
                    repository.assignRiderOfflineFirst(order.id, riderName)
                    riderDialogOrder = null
                }) { Text("Assign") }
            }
        )
    }

    paymentDialogOrder?.let { order ->
        AlertDialog(
            onDismissRequest = { paymentDialogOrder = null },
            title = { Text("Collect Payment — PKR ${order.totalPkr}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("cash", "card", "jazzcash", "easypaisa", "bank").forEach { method ->
                        Button(
                            onClick = {
                                repository.collectOrderPaymentOfflineFirst(order.id, method)
                                paymentDialogOrder = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Mark PAID via ${method.uppercase()}")
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { paymentDialogOrder = null }) { Text("Close") }
            }
        )
    }
}

private fun statusColor(status: OrderStatus, accent: Color): Color = when (status) {
    OrderStatus.NEW -> AccentRoyal
    OrderStatus.ACCEPTED -> AccentGold
    OrderStatus.SENT_TO_KITCHEN -> accent
    OrderStatus.PREPARING -> StatusWarning
    OrderStatus.READY -> AccentEmerald
    OrderStatus.DISPATCH -> AccentRoyal
    OrderStatus.COMPLETED -> AccentEmerald
    OrderStatus.CANCELLED -> StatusError
}

private fun elapsedMinutesLabel(iso: String): String {
    if (iso.isBlank()) return "just now"
    return runCatching {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        val parsed = fmt.parse(iso.take(19)) ?: return "now"
        val mins = ((System.currentTimeMillis() - parsed.time) / 60_000L).coerceAtLeast(0L)
        if (mins < 60) "${mins}m ago" else "${mins / 60}h ${mins % 60}m ago"
    }.getOrDefault("recent")
}
