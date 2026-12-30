package com.derashanwari.customer.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.OpenInBrowser
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.unit.dp
import com.derashanwari.customer.BuildConfig
import com.derashanwari.customer.data.model.SavedAddress
import com.derashanwari.customer.ui.theme.AccentPreset
import com.derashanwari.customer.ui.theme.DsCardRadius
import com.derashanwari.customer.ui.theme.DsControlRadius
import com.derashanwari.customer.ui.theme.LocalDsColors
import com.derashanwari.customer.ui.theme.ThemeMode
import com.google.firebase.auth.FirebaseUser

@Composable
fun SettingsScreen(
    currentUser: FirebaseUser?,
    addresses: List<SavedAddress>,
    themeMode: ThemeMode,
    accentPreset: AccentPreset,
    onSelectThemeMode: (ThemeMode) -> Unit,
    onSelectAccent: (AccentPreset) -> Unit,
    onSaveAddress: (SavedAddress) -> Unit,
    onDeleteAddress: (String) -> Unit,
    onSignInClick: () -> Unit,
    onSignOutClick: () -> Unit
) {
    val colors = LocalDsColors.current
    val context = LocalContext.current

    var showAddAddress by remember { mutableStateOf(false) }
    var addrLabel by remember { mutableStateOf("Home") }
    var addrFull by remember { mutableStateOf("") }
    var addrPhone by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Text(
                text = "Settings",
                style = MaterialTheme.typography.headlineMedium,
                color = colors.text
            )
            Text(
                text = "Profile, saved addresses & appearance",
                style = MaterialTheme.typography.bodyMedium,
                color = colors.textMuted
            )
        }

        // Profile / Auth Card
        item {
            Surface(
                shape = RoundedCornerShape(DsCardRadius),
                color = colors.surface,
                border = BorderStroke(1.dp, colors.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(colors.accent.copy(alpha = 0.14f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Person,
                            contentDescription = null,
                            tint = colors.accent
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = currentUser?.displayName ?: "Guest Customer",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Text(
                            text = currentUser?.email ?: "Sign in to sync across devices",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted
                        )
                    }
                    if (currentUser != null) {
                        OutlinedButton(
                            onClick = onSignOutClick,
                            shape = RoundedCornerShape(DsControlRadius)
                        ) {
                            Text("Sign Out")
                        }
                    } else {
                        Button(
                            onClick = onSignInClick,
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                        ) {
                            Text("Sign In", color = colors.onBrandPrimary)
                        }
                    }
                }
            }
        }

        // Theme Mode & 4 Accent Swatches
        item {
            Surface(
                shape = RoundedCornerShape(DsCardRadius),
                color = colors.surface,
                border = BorderStroke(1.dp, colors.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = "Appearance",
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.text
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(DsControlRadius))
                            .background(colors.surface2)
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        ThemeMode.entries.forEach { mode ->
                            val selected = mode == themeMode
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) colors.accent else colors.surface2,
                                modifier = Modifier
                                    .weight(1f)
                                    .clickable { onSelectThemeMode(mode) }
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier.padding(vertical = 8.dp)
                                ) {
                                    Text(
                                        text = mode.label,
                                        style = MaterialTheme.typography.labelLarge,
                                        color = if (selected) colors.onBrandPrimary else colors.textMuted
                                    )
                                }
                            }
                        }
                    }

                    Text(
                        text = "Workspace Accent",
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.textMuted
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        AccentPreset.entries.forEach { preset ->
                            val selected = preset == accentPreset
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier.clickable { onSelectAccent(preset) }
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(40.dp)
                                        .clip(CircleShape)
                                        .background(preset.color)
                                        .border(
                                            width = if (selected) 3.dp else 0.dp,
                                            color = if (selected) colors.text else preset.color,
                                            shape = CircleShape
                                        ),
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (selected) {
                                        Icon(
                                            imageVector = Icons.Rounded.Check,
                                            contentDescription = "Selected",
                                            tint = colors.onBrandPrimary,
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                }
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = preset.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = if (selected) colors.text else colors.textMuted
                                )
                            }
                        }
                    }
                }
            }
        }

        // Saved Addresses
        item {
            Surface(
                shape = RoundedCornerShape(DsCardRadius),
                color = colors.surface,
                border = BorderStroke(1.dp, colors.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Saved Addresses",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        OutlinedButton(
                            onClick = { showAddAddress = !showAddAddress },
                            shape = RoundedCornerShape(DsControlRadius),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                        ) {
                            Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text(if (showAddAddress) "Close" else "Add")
                        }
                    }

                    if (showAddAddress) {
                        OutlinedTextField(
                            value = addrLabel,
                            onValueChange = { addrLabel = it },
                            label = { Text("Label (e.g. Home, Office)") },
                            singleLine = true,
                            shape = RoundedCornerShape(DsControlRadius),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = addrFull,
                            onValueChange = { addrFull = it },
                            label = { Text("Full Address") },
                            minLines = 2,
                            shape = RoundedCornerShape(DsControlRadius),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = addrPhone,
                            onValueChange = { addrPhone = it },
                            label = { Text("Phone") },
                            singleLine = true,
                            shape = RoundedCornerShape(DsControlRadius),
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = {
                                if (addrFull.isNotBlank()) {
                                    onSaveAddress(
                                        SavedAddress(
                                            label = addrLabel.ifBlank { "Home" },
                                            fullAddress = addrFull.trim(),
                                            phone = addrPhone.trim()
                                        )
                                    )
                                    addrFull = ""
                                    addrPhone = ""
                                    showAddAddress = false
                                }
                            },
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Save Address", color = colors.onBrandPrimary)
                        }
                    }
                }
            }
        }

        items(addresses, key = { it.id }) { addr ->
            Surface(
                shape = RoundedCornerShape(DsCardRadius),
                color = colors.surface,
                border = BorderStroke(1.dp, colors.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = addr.label,
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Text(
                            text = addr.fullAddress,
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted
                        )
                        if (addr.phone.isNotBlank()) {
                            Text(
                                text = addr.phone,
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.textMuted
                            )
                        }
                    }
                    IconButton(onClick = { onDeleteAddress(addr.id) }) {
                        Icon(
                            imageVector = Icons.Rounded.DeleteOutline,
                            contentDescription = "Delete address",
                            tint = colors.textMuted
                        )
                    }
                }
            }
        }

        // Web Storefront Link
        item {
            Surface(
                shape = RoundedCornerShape(DsCardRadius),
                color = colors.surface,
                border = BorderStroke(1.dp, colors.border),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.WEB_PORTAL_URL))
                        runCatching { context.startActivity(intent) }
                    }
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text(
                            text = "Open Web Storefront",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Text(
                            text = BuildConfig.WEB_PORTAL_URL,
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.textMuted
                        )
                    }
                    Icon(
                        imageVector = Icons.Rounded.OpenInBrowser,
                        contentDescription = null,
                        tint = colors.accent
                    )
                }
            }
        }
    }
}
