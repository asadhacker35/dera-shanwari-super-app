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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.TableRestaurant
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.waiter.data.model.DiningOrder
import com.derashanwari.waiter.data.model.RestaurantTable
import com.derashanwari.waiter.data.repository.WaiterRepository
import com.derashanwari.waiter.ui.theme.StatusAvailable
import com.derashanwari.waiter.ui.theme.StatusBilling
import com.derashanwari.waiter.ui.theme.StatusOccupied
import com.derashanwari.waiter.ui.theme.StatusReserved
import kotlinx.coroutines.launch

@Composable
fun TablesGridScreen(
    tables: List<RestaurantTable>,
    orders: List<DiningOrder>,
    repository: WaiterRepository,
    onTableSelected: (RestaurantTable) -> Unit
) {
    val scope = rememberCoroutineScope()
    var selectedFloor by remember { mutableStateOf("All") }

    val floors = remember(tables) {
        listOf("All") + tables.map { it.floor }.distinct().sorted()
    }

    val filteredTables = remember(tables, selectedFloor) {
        if (selectedFloor == "All") tables
        else tables.filter { it.floor.equals(selectedFloor, ignoreCase = true) }
    }

    val activeOrdersByTableId = remember(orders) {
        orders
            .filter { it.status !in setOf("paid", "completed", "cancelled") }
            .associateBy { it.tableId }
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
                    text = "Floor Tables",
                    style = MaterialTheme.typography.headlineSmall,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Text(
                    text = "${tables.count { it.isOccupied }} occupied • ${tables.count { !it.isOccupied }} open",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            IconButton(onClick = { scope.launch { repository.refreshTables() } }) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh Tables")
            }
        }

        Spacer(Modifier.height(10.dp))

        // Floor filter chips
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(floors) { floor ->
                FilterChip(
                    selected = selectedFloor == floor,
                    onClick = { selectedFloor = floor },
                    label = { Text(floor) }
                )
            }
        }

        Spacer(Modifier.height(12.dp))

        if (filteredTables.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        imageVector = Icons.Default.TableRestaurant,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(48.dp)
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "No tables loaded yet",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = "Tap Refresh above to sync floor layout from Firestore.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 152.dp),
                contentPadding = PaddingValues(bottom = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(filteredTables, key = { it.id }) { table ->
                    val activeOrder = activeOrdersByTableId[table.id]
                    TableBentoCard(
                        table = table,
                        activeOrder = activeOrder,
                        onClick = { onTableSelected(table) }
                    )
                }
            }
        }
    }
}

@Composable
private fun TableBentoCard(
    table: RestaurantTable,
    activeOrder: DiningOrder?,
    onClick: () -> Unit
) {
    // Strict waiter permission invariant: NO release/clear occupied table action is exposed here.
    val statusColor = when {
        table.status.equals("billing", ignoreCase = true) -> StatusBilling
        table.status.equals("reserved", ignoreCase = true) -> StatusReserved
        table.isOccupied || activeOrder != null -> StatusOccupied
        else -> StatusAvailable
    }
    val statusLabel = when {
        table.status.equals("billing", ignoreCase = true) -> "Billing"
        table.status.equals("reserved", ignoreCase = true) -> "Reserved"
        table.isOccupied || activeOrder != null -> "Occupied"
        else -> "Available"
    }

    Card(
        onClick = onClick,
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(
            width = if (activeOrder != null) 1.5.dp else 1.dp,
            color = if (activeOrder != null) statusColor.copy(alpha = 0.65f) else MaterialTheme.colorScheme.outline
        )
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = if (table.number > 0) "T-${table.number}" else table.label,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = statusColor.copy(alpha = 0.14f)
                ) {
                    Text(
                        text = statusLabel,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = statusColor
                    )
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Groups,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = "${table.capacity} seats • ${table.floor}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            if (activeOrder != null) {
                Text(
                    text = "${activeOrder.orderNumber} • PKR ${activeOrder.totalPkr.toInt()}",
                    style = MaterialTheme.typography.labelLarge,
                    color = statusColor
                )
                Text(
                    text = "Tap to add items / KOT",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                Text(
                    text = "Tap to open order",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}
