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
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.derashanwari.admin.data.models.DailyOffer
import com.derashanwari.admin.ui.components.BentoCard
import com.derashanwari.admin.ui.components.SectionHeader
import com.derashanwari.admin.ui.components.StatusPill
import com.derashanwari.admin.ui.components.formatPkr
import com.derashanwari.admin.ui.theme.StatusError
import com.derashanwari.admin.ui.theme.StatusSuccess
import kotlin.math.roundToInt

@Composable
fun OffersScreen(
    offers: List<DailyOffer>,
    onSaveOffer: (DailyOffer) -> Unit,
    onTogglePublished: (offerId: String, published: Boolean) -> Unit,
    onDeleteOffer: (offerId: String) -> Unit
) {
    var editingOffer by remember { mutableStateOf<DailyOffer?>(null) }
    var showDialog by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp)
    ) {
        SectionHeader(
            title = "Daily Offers",
            subtitle = "${offers.count { it.published }} published • ${offers.size} total",
            trailing = {
                Button(onClick = {
                    editingOffer = DailyOffer(id = "", title = "")
                    showDialog = true
                }) {
                    Icon(Icons.Filled.Add, contentDescription = null)
                    Text(" New")
                }
            }
        )

        Spacer(Modifier.height(10.dp))

        if (offers.isEmpty()) {
            BentoCard(modifier = Modifier.fillMaxWidth()) {
                Text(
                    "No daily offers yet. Tap New to create and publish promotions.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(offers, key = { it.id }) { offer ->
                    BentoCard(modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = offer.title,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.weight(1f)
                                )
                                StatusPill(
                                    label = "${offer.discountPercent}% OFF",
                                    color = MaterialTheme.colorScheme.primary
                                )
                            }
                            if (offer.description.isNotBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = offer.description,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        text = formatPkr(offer.discountedPricePkr),
                                        style = MaterialTheme.typography.titleMedium,
                                        color = StatusSuccess,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = formatPkr(offer.originalPricePkr),
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        textDecoration = TextDecoration.LineThrough
                                    )
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Switch(
                                        checked = offer.published,
                                        onCheckedChange = { onTogglePublished(offer.id, it) }
                                    )
                                    IconButton(onClick = {
                                        editingOffer = offer
                                        showDialog = true
                                    }) {
                                        Icon(Icons.Filled.Edit, contentDescription = "Edit Offer")
                                    }
                                    IconButton(onClick = { onDeleteOffer(offer.id) }) {
                                        Icon(Icons.Filled.Delete, contentDescription = "Delete Offer", tint = StatusError)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showDialog && editingOffer != null) {
        val current = editingOffer!!
        var title by remember(current) { mutableStateOf(current.title) }
        var desc by remember(current) { mutableStateOf(current.description) }
        var origText by remember(current) { mutableStateOf(if (current.originalPricePkr > 0) current.originalPricePkr.toInt().toString() else "") }
        var discText by remember(current) { mutableStateOf(if (current.discountedPricePkr > 0) current.discountedPricePkr.toInt().toString() else "") }
        var category by remember(current) { mutableStateOf(current.category) }

        val orig = origText.toDoubleOrNull() ?: 0.0
        val disc = discText.toDoubleOrNull() ?: orig
        val pct = if (orig > 0 && disc <= orig) (((orig - disc) / orig) * 100).roundToInt() else 0

        AlertDialog(
            onDismissRequest = { showDialog = false },
            title = { Text(if (current.id.isBlank()) "Create Daily Offer" else "Edit Daily Offer") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Offer Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = desc, onValueChange = { desc = it }, label = { Text("Description") }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("Category") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(
                        value = origText,
                        onValueChange = { origText = it },
                        label = { Text("Original Price (PKR)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = discText,
                        onValueChange = { discText = it },
                        label = { Text("Discounted Price (PKR)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text("Calculated Discount: $pct% OFF", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSaveOffer(
                            current.copy(
                                title = title.trim(),
                                description = desc.trim(),
                                category = category.trim().ifBlank { "Chef Special" },
                                originalPricePkr = orig,
                                discountedPricePkr = disc,
                                discountPercent = pct
                            )
                        )
                        showDialog = false
                    },
                    enabled = title.isNotBlank() && orig > 0 && disc > 0
                ) {
                    Text("Save Offer")
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { showDialog = false }) { Text("Cancel") }
            }
        )
    }
}
