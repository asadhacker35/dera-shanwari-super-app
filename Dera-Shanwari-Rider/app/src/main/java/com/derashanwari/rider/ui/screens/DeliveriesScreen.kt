package com.derashanwari.rider.ui.screens

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.DirectionsBike
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Navigation
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.ShoppingBag
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.rider.data.local.DeliveryAssignmentEntity
import com.derashanwari.rider.data.model.DeliveryStatus
import com.derashanwari.rider.data.model.RiderUiState
import com.derashanwari.rider.ui.components.DeliveryStatusPill
import com.derashanwari.rider.ui.components.OfflineQueueBanner
import com.derashanwari.rider.ui.components.SectionHeaderCard
import com.derashanwari.rider.ui.components.formatShortTime
import com.derashanwari.rider.ui.components.statusDotColor
import com.derashanwari.rider.ui.theme.AccentRoyal
import com.derashanwari.rider.ui.theme.StatusSuccess

private enum class DeliveryFilter(val label: String) {
    ALL("Active"),
    ASSIGNED("Assigned"),
    ACCEPTED("Accepted"),
    PICKED_UP("Picked Up"),
    ON_THE_WAY("On the Way")
}

@Composable
fun DeliveriesScreen(
    uiState: RiderUiState,
    onToggleOnline: (Boolean) -> Unit,
    onAdvanceStatus: (String, DeliveryStatus) -> Unit,
    onManualSync: () -> Unit
) {
    val context = LocalContext.current
    val profile = uiState.riderProfile
    val isOnline = profile?.isOnline ?: false
    var selectedFilter by remember { mutableStateOf(DeliveryFilter.ALL) }

    val filteredDeliveries = remember(uiState.activeDeliveries, selectedFilter) {
        when (selectedFilter) {
            DeliveryFilter.ALL -> uiState.activeDeliveries
            DeliveryFilter.ASSIGNED -> uiState.activeDeliveries.filter { DeliveryStatus.fromWire(it.status) == DeliveryStatus.ASSIGNED }
            DeliveryFilter.ACCEPTED -> uiState.activeDeliveries.filter { DeliveryStatus.fromWire(it.status) == DeliveryStatus.ACCEPTED }
            DeliveryFilter.PICKED_UP -> uiState.activeDeliveries.filter { DeliveryStatus.fromWire(it.status) == DeliveryStatus.PICKED_UP }
            DeliveryFilter.ON_THE_WAY -> uiState.activeDeliveries.filter { DeliveryStatus.fromWire(it.status) == DeliveryStatus.ON_THE_WAY }
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            SectionHeaderCard(
                title = "Deliveries",
                subtitle = if (profile != null) "Rider: ${profile.displayName}" else "Operational dispatch queue",
                trailing = {
                    Surface(
                        modifier = Modifier
                            .clip(CircleShape)
                            .clickable(onClick = onManualSync),
                        shape = CircleShape,
                        color = MaterialTheme.colorScheme.surfaceVariant
                    ) {
                        Box(modifier = Modifier.padding(10.dp)) {
                            Icon(
                                imageVector = Icons.Rounded.Sync,
                                contentDescription = "Sync now",
                                tint = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                }
            )
        }

        // Online / Offline Duty Toggle Card
        item {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(
                        width = 1.dp,
                        color = if (isOnline) StatusSuccess.copy(alpha = 0.45f) else MaterialTheme.colorScheme.outline,
                        shape = RoundedCornerShape(18.dp)
                    ),
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .background(statusDotColor(isOnline).copy(alpha = 0.16f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.DirectionsBike,
                                contentDescription = null,
                                tint = statusDotColor(isOnline)
                            )
                        }
                        Column {
                            Text(
                                text = if (isOnline) "On Duty • Online" else "Off Duty • Offline",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            Text(
                                text = if (isOnline) "Receiving assigned deliveries" else "Toggle on to accept new runs",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    Switch(
                        checked = isOnline,
                        onCheckedChange = onToggleOnline,
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                            checkedTrackColor = StatusSuccess
                        )
                    )
                }
            }
        }

        item {
            OfflineQueueBanner(
                pendingCount = uiState.pendingEvents.size,
                isOffline = uiState.isOfflineBannerVisible
            )
        }

        // Quick operational counts
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                MetricTile(
                    label = "Active",
                    value = uiState.activeDeliveries.size.toString(),
                    modifier = Modifier.weight(1f)
                )
                MetricTile(
                    label = "Completed",
                    value = uiState.completedDeliveries.size.toString(),
                    modifier = Modifier.weight(1f)
                )
                MetricTile(
                    label = "Queued",
                    value = uiState.pendingEvents.size.toString(),
                    modifier = Modifier.weight(1f)
                )
            }
        }

        // Filter row
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                DeliveryFilter.entries.take(4).forEach { filter ->
                    val selected = filter == selectedFilter
                    FilterChip(
                        selected = selected,
                        onClick = { selectedFilter = filter },
                        label = {
                            Text(
                                text = filter.label,
                                style = MaterialTheme.typography.labelMedium,
                                maxLines = 1
                            )
                        },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.2f),
                            selectedLabelColor = MaterialTheme.colorScheme.primary
                        )
                    )
                }
            }
        }

        if (filteredDeliveries.isEmpty()) {
            item {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(18.dp)),
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.surface
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.CheckCircle,
                            contentDescription = null,
                            tint = StatusSuccess,
                            modifier = Modifier.size(36.dp)
                        )
                        Text(
                            text = "No active deliveries in this view",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "Assigned orders will appear here automatically in real time.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        } else {
            items(filteredDeliveries, key = { it.orderId }) { assignment ->
                DeliveryAssignmentCard(
                    assignment = assignment,
                    onCallCustomer = { openDialer(context, assignment.customerPhone) },
                    onNavigate = { openMapsNavigation(context, assignment) },
                    onAdvanceStatus = { next -> onAdvanceStatus(assignment.orderId, next) }
                )
            }
        }
    }
}

@Composable
private fun MetricTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier.border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp)),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            Text(
                text = value,
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun DeliveryAssignmentCard(
    assignment: DeliveryAssignmentEntity,
    onCallCustomer: () -> Unit,
    onNavigate: () -> Unit,
    onAdvanceStatus: (DeliveryStatus) -> Unit
) {
    val status = DeliveryStatus.fromWire(assignment.status)
    val nextStatus = status.nextStatus()
    val nextLabel = status.nextActionLabel()

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(18.dp)),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface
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
                        text = assignment.orderNumber,
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "Updated ${formatShortTime(assignment.updatedAtMs)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                DeliveryStatusPill(status = status, isPendingSync = assignment.isPendingSync)
            }

            InfoRow(
                icon = Icons.Rounded.Person,
                text = buildString {
                    append(assignment.customerName)
                    if (assignment.customerPhone.isNotBlank()) append(" • ${assignment.customerPhone}")
                }
            )
            InfoRow(
                icon = Icons.Rounded.LocationOn,
                text = assignment.deliveryAddress
            )
            InfoRow(
                icon = Icons.Rounded.ShoppingBag,
                text = "${assignment.itemCount} item(s): ${assignment.itemSummary}"
            )

            if (assignment.instructions.isNotBlank()) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant
                ) {
                    Text(
                        text = "Note: ${assignment.instructions}",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(10.dp)
                    )
                }
            }

            // Call & Google Maps actions
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedButton(
                    onClick = onCallCustomer,
                    enabled = assignment.customerPhone.isNotBlank(),
                    modifier = Modifier
                        .weight(1f)
                        .height(44.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Rounded.Call, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Call", maxLines = 1)
                }
                OutlinedButton(
                    onClick = onNavigate,
                    modifier = Modifier
                        .weight(1f)
                        .height(44.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(
                        Icons.Rounded.Navigation,
                        contentDescription = null,
                        tint = AccentRoyal,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Maps", color = AccentRoyal, maxLines = 1)
                }
            }

            if (nextStatus != null && nextLabel != null) {
                val buttonColor = if (nextStatus == DeliveryStatus.DELIVERED) {
                    StatusSuccess
                } else {
                    MaterialTheme.colorScheme.primary
                }
                Button(
                    onClick = { onAdvanceStatus(nextStatus) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = buttonColor)
                ) {
                    Text(
                        text = nextLabel,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

@Composable
private fun InfoRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    text: String
) {
    Row(
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier
                .padding(top = 2.dp)
                .size(17.dp)
        )
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}

private fun openDialer(context: Context, phone: String) {
    if (phone.isBlank()) return
    val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:${phone.trim()}"))
    context.startActivity(intent)
}

private fun openMapsNavigation(context: Context, assignment: DeliveryAssignmentEntity) {
    val uri = if (assignment.deliveryLat != null && assignment.deliveryLng != null) {
        Uri.parse("geo:${assignment.deliveryLat},${assignment.deliveryLng}?q=${assignment.deliveryLat},${assignment.deliveryLng}(${Uri.encode(assignment.orderNumber)})")
    } else {
        Uri.parse("https://www.google.com/maps/search/?api=1&query=${Uri.encode(assignment.deliveryAddress)}")
    }
    val intent = Intent(Intent.ACTION_VIEW, uri)
    runCatching { context.startActivity(intent) }
}
