package com.derashanwari.counter.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.model.RestaurantTable
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.components.StatusPill
import com.derashanwari.counter.ui.theme.AccentEmerald
import com.derashanwari.counter.ui.theme.AccentGold
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusWarning

@Composable
fun TablesScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val tables by repository.tables.collectAsState()

    var filter by remember { mutableStateOf("All") }
    var transferFrom by remember { mutableStateOf<RestaurantTable?>(null) }
    var settleTable by remember { mutableStateOf<RestaurantTable?>(null) }

    val filtered = remember(tables, filter) {
        when (filter) {
            "Occupied" -> tables.filter { it.status == "occupied" }
            "Free" -> tables.filter { it.status == "free" }
            else -> tables
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas)
            .padding(horizontal = 16.dp)
    ) {
        Spacer(modifier = Modifier.height(16.dp))
        SectionHeader(
            title = "Floor & Tables",
            subtitle = "Transfer, reserve, or settle tables offline-first"
        )
        Spacer(modifier = Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("All", "Occupied", "Free").forEach { tab ->
                val count = when (tab) {
                    "Occupied" -> tables.count { it.status == "occupied" }
                    "Free" -> tables.count { it.status == "free" }
                    else -> tables.size
                }
                FilterChip(
                    selected = filter == tab,
                    onClick = { filter = tab },
                    label = { Text("$tab ($count)") },
                    shape = RoundedCornerShape(12.dp)
                )
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(filtered, key = { it.id }) { table ->
                val pillColor = when (table.status) {
                    "occupied" -> StatusWarning
                    "reserved" -> AccentGold
                    else -> AccentEmerald
                }
                BentoCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(
                                text = table.name,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = colors.textPrimary
                            )
                            Text(
                                text = "Seats ${table.capacity}" +
                                    if (table.status == "occupied") " • PKR ${table.currentTotalPkr}" else "",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary
                            )
                        }
                        StatusPill(table.status.uppercase(), pillColor)
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (table.status == "occupied") {
                            OutlinedButton(
                                onClick = { transferFrom = table },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp)
                            ) { Text("Transfer") }
                            Button(
                                onClick = { settleTable = table },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accent,
                                    contentColor = colors.onBrandPrimary
                                )
                            ) { Text("Settle & Free") }
                        } else {
                            OutlinedButton(
                                onClick = { repository.toggleReserveTableOfflineFirst(table.id) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Text(if (table.status == "reserved") "Release Reserve" else "Reserve Table")
                            }
                            Button(
                                onClick = { repository.selectTableNumber(table.number) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accent,
                                    contentColor = colors.onBrandPrimary
                                )
                            ) { Text("Select for POS") }
                        }
                    }
                }
            }
        }
    }

    transferFrom?.let { from ->
        val freeTargets = tables.filter { it.status == "free" && it.id != from.id }
        AlertDialog(
            onDismissRequest = { transferFrom = null },
            title = { Text("Transfer ${from.name} to…") },
            text = {
                if (freeTargets.isEmpty()) {
                    Text("No free tables available right now.")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        freeTargets.forEach { target ->
                            Surface(
                                onClick = {
                                    repository.transferTableOfflineFirst(from.id, target.id)
                                    transferFrom = null
                                },
                                shape = RoundedCornerShape(12.dp),
                                color = colors.surfaceMuted,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(14.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(target.name, style = MaterialTheme.typography.titleSmall)
                                    Text("${target.capacity} seats", style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { transferFrom = null }) { Text("Close") }
            }
        )
    }

    settleTable?.let { tbl ->
        var discountInput by remember(tbl.id) { mutableStateOf("0") }
        var paymentMethod by remember(tbl.id) { mutableStateOf("cash") }
        val discount = discountInput.toIntOrNull()?.coerceAtLeast(0) ?: 0
        val netTotal = (tbl.currentTotalPkr - discount).coerceAtLeast(0)

        AlertDialog(
            onDismissRequest = { settleTable = null },
            title = { Text("Settle ${tbl.name}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Bill: PKR ${tbl.currentTotalPkr}  →  Net: PKR $netTotal",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold
                    )
                    OutlinedTextField(
                        value = discountInput,
                        onValueChange = { discountInput = it.filter(Char::isDigit) },
                        label = { Text("Discount (PKR)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("cash", "card", "jazzcash").forEach { method ->
                            FilterChip(
                                selected = paymentMethod == method,
                                onClick = { paymentMethod = method },
                                label = { Text(method.uppercase()) }
                            )
                        }
                    }
                }
            },
            dismissButton = { TextButton(onClick = { settleTable = null }) { Text("Cancel") } },
            confirmButton = {
                Button(
                    onClick = {
                        repository.settleAndReleaseTableWithDiscountOfflineFirst(
                            tableId = tbl.id,
                            discountPkr = discount,
                            paymentMethod = paymentMethod
                        )
                        settleTable = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                ) {
                    Spacer(modifier = Modifier.width(2.dp))
                    Text("Settle & Release")
                }
            }
        )
    }
}
