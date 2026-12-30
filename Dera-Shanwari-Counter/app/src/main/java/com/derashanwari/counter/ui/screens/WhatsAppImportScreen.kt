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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.model.CartItem
import com.derashanwari.counter.data.model.MenuItem
import com.derashanwari.counter.data.model.OrderType
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.theme.LocalCounterColors

@Composable
fun WhatsAppImportScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val menuItems by repository.menuItems.collectAsState()

    var rawText by remember { mutableStateOf("") }
    var customerName by remember { mutableStateOf("") }
    var customerPhone by remember { mutableStateOf("") }
    var parsedItems by remember { mutableStateOf<List<CartItem>>(emptyList()) }
    var address by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionHeader(
                title = "WhatsApp Order Import",
                subtitle = "Paste a customer message to auto-parse quantities & dishes"
            )
        }

        item {
            BentoCard {
                OutlinedTextField(
                    value = rawText,
                    onValueChange = { rawText = it },
                    label = { Text("Paste WhatsApp Message") },
                    placeholder = {
                        Text("Example:\n2x Chicken Karahi\n4 Roghni Naan\nPhone: 0300-1234567\nAddress: Street 5, Model Town")
                    },
                    minLines = 5,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )
                Spacer(modifier = Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            val result = parseWhatsAppOrder(rawText, menuItems)
                            parsedItems = result.items
                            if (result.phone.isNotBlank()) customerPhone = result.phone
                            if (result.address.isNotBlank()) address = result.address
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accent,
                            contentColor = colors.onBrandPrimary
                        )
                    ) { Text("Parse Message") }
                    OutlinedButton(
                        onClick = {
                            rawText = ""
                            parsedItems = emptyList()
                            customerName = ""
                            customerPhone = ""
                            address = ""
                        },
                        shape = RoundedCornerShape(12.dp)
                    ) { Text("Clear") }
                }
            }
        }

        if (parsedItems.isNotEmpty()) {
            item {
                BentoCard {
                    Text(
                        text = "Parsed Items (${parsedItems.size})",
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.textPrimary
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = customerName,
                        onValueChange = { customerName = it },
                        label = { Text("Customer Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = customerPhone,
                        onValueChange = { customerPhone = it },
                        label = { Text("Phone Number") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = address,
                        onValueChange = { address = it },
                        label = { Text("Delivery Address (optional)") },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            items(parsedItems, key = { it.key }) { item ->
                BentoCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "${item.quantity}x ${item.name}",
                            style = MaterialTheme.typography.bodyLarge,
                            color = colors.textPrimary
                        )
                        Text(
                            text = "PKR ${item.lineTotalPkr}",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                            color = colors.accent
                        )
                    }
                }
            }

            item {
                Button(
                    onClick = {
                        repository.setOrderType(
                            if (address.isNotBlank()) OrderType.DELIVERY else OrderType.TAKEAWAY
                        )
                        repository.placeOrderOfflineFirst(
                            customerName = customerName,
                            customerPhone = customerPhone,
                            deliveryAddress = address,
                            notes = "Imported from WhatsApp",
                            source = "whatsapp",
                            customItems = parsedItems
                        )
                        parsedItems = emptyList()
                        rawText = ""
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = colors.onBrandPrimary
                    )
                ) {
                    Text(
                        "Create Order (PKR ${parsedItems.sumOf { it.lineTotalPkr }})",
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

private data class ParsedWhatsAppResult(
    val items: List<CartItem>,
    val phone: String,
    val address: String
)

private fun parseWhatsAppOrder(raw: String, menu: List<MenuItem>): ParsedWhatsAppResult {
    val lines = raw.lines().map { it.trim() }.filter { it.isNotBlank() }
    val items = mutableListOf<CartItem>()
    var phone = ""
    var address = ""
    val phoneRegex = Regex("(03\\d{2}[- ]?\\d{7}|\\+?92\\d{10})")
    val qtyRegex = Regex("^(\\d+)\\s*[xX*]?\\s+(.+)$")

    lines.forEachIndexed { idx, line ->
        val phoneMatch = phoneRegex.find(line)
        if (phoneMatch != null) {
            phone = phoneMatch.value
            return@forEachIndexed
        }
        if (line.startsWith("address", ignoreCase = true) || line.startsWith("addr:", ignoreCase = true)) {
            address = line.substringAfter(":").trim()
            return@forEachIndexed
        }

        val match = qtyRegex.find(line)
        val qty = match?.groupValues?.get(1)?.toIntOrNull() ?: 1
        val itemText = match?.groupValues?.get(2)?.trim() ?: line

        val matchedMenu = menu.firstOrNull {
            itemText.contains(it.name, ignoreCase = true) ||
                it.name.contains(itemText, ignoreCase = true)
        }
        val unitPrice = matchedMenu?.basePricePkr ?: 0
        val name = matchedMenu?.name ?: itemText
        items.add(
            CartItem(
                key = "wa_${idx}_${name}",
                menuItemId = matchedMenu?.id ?: "custom_$idx",
                name = name,
                unitPricePkr = unitPrice,
                quantity = qty
            )
        )
    }

    return ParsedWhatsAppResult(items, phone, address)
}
