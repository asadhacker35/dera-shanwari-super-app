package com.derashanwari.rider.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material.icons.rounded.Emergency
import androidx.compose.material.icons.rounded.GpsFixed
import androidx.compose.material.icons.rounded.GpsOff
import androidx.compose.material.icons.rounded.MyLocation
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.core.content.ContextCompat
import com.derashanwari.rider.data.model.RiderUiState
import com.derashanwari.rider.ui.components.SectionHeaderCard
import com.derashanwari.rider.ui.components.formatTimestamp
import com.derashanwari.rider.ui.theme.StatusDanger
import com.derashanwari.rider.ui.theme.StatusSuccess
import java.util.Locale

@Composable
fun LocationSosScreen(
    uiState: RiderUiState,
    onToggleGpsSharing: (Boolean) -> Unit,
    onLocationSample: (Double, Double, Float?) -> Unit,
    onSendSos: (String) -> Unit,
    onClearSos: () -> Unit
) {
    val context = LocalContext.current
    val profile = uiState.riderProfile
    val isSharing = profile?.isGpsSharing ?: false
    var showSosDialog by remember { mutableStateOf(false) }
    var sosNote by remember { mutableStateOf("Need immediate dispatch assistance") }
    var permissionDeniedMsg by remember { mutableStateOf<String?>(null) }

    val hasLocationPermission = {
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) {
            permissionDeniedMsg = null
            onToggleGpsSharing(true)
            sendLastKnownLocation(context, onLocationSample)
        } else {
            permissionDeniedMsg = "Location permission is required for live GPS sharing."
            onToggleGpsSharing(false)
        }
    }

    // Stream GPS samples when live sharing is active and permission is granted
    DisposableEffect(isSharing) {
        if (!isSharing || !hasLocationPermission()) {
            onDispose { }
        } else {
            val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            val listener = LocationListener { location: Location ->
                onLocationSample(
                    location.latitude,
                    location.longitude,
                    if (location.hasAccuracy()) location.accuracy else null
                )
            }
            try {
                sendLastKnownLocation(context, onLocationSample)
                if (locationManager?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true) {
                    @Suppress("MissingPermission")
                    locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 10_000L, 15f, listener)
                }
                if (locationManager?.isProviderEnabled(LocationManager.NETWORK_PROVIDER) == true) {
                    @Suppress("MissingPermission")
                    locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 15_000L, 25f, listener)
                }
            } catch (_: SecurityException) {
                // Permission revoked mid-session
            } catch (_: Throwable) {
                // Ignore provider errors
            }
            onDispose {
                runCatching { locationManager?.removeUpdates(listener) }
            }
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            SectionHeaderCard(
                title = "Live GPS & SOS",
                subtitle = "Real-time location sharing and emergency safety alert"
            )
        }

        // GPS Sharing Card
        item {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(
                        1.dp,
                        if (isSharing) StatusSuccess.copy(alpha = 0.45f) else MaterialTheme.colorScheme.outline,
                        RoundedCornerShape(18.dp)
                    ),
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(44.dp)
                                    .clip(CircleShape)
                                    .background((if (isSharing) StatusSuccess else MaterialTheme.colorScheme.onSurfaceVariant).copy(alpha = 0.16f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = if (isSharing) Icons.Rounded.GpsFixed else Icons.Rounded.GpsOff,
                                    contentDescription = null,
                                    tint = if (isSharing) StatusSuccess else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Column {
                                Text(
                                    text = if (isSharing) "Live GPS Sharing On" else "Live GPS Sharing Off",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                Text(
                                    text = if (isSharing) "Sending coordinates to dispatch" else "Enable so dispatch can track your route",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }

                        Switch(
                            checked = isSharing,
                            onCheckedChange = { enable ->
                                if (enable && !hasLocationPermission()) {
                                    permissionLauncher.launch(
                                        arrayOf(
                                            Manifest.permission.ACCESS_FINE_LOCATION,
                                            Manifest.permission.ACCESS_COARSE_LOCATION
                                        )
                                    )
                                } else {
                                    permissionDeniedMsg = null
                                    onToggleGpsSharing(enable)
                                }
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                                checkedTrackColor = StatusSuccess
                            )
                        )
                    }

                    if (!permissionDeniedMsg.isNullOrBlank()) {
                        Text(
                            text = permissionDeniedMsg!!,
                            style = MaterialTheme.typography.bodyMedium,
                            color = StatusDanger
                        )
                    }

                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            val coords = if (profile?.lastLat != null && profile.lastLng != null) {
                                String.format(Locale.US, "%.5f, %.5f", profile.lastLat, profile.lastLng)
                            } else {
                                "Waiting for GPS fix..."
                            }
                            Text(
                                text = "Last Coordinates: $coords",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                fontWeight = FontWeight.Medium
                            )
                            Text(
                                text = "Updated: ${formatTimestamp(profile?.lastLocationAtMs)}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    OutlinedButton(
                        onClick = {
                            if (hasLocationPermission()) {
                                sendLastKnownLocation(context, onLocationSample)
                            } else {
                                permissionLauncher.launch(
                                    arrayOf(
                                        Manifest.permission.ACCESS_FINE_LOCATION,
                                        Manifest.permission.ACCESS_COARSE_LOCATION
                                    )
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Rounded.MyLocation, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Send Current Location Ping")
                    }
                }
            }
        }

        // SOS Emergency Card
        item {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, StatusDanger.copy(alpha = 0.5f), RoundedCornerShape(18.dp)),
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Warning,
                            contentDescription = null,
                            tint = StatusDanger,
                            modifier = Modifier.size(28.dp)
                        )
                        Column {
                            Text(
                                text = "Emergency SOS Alert",
                                style = MaterialTheme.typography.titleLarge,
                                color = StatusDanger,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "Immediately notifies dispatch with your rider ID and latest GPS coordinates.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    if (!uiState.sosState.statusMessage.isNullOrBlank()) {
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = StatusDanger.copy(alpha = 0.14f)
                        ) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text(
                                    text = uiState.sosState.statusMessage,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = StatusDanger,
                                    fontWeight = FontWeight.SemiBold
                                )
                                uiState.sosState.lastSentAtMs?.let { ts ->
                                    Text(
                                        text = "Sent: ${formatTimestamp(ts)}",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }

                    Button(
                        onClick = { showSosDialog = true },
                        enabled = !uiState.sosState.isSending,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(54.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = StatusDanger)
                    ) {
                        Icon(Icons.Rounded.Emergency, contentDescription = null, modifier = Modifier.size(20.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = if (uiState.sosState.isSending) "Sending SOS..." else "SEND SOS ALERT",
                            fontWeight = FontWeight.Bold
                        )
                    }

                    if (uiState.sosState.isActive) {
                        TextButton(
                            onClick = onClearSos,
                            modifier = Modifier.align(Alignment.End)
                        ) {
                            Text("Clear Alert Banner", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }

    if (showSosDialog) {
        AlertDialog(
            onDismissRequest = { showSosDialog = false },
            title = {
                Text(
                    text = "Confirm Emergency SOS",
                    color = StatusDanger,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Dispatch will be alerted immediately with your identity and last known location.",
                        style = MaterialTheme.typography.bodyMedium
                    )
                    OutlinedTextField(
                        value = sosNote,
                        onValueChange = { sosNote = it },
                        label = { Text("Quick note (optional)") },
                        singleLine = false,
                        maxLines = 3,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        showSosDialog = false
                        onSendSos(sosNote.ifBlank { "Rider requested immediate assistance" })
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = StatusDanger)
                ) {
                    Text("Send SOS Now")
                }
            },
            dismissButton = {
                TextButton(onClick = { showSosDialog = false }) {
                    Text("Cancel")
                }
            }
        )
    }
}

@SuppressLint("MissingPermission")
private fun sendLastKnownLocation(
    context: Context,
    onSample: (Double, Double, Float?) -> Unit
) {
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
    val best = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .mapNotNull { provider -> runCatching { lm.getLastKnownLocation(provider) }.getOrNull() }
        .maxByOrNull { it.time }
    if (best != null) {
        onSample(best.latitude, best.longitude, if (best.hasAccuracy()) best.accuracy else null)
    }
}
