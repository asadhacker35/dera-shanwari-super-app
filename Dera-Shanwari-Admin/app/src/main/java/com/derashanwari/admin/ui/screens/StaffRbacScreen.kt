package com.derashanwari.admin.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.admin.data.models.AuditLogEntry
import com.derashanwari.admin.data.models.StaffMember
import com.derashanwari.admin.ui.components.BentoCard
import com.derashanwari.admin.ui.components.SectionHeader
import com.derashanwari.admin.ui.components.StatusPill
import com.derashanwari.admin.ui.components.formatTime
import com.derashanwari.admin.ui.theme.StatusError
import com.derashanwari.admin.ui.theme.StatusSuccess
import com.derashanwari.admin.ui.theme.StatusWarning

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StaffRbacScreen(
    staffList: List<StaffMember>,
    auditLogs: List<AuditLogEntry>,
    onUpsertStaff: (StaffMember, String) -> Unit,
    onUpdateStatus: (email: String, status: String, reason: String) -> Unit
) {
    var showAddDialog by remember { mutableStateOf(false) }
    var editingMember by remember { mutableStateOf<StaffMember?>(null) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            SectionHeader(
                title = "Staff RBAC & Access",
                subtitle = "Manual Gmail authorization & multi-role control",
                trailing = {
                    Button(onClick = {
                        editingMember = StaffMember(email = "")
                        showAddDialog = true
                    }) {
                        Icon(Icons.Filled.PersonAdd, contentDescription = null)
                        Text(" Add")
                    }
                }
            )
        }

        if (staffList.isEmpty()) {
            item {
                BentoCard(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        "No staff members authorized yet. Add a staff Gmail to assign Counter, Waiter, Rider, or Manager roles.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            items(staffList, key = { it.email }) { member ->
                val statusColor = when (member.status.lowercase()) {
                    "active" -> StatusSuccess
                    "suspended" -> StatusWarning
                    else -> StatusError
                }
                BentoCard(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = member.name.ifBlank { member.email.substringBefore('@') },
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold
                                )
                                Text(
                                    text = member.email,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            StatusPill(label = member.status, color = statusColor)
                        }
                        Spacer(Modifier.height(8.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            member.roles.forEach { role ->
                                StatusPill(label = role, color = MaterialTheme.colorScheme.primary)
                            }
                            if (member.canManageOffers) {
                                StatusPill(label = "canManageOffers", color = StatusSuccess)
                            }
                            if (member.canReleaseTables) {
                                StatusPill(label = "canReleaseTables", color = StatusSuccess)
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = {
                                editingMember = member
                                showAddDialog = true
                            }) { Text("Edit Roles") }
                            if (member.status == "active") {
                                TextButton(onClick = { onUpdateStatus(member.email, "suspended", "Suspended by Super Admin") }) {
                                    Text("Suspend", color = StatusWarning)
                                }
                            } else {
                                TextButton(onClick = { onUpdateStatus(member.email, "active", "Reactivated by Super Admin") }) {
                                    Text("Activate", color = StatusSuccess)
                                }
                            }
                            TextButton(onClick = { onUpdateStatus(member.email, "revoked", "Access revoked by Super Admin") }) {
                                Text("Revoke", color = StatusError)
                            }
                        }
                    }
                }
            }
        }

        item {
            Spacer(Modifier.height(8.dp))
            SectionHeader(title = "Audit Log", subtitle = "Recent RBAC, status & override actions")
        }

        items(auditLogs.take(20), key = { it.id }) { log ->
            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(log.action, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
                        Text(formatTime(log.timestamp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text("Target: ${log.target}", style = MaterialTheme.typography.bodyMedium)
                    Text("Reason: ${log.reason}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }

    if (showAddDialog && editingMember != null) {
        val current = editingMember!!
        var email by remember(current) { mutableStateOf(current.email) }
        var name by remember(current) { mutableStateOf(current.name) }
        var selectedRoles by remember(current) { mutableStateOf(current.roles) }
        var canManageOffers by remember(current) { mutableStateOf(current.canManageOffers) }
        var canReleaseTables by remember(current) { mutableStateOf(current.canReleaseTables) }
        var reason by remember { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showAddDialog = false },
            title = { Text(if (current.email.isBlank()) "Authorize Staff Gmail" else "Edit Staff Access") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text("Staff Gmail Address") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it },
                        label = { Text("Display Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text("Assign Roles (Multi-select)", style = MaterialTheme.typography.labelLarge)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("counter", "waiter", "rider", "manager").forEach { role ->
                            val selected = selectedRoles.contains(role)
                            FilterChip(
                                selected = selected,
                                onClick = {
                                    selectedRoles = if (selected) selectedRoles - role else selectedRoles + role
                                },
                                label = { Text(role.replaceFirstChar { it.uppercase() }) }
                            )
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = canManageOffers, onCheckedChange = { canManageOffers = it })
                        Text("canManageOffers (Daily Offers CRUD)")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = canReleaseTables, onCheckedChange = { canReleaseTables = it })
                        Text("canReleaseTables (Force Table Release)")
                    }
                    OutlinedTextField(
                        value = reason,
                        onValueChange = { reason = it },
                        label = { Text("Audit Reason") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onUpsertStaff(
                            current.copy(
                                email = email.trim().lowercase(),
                                name = name.trim(),
                                roles = selectedRoles,
                                canManageOffers = canManageOffers,
                                canReleaseTables = canReleaseTables,
                                status = "active"
                            ),
                            reason.trim()
                        )
                        showAddDialog = false
                    },
                    enabled = email.contains("@") && selectedRoles.isNotEmpty()
                ) { Text("Save Access") }
            },
            dismissButton = {
                OutlinedButton(onClick = { showAddDialog = false }) { Text("Cancel") }
            }
        )
    }
}
