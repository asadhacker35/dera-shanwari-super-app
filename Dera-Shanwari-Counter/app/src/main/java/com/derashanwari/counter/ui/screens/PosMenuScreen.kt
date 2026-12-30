package com.derashanwari.counter.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.LocalOffer
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.ShoppingCart
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.counter.data.model.OrderType
import com.derashanwari.counter.data.repository.CounterRepository
import com.derashanwari.counter.ui.components.BentoCard
import com.derashanwari.counter.ui.components.SectionHeader
import com.derashanwari.counter.ui.components.StatusPill
import com.derashanwari.counter.ui.theme.AccentGold
import com.derashanwari.counter.ui.theme.LocalCounterColors
import kotlinx.coroutines.launch

@Composable
fun PosMenuScreen(repository: CounterRepository) {
    val colors = LocalCounterColors.current
    val scope = rememberCoroutineScope()
    val menuItems by repository.menuItems.collectAsState()
    val offers by repository.dailyOffers.collectAsState()
    val cart by repository.cart.collectAsState()
    val orderType by repository.selectedOrderType.collectAsState()
    val selectedTable by repository.selectedTableNumber.collectAsState()
    val settings by repository.settings.collectAsState()
    val variantPickerItem by repository.variantPickerItem.collectAsState()
    val printerPrefs by repository.printerPrefs.collectAsState()

    var selectedCategory by remember { mutableStateOf("All") }
    var searchQuery by remember { mutableStateOf("") }
    var showCheckoutDialog by remember { mutableStateOf(false) }

    val categories = remember(menuItems) {
        listOf("All") + menuItems.map { it.categoryName }.distinct().sorted()
    }
    val filteredMenu = remember(menuItems, selectedCategory, searchQuery) {
        menuItems.filter { item ->
            (selectedCategory == "All" || item.categoryName == selectedCategory) &&
                (searchQuery.isBlank() || item.name.contains(searchQuery, ignoreCase = true))
        }
    }
    val cartSubtotal = cart.sumOf { it.lineTotalPkr }
    val deliveryFee = if (orderType == OrderType.DELIVERY) settings.defaultDeliveryFeePkr else 0
    val cartTotal = cartSubtotal + deliveryFee

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas)
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 110.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                SectionHeader(
                    title = "POS Terminal",
                    subtitle = "Tap items to add; variants open a quick selector"
                )
            }

            // Order type selector
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OrderType.entries.forEach { type ->
                        FilterChip(
                            selected = orderType == type,
                            onClick = { repository.setOrderType(type) },
                            label = { Text(type.label) },
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                }
            }

            item {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    placeholder = { Text("Search karahi, BBQ, naan…") },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )
            }

            // Category chips
            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    categories.forEach { cat ->
                        FilterChip(
                            selected = selectedCategory == cat,
                            onClick = { selectedCategory = cat },
                            label = { Text(cat) },
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                }
            }

            // Offers quick-add strip
            val activeOffers = offers.filter { it.active }
            if (activeOffers.isNotEmpty()) {
                item {
                    Text(
                        text = "Quick-Add Offers",
                        style = MaterialTheme.typography.titleSmall,
                        color = colors.textSecondary
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        activeOffers.forEach { offer ->
                            Surface(
                                onClick = { repository.addOfferToCart(offer) },
                                shape = RoundedCornerShape(12.dp),
                                color = AccentGold.copy(alpha = 0.14f),
                                border = BorderStroke(1.dp, AccentGold.copy(alpha = 0.45f))
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        Icons.Rounded.LocalOffer,
                                        contentDescription = null,
                                        tint = AccentGold,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = "${offer.title} • PKR ${offer.discountedPricePkr}",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = colors.textPrimary
                                    )
                                }
                            }
                        }
                    }
                }
            }

            items(filteredMenu, key = { it.id }) { item ->
                BentoCard(onClick = { repository.chooseVariantOrAdd(item) }) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = item.name,
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.textPrimary
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = item.categoryName +
                                    if (item.variants.isNotEmpty()) " • ${item.variants.size} variants" else "",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary
                            )
                        }
                        Spacer(modifier = Modifier.width(12.dp))
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                text = "PKR ${item.basePricePkr}",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = colors.accent
                            )
                            if (item.variants.isNotEmpty()) {
                                Spacer(modifier = Modifier.height(4.dp))
                                StatusPill("CHOOSE", colors.accent)
                            }
                        }
                    }
                }
            }
        }

        // Sticky bottom cart bar
        if (cart.isNotEmpty()) {
            Surface(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .padding(16.dp),
                shape = RoundedCornerShape(16.dp),
                color = colors.surface,
                shadowElevation = 6.dp,
                border = BorderStroke(1.dp, colors.accent.copy(alpha = 0.5f))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text(
                            text = "${cart.sumOf { it.quantity }} items • ${orderType.label}",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.textSecondary
                        )
                        Text(
                            text = "PKR $cartTotal",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = colors.textPrimary
                        )
                    }
                    Button(
                        onClick = { showCheckoutDialog = true },
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accent,
                            contentColor = colors.onBrandPrimary
                        )
                    ) {
                        Icon(Icons.Rounded.ShoppingCart, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Review & Place")
                    }
                }
            }
        }
    }

    // Variant picker dialog
    variantPickerItem?.let { item ->
        AlertDialog(
            onDismissRequest = { repository.dismissVariantPicker() },
            title = { Text("Select Variant — ${item.name}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    item.variants.forEach { variant ->
                        Surface(
                            onClick = { repository.addToCart(item, variant) },
                            shape = RoundedCornerShape(12.dp),
                            color = colors.surfaceMuted,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(variant.name, style = MaterialTheme.typography.titleSmall)
                                Text(
                                    "PKR ${variant.pricePkr}",
                                    style = MaterialTheme.typography.titleSmall,
                                    color = colors.accent,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { repository.dismissVariantPicker() }) { Text("Cancel") }
            }
        )
    }

    // Checkout dialog
    if (showCheckoutDialog) {
        var customerName by remember { mutableStateOf("") }
        var customerPhone by remember { mutableStateOf("") }
        var address by remember { mutableStateOf("") }
        var notes by remember { mutableStateOf("") }
        var tableInput by remember { mutableStateOf(selectedTable?.toString().orEmpty()) }

        AlertDialog(
            onDismissRequest = { showCheckoutDialog = false },
            title = { Text("Place ${orderType.label} Order") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    cart.forEach { cItem ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    "${cItem.name}${if (cItem.variantName.isNotBlank()) " (${cItem.variantName})" else ""}",
                                    style = MaterialTheme.typography.bodySmall
                                )
                                Text(
                                    "PKR ${cItem.lineTotalPkr}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.accent
                                )
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                IconButton(
                                    onClick = { repository.updateCartQuantity(cItem.key, -1) },
                                    modifier = Modifier.size(30.dp)
                                ) { Icon(Icons.Rounded.Remove, contentDescription = "Less") }
                                Text("${cItem.quantity}")
                                IconButton(
                                    onClick = { repository.updateCartQuantity(cItem.key, 1) },
                                    modifier = Modifier.size(30.dp)
                                ) { Icon(Icons.Rounded.Add, contentDescription = "More") }
                            }
                        }
                    }
                    if (orderType == OrderType.DINE_IN) {
                        OutlinedTextField(
                            value = tableInput,
                            onValueChange = { tableInput = it.filter(Char::isDigit) },
                            label = { Text("Table Number") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    OutlinedTextField(
                        value = customerName,
                        onValueChange = { customerName = it },
                        label = { Text("Customer Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    if (orderType == OrderType.DELIVERY) {
                        OutlinedTextField(
                            value = customerPhone,
                            onValueChange = { customerPhone = it },
                            label = { Text("Phone") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = address,
                            onValueChange = { address = it },
                            label = { Text("Delivery Address") },
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    OutlinedTextField(
                        value = notes,
                        onValueChange = { notes = it },
                        label = { Text("Kitchen Notes") },
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text(
                        text = "Subtotal: PKR $cartSubtotal  •  Delivery: PKR $deliveryFee  •  Total: PKR $cartTotal",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = {
                    repository.clearCart()
                    showCheckoutDialog = false
                }) { Text("Clear") }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (orderType == OrderType.DINE_IN) {
                            repository.selectTableNumber(tableInput.toIntOrNull())
                        }
                        val placed = repository.placeOrderOfflineFirst(
                            customerName = customerName,
                            customerPhone = customerPhone,
                            deliveryAddress = address,
                            notes = notes
                        )
                        showCheckoutDialog = false
                        if (placed != null && printerPrefs.autoPrintKot) {
                            scope.launch { repository.printKotForOrder(placed) }
                        }
                    },
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                ) { Text("Confirm Order") }
            }
        )
    }
}
