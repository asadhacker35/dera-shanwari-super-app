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
import androidx.compose.material.icons.rounded.Print
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.components.StatusPill
import com.derashanwari.counter.ui.theme.AccentEmerald
import com.derashanwari.counter.ui.theme.AccentRoyal
import com.derashanwari.counter.ui.theme.LocalCounterColors
import com.derashanwari.counter.ui.theme.StatusError
import com.derashanwari.counter.ui.theme.StatusWarning

@Composable
fun PrintQueueScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val printJobs by repository.printJobs.collectAsState()
    val printerPrefs by repository.printerPrefs.collectAsState()
    val rawBtReady = repository.printerManager.isRawBtInstalled()

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader(
                title = "Print Queue",
                subtitle = "RawBT ${printerPrefs.paperWidthMm}mm • ${printerPrefs.transport.uppercase()}",
                trailing = {
                    OutlinedButton(
                        onClick = { repository.refreshLocalQueues() },
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "Refresh")
                    }
                }
            )
        }

        item {
            BentoCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "RawBT Service (ru.a402d.rawbtprinter)",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.textPrimary
                        )
                        Text(
                            text = "Statuses reflect honest dispatch (sent_to_rawbt), not physical paper verification.",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary
                        )
                    }
                    StatusPill(
                        text = if (rawBtReady) "INSTALLED" else "MISSING",
                        color = if (rawBtReady) AccentEmerald else StatusError
                    )
                }
            }
        }

        if (printJobs.isEmpty()) {
            item {
                BentoCard {
                    Text(
                        text = "No print jobs recorded yet.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textSecondary
                    )
                }
            }
        }

        items(printJobs, key = { it.id }) { job ->
            val pillColor = when (job.status) {
                "sent_to_rawbt", "sent_tcp" -> AccentEmerald
                "skipped_duplicate" -> StatusWarning
                "failed" -> StatusError
                else -> AccentRoyal
            }
            BentoCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "${job.jobType} • Order #${job.orderNumber}",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.textPrimary
                        )
                        Text(
                            text = "${job.paperWidthMm}mm • ${job.transport.uppercase()} • ${job.createdAtIso.take(19).replace('T', ' ')}",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary
                        )
                    }
                    StatusPill(job.status, pillColor)
                }
                if (job.statusDetail.isNotBlank()) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = job.statusDetail,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary
                    )
                }
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedButton(
                    onClick = { repository.reprintJob(job) },
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Rounded.Print, contentDescription = null)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Reprint via RawBT")
                }
            }
        }
    }
}
