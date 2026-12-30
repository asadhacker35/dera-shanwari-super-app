package com.derashanwari.rider.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.rider.data.model.DeliveryStatus
import com.derashanwari.rider.ui.theme.AccentRoyal
import com.derashanwari.rider.ui.theme.StatusSuccess
import com.derashanwari.rider.ui.theme.StatusWarning
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun DeliveryStatusPill(
    status: DeliveryStatus,
    isPendingSync: Boolean = false,
    modifier: Modifier = Modifier
) {
    val tint = when (status) {
        DeliveryStatus.ASSIGNED -> StatusWarning
        DeliveryStatus.ACCEPTED -> AccentRoyal
        DeliveryStatus.PICKED_UP -> MaterialTheme.colorScheme.primary
        DeliveryStatus.ON_THE_WAY -> AccentRoyal
        DeliveryStatus.DELIVERED -> StatusSuccess
    }
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .background(tint.copy(alpha = 0.16f))
            .border(1.dp, tint.copy(alpha = 0.45f), RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .clip(CircleShape)
                .background(tint)
        )
        Text(
            text = if (isPendingSync) "${status.label} • Queued" else status.label,
            style = MaterialTheme.typography.labelMedium,
            color = tint,
            fontWeight = FontWeight.SemiBold
        )
    }
}

@Composable
fun OfflineQueueBanner(
    pendingCount: Int,
    isOffline: Boolean,
    modifier: Modifier = Modifier
) {
    if (!isOffline && pendingCount == 0) return
    val bgColor = if (isOffline) StatusWarning.copy(alpha = 0.16f) else AccentRoyal.copy(alpha = 0.14f)
    val contentColor = if (isOffline) StatusWarning else AccentRoyal

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(bgColor)
            .border(1.dp, contentColor.copy(alpha = 0.4f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = if (isOffline) Icons.Rounded.CloudOff else Icons.Rounded.Sync,
            contentDescription = null,
            tint = contentColor,
            modifier = Modifier.size(18.dp)
        )
        Spacer(modifier = Modifier.width(10.dp))
        Text(
            text = when {
                isOffline && pendingCount > 0 -> "Offline mode • $pendingCount update(s) queued to auto-sync"
                isOffline -> "Offline mode • showing cached deliveries"
                else -> "$pendingCount update(s) waiting for background sync"
            },
            style = MaterialTheme.typography.bodyMedium,
            color = contentColor,
            fontWeight = FontWeight.Medium
        )
    }
}

@Composable
fun SectionHeaderCard(
    title: String,
    subtitle: String,
    trailing: @Composable (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        androidx.compose.foundation.layout.Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        if (trailing != null) {
            Spacer(modifier = Modifier.width(12.dp))
            trailing()
        }
    }
}

fun formatTimestamp(ms: Long?): String {
    if (ms == null || ms <= 0L) return "—"
    return SimpleDateFormat("hh:mm a • dd MMM", Locale.getDefault()).format(Date(ms))
}

fun formatShortTime(ms: Long?): String {
    if (ms == null || ms <= 0L) return "—"
    return SimpleDateFormat("hh:mm a", Locale.getDefault()).format(Date(ms))
}

fun statusDotColor(online: Boolean): Color = if (online) StatusSuccess else Color(0xFF64748B)
