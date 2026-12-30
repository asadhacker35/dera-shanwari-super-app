package com.derashanwari.customer.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.customer.data.model.CustomerOrder
import com.derashanwari.customer.data.model.OrderStage
import com.derashanwari.customer.ui.theme.DsCardRadius
import com.derashanwari.customer.ui.theme.DsControlRadius
import com.derashanwari.customer.ui.theme.LocalDsColors
import com.derashanwari.customer.ui.theme.StatusSuccess
import com.derashanwari.customer.ui.theme.StatusWarning
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun OrderTrackingScreen(
    orders: List<CustomerOrder>,
    onRefreshStatus: () -> Unit,
    onReorder: (CustomerOrder) -> Unit
) {
    val colors = LocalDsColors.current
    val dateFmt = SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault())

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Text(
                        text = "Track Orders",
                        style = MaterialTheme.typography.headlineMedium,
                        color = colors.text
                    )
                    Text(
                        text = "Live 5-stage status & order history",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted
                    )
                }
                IconButton(onClick = onRefreshStatus) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Refresh status",
                        tint = colors.accent
                    )
                }
            }
        }

        if (orders.isEmpty()) {
            item {
                Surface(
                    shape = RoundedCornerShape(DsCardRadius),
                    color = colors.surface,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.padding(28.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ReceiptLong,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(38.dp)
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "No orders placed yet",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Text(
                            text = "Your live order progress and reorder history will appear here.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted
                        )
                    }
                }
            }
        } else {
            items(orders, key = { it.localId }) { order ->
                val isSynced = order.syncStatus == "SYNCED"
                Surface(
                    shape = RoundedCornerShape(DsCardRadius),
                    color = colors.surface,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(
                                    text = if (order.orderNumber.isNotBlank()) {
                                        "Order #${order.orderNumber}"
                                    } else {
                                        "Draft #${order.localId.take(6).uppercase()}"
                                    },
                                    style = MaterialTheme.typography.titleLarge,
                                    color = colors.text
                                )
                                Text(
                                    text = "${order.serviceType.label} · ${dateFmt.format(Date(order.createdAtMs))}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = colors.textMuted
                                )
                            }
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = if (isSynced) StatusSuccess.copy(alpha = 0.14f) else StatusWarning.copy(alpha = 0.14f)
                            ) {
                                Text(
                                    text = if (isSynced) "SYNCED" else "PENDING SYNC",
                                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                                    color = if (isSynced) StatusSuccess else StatusWarning,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                        }

                        // 5-Stage Lifecycle Stepper
                        StageStepper(currentStage = order.stage)

                        // Items summary
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            order.items.forEach { line ->
                                val v = if (line.variantLabel.isNotBlank()) " (${line.variantLabel})" else ""
                                Text(
                                    text = "${line.quantity}x ${line.name}$v",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = colors.textMuted
                                )
                            }
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "Total: Rs. ${order.totalPkr}",
                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                color = colors.accent
                            )
                            OutlinedButton(
                                onClick = { onReorder(order) },
                                shape = RoundedCornerShape(DsControlRadius),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.accent)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Replay,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text("Reorder")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StageStepper(currentStage: OrderStage) {
    val colors = LocalDsColors.current
    val stages = OrderStage.entries
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        stages.forEachIndexed { idx, stage ->
            val reached = idx <= currentStage.stepIndex
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.weight(1f)
            ) {
                Box(
                    modifier = Modifier
                        .size(24.dp)
                        .clip(CircleShape)
                        .background(if (reached) colors.accent else colors.surface2),
                    contentAlignment = Alignment.Center
                ) {
                    if (reached) {
                        Icon(
                            imageVector = Icons.Rounded.Check,
                            contentDescription = null,
                            tint = colors.onBrandPrimary,
                            modifier = Modifier.size(14.dp)
                        )
                    } else {
                        Text(
                            text = "${idx + 1}",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.textMuted
                        )
                    }
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    text = when (stage) {
                        OrderStage.NEW -> "New"
                        OrderStage.PREPARING -> "Prep"
                        OrderStage.READY -> "Ready"
                        OrderStage.DISPATCH -> "Dispatch"
                        OrderStage.COMPLETE -> "Done"
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = if (reached) colors.text else colors.textMuted
                )
            }
        }
    }
}
