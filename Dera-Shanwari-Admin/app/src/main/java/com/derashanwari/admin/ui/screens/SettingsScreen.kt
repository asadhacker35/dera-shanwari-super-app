package com.derashanwari.admin.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.admin.BuildConfig
import com.derashanwari.admin.data.models.SyncStatus
import com.derashanwari.admin.ui.components.BentoCard
import com.derashanwari.admin.ui.components.SectionHeader
import com.derashanwari.admin.ui.components.StatusPill
import com.derashanwari.admin.ui.components.formatTime
import com.derashanwari.admin.ui.theme.StatusError
import com.derashanwari.admin.ui.theme.StatusSuccess
import com.derashanwari.admin.ui.theme.ThemeMode
import com.derashanwari.admin.ui.theme.WorkspaceAccent

@Composable
fun SettingsScreen(
    ownerEmail: String,
    ownerDisplayName: String,
    themeMode: ThemeMode,
    accent: WorkspaceAccent,
    syncStatus: SyncStatus,
    onSelectThemeMode: (ThemeMode) -> Unit,
    onSelectAccent: (WorkspaceAccent) -> Unit,
    onForceSync: () -> Unit,
    onSignOut: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        SectionHeader(
            title = "Settings & Profile",
            subtitle = "Theme, workspace accents, sync monitor & session"
        )

        // Super Admin Profile Card
        BentoCard(modifier = Modifier.fillMaxWidth()) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(52.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        Icons.Filled.AdminPanelSettings,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(28.dp)
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = ownerDisplayName.ifBlank { "Super Admin Owner" },
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = ownerEmail,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(4.dp))
                    StatusPill(label = "PRIMARY OWNER", color = StatusSuccess)
                }
            }
        }

        // Theme Mode Selector
        BentoCard(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Text("Appearance", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ThemeMode.entries.forEach { mode ->
                        FilterChip(
                            selected = themeMode == mode,
                            onClick = { onSelectThemeMode(mode) },
                            label = { Text(mode.label) }
                        )
                    }
                }
                Spacer(Modifier.height(14.dp))
                Text("Workspace Accent", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(10.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    WorkspaceAccent.entries.forEach { item ->
                        val selected = accent == item
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.clickable { onSelectAccent(item) }
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(44.dp)
                                    .clip(CircleShape)
                                    .background(item.primary)
                                    .border(
                                        width = if (selected) 3.dp else 1.dp,
                                        color = if (selected) MaterialTheme.colorScheme.onBackground else Color.Transparent,
                                        shape = CircleShape
                                    ),
                                contentAlignment = Alignment.Center
                            ) {
                                if (selected) {
                                    Icon(Icons.Filled.Check, contentDescription = item.label, tint = Color.White)
                                }
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(item.label, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
        }

        // Sync Monitor
        BentoCard(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Sync Monitor", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    StatusPill(
                        label = syncStatus.state,
                        color = if (syncStatus.lastError == null) StatusSuccess else StatusError
                    )
                }
                Spacer(Modifier.height(6.dp))
                Text("Last Sync: ${formatTime(syncStatus.lastSyncMs)}", style = MaterialTheme.typography.bodyMedium)
                Text("Pending Queue: ${syncStatus.pendingQueueCount} operations", style = MaterialTheme.typography.bodyMedium)
                Text("Database: ${BuildConfig.FIRESTORE_DATABASE_ID}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (!syncStatus.lastError.isNullOrBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text("Error: ${syncStatus.lastError}", color = StatusError, style = MaterialTheme.typography.bodyMedium)
                }
                Spacer(Modifier.height(10.dp))
                OutlinedButton(onClick = onForceSync, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Filled.Sync, contentDescription = null)
                    Text("  Force Sync Now")
                }
            }
        }

        // Sign Out
        Button(
            onClick = onSignOut,
            colors = ButtonDefaults.buttonColors(containerColor = StatusError),
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
        ) {
            Icon(Icons.Filled.Logout, contentDescription = null, tint = Color.White)
            Text("  Sign Out", color = Color.White, fontWeight = FontWeight.SemiBold)
        }
    }
}
