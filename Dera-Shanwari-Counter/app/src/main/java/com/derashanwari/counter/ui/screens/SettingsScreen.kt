package com.derashanwari.counter.ui.screens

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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Chat
import androidx.compose.material.icons.rounded.LocalOffer
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.Print
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.BuildConfig
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.navigation.CounterRoute
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusError
import com.derashanwari.counter.ui.theme.ThemeMode
import com.derashanwari.counter.ui.theme.WorkspaceAccent

@Composable
fun SettingsScreen(
    repository: CounterRepository,
    onNavigate: (CounterRoute) -> Unit
) {
    val colors = LocalCounterColors.current
    val session by repository.session.collectAsState()
    val themeMode by repository.themeMode.collectAsState()
    val accent by repository.workspaceAccent.collectAsState()
    val printerPrefs by repository.printerPrefs.collectAsState()

    var tcpHost by remember(printerPrefs.tcpHost) { mutableStateOf(printerPrefs.tcpHost) }
    var tcpPort by remember(printerPrefs.tcpPort) { mutableStateOf(printerPrefs.tcpPort.toString()) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader(
                title = "Settings & More",
                subtitle = session?.email ?: "Not signed in"
            )
        }

        // Quick navigation to secondary screens
        item {
            BentoCard {
                Text("Counter Modules", style = MaterialTheme.typography.titleMedium, color = colors.textPrimary)
                Spacer(modifier = Modifier.height(10.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(
                        CounterRoute.WHATSAPP to Icons.Rounded.Chat,
                        CounterRoute.OFFERS to Icons.Rounded.LocalOffer,
                        CounterRoute.AI_CHAT to Icons.Rounded.AutoAwesome,
                        CounterRoute.PRINT_QUEUE to Icons.Rounded.Print,
                        CounterRoute.SYNC_HISTORY to Icons.Rounded.Sync
                    ).forEach { (route, icon) ->
                        Surface(
                            onClick = { onNavigate(route) },
                            shape = RoundedCornerShape(12.dp),
                            color = colors.surfaceMuted,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(icon, contentDescription = null, tint = colors.accent)
                                Spacer(modifier = Modifier.width(12.dp))
                                Text(route.label, style = MaterialTheme.typography.titleSmall, color = colors.textPrimary)
                            }
                        }
                    }
                }
            }
        }

        // Theme Mode
        item {
            BentoCard {
                Text("Appearance", style = MaterialTheme.typography.titleMedium, color = colors.textPrimary)
                Spacer(modifier = Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ThemeMode.entries.forEach { mode ->
                        FilterChip(
                            selected = themeMode == mode,
                            onClick = { repository.setThemeMode(mode) },
                            label = { Text(mode.label) },
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                }
                Spacer(modifier = Modifier.height(12.dp))
                Text("Workspace Accent", style = MaterialTheme.typography.titleSmall, color = colors.textSecondary)
                Spacer(modifier = Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    WorkspaceAccent.entries.forEach { item ->
                        val selected = accent == item
                        Surface(
                            onClick = { repository.setWorkspaceAccent(item) },
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) item.color.copy(alpha = 0.16f) else colors.surfaceMuted,
                            border = BorderStroke(if (selected) 2.dp else 1.dp, if (selected) item.color else colors.border),
                            modifier = Modifier.weight(1f)
                        ) {
                            Column(
                                modifier = Modifier.padding(vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(20.dp)
                                        .clip(CircleShape)
                                        .background(item.color)
                                )
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(item.label, style = MaterialTheme.typography.labelSmall, color = colors.textPrimary)
                            }
                        }
                    }
                }
            }
        }

        // Printer settings
        item {
            BentoCard {
                Text("Thermal Printer", style = MaterialTheme.typography.titleMedium, color = colors.textPrimary)
                Spacer(modifier = Modifier.height(8.dp))
                Text("Paper Width", style = MaterialTheme.typography.labelMedium, color = colors.textSecondary)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(58, 80).forEach { mm ->
                        FilterChip(
                            selected = printerPrefs.paperWidthMm == mm,
                            onClick = { repository.updatePrinterPrefs(printerPrefs.copy(paperWidthMm = mm)) },
                            label = { Text("${mm}mm") },
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                }
                Spacer(modifier = Modifier.height(8.dp))
                Text("Transport", style = MaterialTheme.typography.labelMedium, color = colors.textSecondary)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("rawbt" to "RawBT App", "tcp" to "LAN TCP Relay").forEach { (id, label) ->
                        FilterChip(
                            selected = printerPrefs.transport == id,
                            onClick = { repository.updatePrinterPrefs(printerPrefs.copy(transport = id)) },
                            label = { Text(label) },
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                }
                if (printerPrefs.transport == "tcp") {
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = tcpHost,
                        onValueChange = {
                            tcpHost = it
                            repository.updatePrinterPrefs(printerPrefs.copy(tcpHost = it))
                        },
                        label = { Text("Printer LAN IP") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = tcpPort,
                        onValueChange = {
                            val filtered = it.filter(Char::isDigit)
                            tcpPort = filtered
                            repository.updatePrinterPrefs(printerPrefs.copy(tcpPort = filtered.toIntOrNull() ?: 9100))
                        },
                        label = { Text("TCP Port") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                Spacer(modifier = Modifier.height(10.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Auto-print KOT on order place", style = MaterialTheme.typography.bodyMedium)
                    Switch(
                        checked = printerPrefs.autoPrintKot,
                        onCheckedChange = { repository.updatePrinterPrefs(printerPrefs.copy(autoPrintKot = it)) }
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Auto-print Receipt on settle", style = MaterialTheme.typography.bodyMedium)
                    Switch(
                        checked = printerPrefs.autoPrintReceipt,
                        onCheckedChange = { repository.updatePrinterPrefs(printerPrefs.copy(autoPrintReceipt = it)) }
                    )
                }
            }
        }

        // Account & Sign out
        item {
            BentoCard {
                Text(
                    text = "Signed in as ${session?.displayName ?: "Staff"} (${session?.role ?: "counter"})",
                    style = MaterialTheme.typography.titleSmall,
                    color = colors.textPrimary
                )
                Text(
                    text = "Project: ${BuildConfig.FIREBASE_PROJECT_ID}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary
                )
                Spacer(modifier = Modifier.height(12.dp))
                Button(
                    onClick = { repository.signOut() },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = StatusError,
                        contentColor = Color.White
                    )
                ) {
                    Icon(Icons.Rounded.Logout, contentDescription = null)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Sign Out")
                }
            }
        }
    }
}
