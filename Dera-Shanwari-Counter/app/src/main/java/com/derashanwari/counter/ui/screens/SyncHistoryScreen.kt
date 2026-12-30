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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.components.StatusPill
import com.derashanwari.counter.ui.theme.AccentEmerald
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusError
import com.derashanwari.counter.ui.theme.StatusWarning
import kotlinx.coroutines.launch

@Composable
fun SyncHistoryScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val scope = rememberCoroutineScope()
    val outbox by repository.outbox.collectAsState()

    val pendingCount = outbox.count { it.status == "pending" }
    val syncedCount = outbox.count { it.status == "synced" }
    val failedCount = outbox.count { it.status == "failed" }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader(
                title = "Sync History & Outbox",
                subtitle = "Pending: $pendingCount • Synced: $syncedCount • Failed: $failedCount"
            )
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = { scope.launch { repository.flushOutboxPending() } },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = colors.onBrandPrimary
                    )
                ) {
                    Icon(Icons.Rounded.Sync, contentDescription = null)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Sync Now")
                }
                if (failedCount > 0) {
                    OutlinedButton(
                        onClick = { repository.retryFailedSync() },
                        shape = RoundedCornerShape(12.dp)
                    ) { Text("Retry Failed") }
                }
            }
        }

        if (outbox.isEmpty()) {
            item {
                BentoCard {
                    Text(
                        text = "SQLite outbox is empty. All offline-first mutations will appear here with truthful sync status.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textSecondary
                    )
                }
            }
        }

        items(outbox, key = { it.id }) { rec ->
            val pillColor = when (rec.status) {
                "synced" -> AccentEmerald
                "failed" -> StatusError
                else -> StatusWarning
            }
            BentoCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "${rec.entityType.uppercase()} • ${rec.action.uppercase()}",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.textPrimary
                        )
                        Text(
                            text = "ID: ${rec.entityId.take(12)} • Attempts: ${rec.attempts}",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary
                        )
                    }
                    StatusPill(rec.status.uppercase(), pillColor)
                }
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = rec.createdAtIso.take(19).replace('T', ' '),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary
                )
                if (rec.lastError.isNotBlank()) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Error: ${rec.lastError}",
                        style = MaterialTheme.typography.bodySmall,
                        color = StatusError
                    )
                }
            }
        }
    }
}
