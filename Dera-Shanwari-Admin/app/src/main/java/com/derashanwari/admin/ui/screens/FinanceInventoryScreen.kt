package com.derashanwari.admin.ui.screens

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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.TrendingUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.derashanwari.admin.data.models.ExpenseEntry
import com.derashanwari.admin.data.models.StockAlertItem
import com.derashanwari.admin.ui.components.BentoCard
import com.derashanwari.admin.ui.components.KpiTile
import com.derashanwari.admin.ui.components.SectionHeader
import com.derashanwari.admin.ui.components.StatusPill
import com.derashanwari.admin.ui.components.formatPkr
import com.derashanwari.admin.ui.theme.AccentEmerald
import com.derashanwari.admin.ui.theme.StatusError
import com.derashanwari.admin.ui.theme.StatusWarning

@Composable
fun FinanceInventoryScreen(
    dailyRevenuePkr: Double,
    expenses: List<ExpenseEntry>,
    stockAlerts: List<StockAlertItem>,
    onAddExpense: (title: String, category: String, amountPkr: Double) -> Unit
) {
    var showExpenseDialog by remember { mutableStateOf(false) }
    val totalExpenses = expenses.sumOf { it.amountPkr }
    val netProfit = dailyRevenuePkr - totalExpenses

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            SectionHeader(
                title = "Finance & Inventory",
                subtitle = "Revenue, expenses, low-stock alerts & daily report",
                trailing = {
                    Button(onClick = { showExpenseDialog = true }) {
                        Icon(Icons.Filled.Add, contentDescription = null)
                        Text(" Expense")
                    }
                }
            )
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KpiTile(
                    title = "Revenue",
                    value = formatPkr(dailyRevenuePkr),
                    subtitle = "Paid & settled",
                    icon = Icons.Filled.TrendingUp,
                    accentColor = AccentEmerald,
                    modifier = Modifier.weight(1f)
                )
                KpiTile(
                    title = "Expenses",
                    value = formatPkr(totalExpenses),
                    subtitle = "${expenses.size} entries",
                    icon = Icons.Filled.AccountBalanceWallet,
                    accentColor = StatusWarning,
                    modifier = Modifier.weight(1f)
                )
            }
        }

        item {
            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text("Net Daily Report", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(
                            text = formatPkr(netProfit),
                            style = MaterialTheme.typography.headlineMedium,
                            color = if (netProfit >= 0) AccentEmerald else StatusError,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    StatusPill(
                        label = if (netProfit >= 0) "PROFIT" else "DEFICIT",
                        color = if (netProfit >= 0) AccentEmerald else StatusError
                    )
                }
            }
        }

        item {
            Spacer(Modifier.height(4.dp))
            SectionHeader(title = "Low Stock Alerts", subtitle = "${stockAlerts.size} items below reorder threshold")
        }

        items(stockAlerts, key = { it.id }) { stock ->
            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(Icons.Filled.Inventory2, contentDescription = null, tint = StatusError)
                        Column {
                            Text(stock.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            Text("Reorder at ${stock.reorderThreshold} ${stock.unit}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    StatusPill(label = "${stock.currentQty} ${stock.unit}", color = StatusError)
                }
            }
        }

        item {
            Spacer(Modifier.height(4.dp))
            SectionHeader(title = "Expense Ledger", subtitle = "Recent operational spend")
        }

        items(expenses, key = { it.id }) { exp ->
            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(exp.title, style = MaterialTheme.typography.titleMedium)
                        Text("${exp.category} • ${exp.dateLabel}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text(formatPkr(exp.amountPkr), style = MaterialTheme.typography.titleMedium, color = StatusWarning, fontWeight = FontWeight.Bold)
                }
            }
        }
    }

    if (showExpenseDialog) {
        var title by remember { mutableStateOf("") }
        var category by remember { mutableStateOf("Kitchen") }
        var amountText by remember { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showExpenseDialog = false },
            title = { Text("Record Expense") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("Category") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(
                        value = amountText,
                        onValueChange = { amountText = it },
                        label = { Text("Amount (PKR)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                val amount = amountText.toDoubleOrNull() ?: 0.0
                Button(
                    onClick = {
                        onAddExpense(title.trim(), category.trim().ifBlank { "General" }, amount)
                        showExpenseDialog = false
                    },
                    enabled = title.isNotBlank() && amount > 0
                ) { Text("Save") }
            },
            dismissButton = {
                OutlinedButton(onClick = { showExpenseDialog = false }) { Text("Cancel") }
            }
        )
    }
}
