package com.derashanwari.waiter.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.waiter.data.model.CartEntry
import com.derashanwari.waiter.data.model.DiningOrder
import com.derashanwari.waiter.data.model.MenuCategory
import com.derashanwari.waiter.data.model.MenuItem
import com.derashanwari.waiter.data.model.MenuVariant
import com.derashanwari.waiter.data.model.PaperWidth
import com.derashanwari.waiter.data.model.RestaurantTable
import com.derashanwari.waiter.data.repository.WaiterRepository
import com.derashanwari.waiter.printing.RawBtPrinterManager
import kotlinx.coroutines.launch

@Composable
fun TableOrderScreen(
    table: RestaurantTable,
    existingOrder: DiningOrder?,
    categories: List<MenuCategory>,
    menuItems: List<MenuItem>,
    paperWidth: PaperWidth,
    isSyncing: Boolean,
    repository: WaiterRepository,
    onBack: () -> Unit,
    onOrderSubmitted: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var autoMenuSyncRequested by remember { mutableStateOf(false) }
    var searchQuery by remember { mutableStateOf("") }
    var selectedCategoryId by remember { mutableStateOf("ALL") }
    var selectedCategoryName by remember { mutableStateOf("All") }
    var cart by remember { mutableStateOf<List<CartEntry>>(emptyList()) }
    var orderNotes by remember { mutableStateOf("") }
    var itemForVariantDialog by remember { mutableStateOf<MenuItem?>(null) }
    var isSubmitting by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }

    // Trigger autoMenuSyncRequested once when menu is empty
    LaunchedEffect(menuItems.size, categories.size) {
        if (!autoMenuSyncRequested && menuItems.isEmpty()) {
            autoMenuSyncRequested = true
            repository.refreshMenu()
        }
    }

    val filteredItems = remember(menuItems, selectedCategoryId, selectedCategoryName, searchQuery) {
        menuItems.filter { item ->
            val cat = item.categoryName
            val matchesCategory = selectedCategoryId == "ALL" ||
                item.categoryId == selectedCategoryId ||
                selectedCategoryName.equals(cat, ignoreCase = true)
            val matchesSearch = searchQuery.isBlank() ||
                item.name.contains(searchQuery, ignoreCase = true) ||
                item.categoryName.contains(searchQuery, ignoreCase = true)
            matchesCategory && matchesSearch
        }
    }

    val cartTotalPkr = remember(cart) { cart.sumOf { it.lineTotalPkr } }
    val cartCount = remember(cart) { cart.sumOf { it.quantity } }

    fun addToCart(menuItem: MenuItem, variant: MenuVariant? = null, note: String = "") {
        val probe = CartEntry(menuItem = menuItem, variant = variant, quantity = 1, notes = note)
        val existingIdx = cart.indexOfFirst { it.key == probe.key }
        cart = if (existingIdx >= 0) {
            cart.mapIndexed { idx, entry ->
                if (idx == existingIdx) entry.copy(quantity = entry.quantity + 1) else entry
            }
        } else {
            cart + probe
        }
    }

    fun decrementFromCart(entryKey: String) {
        cart = cart.mapNotNull { entry ->
            if (entry.key != entryKey) entry
            else if (entry.quantity > 1) entry.copy(quantity = entry.quantity - 1)
            else null
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // Header bar
        Surface(
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 1.dp
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.Default.ArrowBack, contentDescription = "Back")
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = if (table.number > 0) "Table ${table.number}" else table.label,
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = if (existingOrder != null) {
                            "Add-on KOT to ${existingOrder.orderNumber}"
                        } else {
                            "New dine-in order • ${table.floor}"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                }
                OutlinedButton(
                    onClick = { scope.launch { repository.refreshMenu() } },
                    enabled = !isSyncing,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    if (isSyncing) {
                        CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
                    } else {
                        Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                    }
                    Spacer(Modifier.width(4.dp))
                    Text("Refresh Menu", style = MaterialTheme.typography.labelSmall)
                }
            }
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .padding(horizontal = 14.dp, vertical = 10.dp)
        ) {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text("Search dishes, BBQ, drinks...") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )

            Spacer(Modifier.height(10.dp))

            // Category chips
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item {
                    FilterChip(
                        selected = selectedCategoryId == "ALL",
                        onClick = {
                            selectedCategoryId = "ALL"
                            selectedCategoryName = "All"
                        },
                        label = { Text("All") }
                    )
                }
                items(categories, key = { it.id }) { category ->
                    FilterChip(
                        selected = selectedCategoryId == category.id,
                        onClick = {
                            selectedCategoryId = category.id
                            selectedCategoryName = category.name
                        },
                        label = { Text(category.name) }
                    )
                }
            }

            Spacer(Modifier.height(10.dp))

            if (filteredItems.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            text = if (isSyncing) "Syncing menu..." else "No menu items found",
                            style = MaterialTheme.typography.titleMedium
                        )
                        Spacer(Modifier.height(8.dp))
                        Button(onClick = { scope.launch { repository.refreshMenu() } }) {
                            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Refresh Menu")
                        }
                    }
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 16.dp)
                ) {
                    items(filteredItems, key = { it.id }) { item ->
                        val qtyInCart = cart.filter { it.menuItem.id == item.id }.sumOf { it.quantity }
                        MenuItemRowCard(
                            item = item,
                            qtyInCart = qtyInCart,
                            onAddClick = {
                                if (item.variants.isNotEmpty()) {
                                    itemForVariantDialog = item
                                } else {
                                    addToCart(item)
                                }
                            },
                            onRemoveClick = {
                                val lastKey = cart.lastOrNull { it.menuItem.id == item.id }?.key
                                if (lastKey != null) decrementFromCart(lastKey)
                            }
                        )
                    }
                }
            }
        }

        // Sticky Cart & KOT Submission Bar
        Surface(
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = orderNotes,
                    onValueChange = { orderNotes = it },
                    placeholder = { Text("Kitchen note (e.g. less spicy, extra naan)") },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                if (!feedback.isNullOrBlank()) {
                    Text(
                        text = feedback.orEmpty(),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text(
                            text = "$cartCount item${if (cartCount == 1) "" else "s"} in cart",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Text(
                            text = "PKR ${cartTotalPkr.toInt()}",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }

                    Button(
                        onClick = {
                            if (cart.isEmpty()) return@Button
                            scope.launch {
                                isSubmitting = true
                                feedback = null
                                repository.submitOrderOrAddOn(
                                    table = table,
                                    cartEntries = cart,
                                    orderNotes = orderNotes,
                                    existingOrder = existingOrder
                                ).onSuccess { (order, newItems) ->
                                    RawBtPrinterManager.printKot(
                                        context = context,
                                        order = order,
                                        itemsToPrint = newItems,
                                        paperWidth = paperWidth,
                                        isAddOn = existingOrder != null
                                    )
                                    cart = emptyList()
                                    orderNotes = ""
                                    isSubmitting = false
                                    val msg = if (order.isSynced) {
                                        "KOT sent for Table ${table.number}"
                                    } else {
                                        "Saved offline — queued for sync"
                                    }
                                    onOrderSubmitted(msg)
                                }.onFailure { err ->
                                    isSubmitting = false
                                    feedback = err.localizedMessage ?: "Failed to submit order"
                                }
                            }
                        },
                        enabled = cart.isNotEmpty() && !isSubmitting,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.height(48.dp)
                    ) {
                        if (isSubmitting) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                color = MaterialTheme.colorScheme.onPrimary,
                                strokeWidth = 2.dp
                            )
                        } else {
                            Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(if (existingOrder != null) "Send Add-On KOT" else "Send KOT")
                        }
                    }
                }
            }
        }
    }

    // Variant picker dialog
    val variantTarget = itemForVariantDialog
    if (variantTarget != null) {
        AlertDialog(
            onDismissRequest = { itemForVariantDialog = null },
            title = { Text("Choose Variant") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = variantTarget.name,
                        style = MaterialTheme.typography.titleMedium
                    )
                    variantTarget.variants.forEach { variant ->
                        val effectivePrice = (variantTarget.pricePkr + variant.priceDeltaPkr).coerceAtLeast(0.0)
                        OutlinedButton(
                            onClick = {
                                addToCart(variantTarget, variant)
                                itemForVariantDialog = null
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(variant.name)
                                Text("PKR ${effectivePrice.toInt()}")
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { itemForVariantDialog = null }) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun MenuItemRowCard(
    item: MenuItem,
    qtyInCart: Int,
    onAddClick: () -> Unit,
    onRemoveClick: () -> Unit
) {
    Card(
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = item.name,
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = item.categoryName + if (item.variants.isNotEmpty()) " • ${item.variants.size} variants" else "",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = "PKR ${item.pricePkr.toInt()}",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary
                )
            }

            if (qtyInCart > 0) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    IconButton(onClick = onRemoveClick, modifier = Modifier.size(36.dp)) {
                        Icon(Icons.Default.Remove, contentDescription = "Remove one")
                    }
                    Text(
                        text = qtyInCart.toString(),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    IconButton(onClick = onAddClick, modifier = Modifier.size(36.dp)) {
                        Icon(Icons.Default.Add, contentDescription = "Add one")
                    }
                }
            } else {
                OutlinedButton(
                    onClick = onAddClick,
                    enabled = item.available,
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (item.available) "Add" else "Out")
                }
            }
        }
    }
}
