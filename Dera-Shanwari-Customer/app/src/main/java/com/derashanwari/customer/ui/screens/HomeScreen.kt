package com.derashanwari.customer.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Clear
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Restaurant
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.derashanwari.customer.data.model.MenuCategory
import com.derashanwari.customer.data.model.MenuItem
import com.derashanwari.customer.data.model.MenuVariant
import com.derashanwari.customer.data.model.PublicSettings
import com.derashanwari.customer.data.model.ServiceType
import com.derashanwari.customer.ui.theme.DsCardRadius
import com.derashanwari.customer.ui.theme.DsControlRadius
import com.derashanwari.customer.ui.theme.LocalDsColors
import com.derashanwari.customer.ui.theme.StatusDanger
import com.derashanwari.customer.ui.theme.StatusSuccess

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    settings: PublicSettings,
    serviceType: ServiceType,
    categories: List<MenuCategory>,
    menuItems: List<MenuItem>,
    isRefreshing: Boolean,
    statusBanner: String?,
    onSelectServiceType: (ServiceType) -> Unit,
    onRefresh: () -> Unit,
    onDismissBanner: () -> Unit,
    onAddToCart: (MenuItem, MenuVariant?) -> Unit
) {
    val colors = LocalDsColors.current
    var searchQuery by remember { mutableStateOf("") }
    var selectedCategoryId by remember { mutableStateOf<String?>(null) }
    var variantSheetItem by remember { mutableStateOf<MenuItem?>(null) }

    val filteredItems = remember(menuItems, selectedCategoryId, searchQuery) {
        menuItems.filter { item ->
            val matchesCat = selectedCategoryId == null || item.categoryId == selectedCategoryId
            val q = searchQuery.trim()
            val matchesQuery = q.isEmpty() ||
                item.name.contains(q, ignoreCase = true) ||
                item.description.contains(q, ignoreCase = true)
            matchesCat && matchesQuery
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Hero Header
        item {
            Surface(
                shape = RoundedCornerShape(DsCardRadius),
                color = colors.surface,
                border = BorderStroke(1.dp, colors.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(if (settings.isOpen) StatusSuccess else StatusDanger)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = if (settings.isOpen) "Open for Orders" else "Currently Closed",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = if (settings.isOpen) StatusSuccess else StatusDanger
                                )
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = settings.restaurantName,
                                style = MaterialTheme.typography.headlineMedium,
                                color = colors.text
                            )
                            Text(
                                text = "Fresh Karahi, Charcoal BBQ & Fast Food",
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.textMuted
                            )
                        }
                        IconButton(onClick = onRefresh, enabled = !isRefreshing) {
                            if (isRefreshing) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(20.dp),
                                    strokeWidth = 2.dp,
                                    color = colors.accent
                                )
                            } else {
                                Icon(
                                    imageVector = Icons.Rounded.Refresh,
                                    contentDescription = "Refresh menu",
                                    tint = colors.accent
                                )
                            }
                        }
                    }

                    Spacer(Modifier.height(14.dp))

                    // Service Type Toggle (Delivery / Takeaway / Dine-In)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(DsControlRadius))
                            .background(colors.surface2)
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        ServiceType.entries.forEach { type ->
                            val selected = type == serviceType
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) colors.accent else colors.surface2,
                                modifier = Modifier
                                    .weight(1f)
                                    .clickable { onSelectServiceType(type) }
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier.padding(vertical = 8.dp)
                                ) {
                                    Text(
                                        text = type.label,
                                        style = MaterialTheme.typography.labelLarge,
                                        color = if (selected) colors.onBrandPrimary else colors.textMuted,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Optional status banner
        if (!statusBanner.isNullOrBlank()) {
            item {
                Surface(
                    shape = RoundedCornerShape(DsControlRadius),
                    color = colors.surface2,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = statusBanner,
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted,
                            modifier = Modifier.weight(1f)
                        )
                        IconButton(onClick = onDismissBanner, modifier = Modifier.size(28.dp)) {
                            Icon(
                                imageVector = Icons.Rounded.Clear,
                                contentDescription = "Dismiss",
                                tint = colors.textMuted,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }
                }
            }
        }

        // Search bar
        item {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text("Search Karahi, Tikka, Roll, Drink...") },
                leadingIcon = {
                    Icon(Icons.Rounded.Search, contentDescription = null, tint = colors.textMuted)
                },
                trailingIcon = {
                    if (searchQuery.isNotEmpty()) {
                        IconButton(onClick = { searchQuery = "" }) {
                            Icon(Icons.Rounded.Clear, contentDescription = "Clear search")
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(DsControlRadius),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedContainerColor = colors.surface,
                    unfocusedContainerColor = colors.surface
                ),
                modifier = Modifier.fillMaxWidth()
            )
        }

        // Category Chips
        if (categories.isNotEmpty()) {
            item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    item {
                        FilterChip(
                            selected = selectedCategoryId == null,
                            onClick = { selectedCategoryId = null },
                            label = { Text("All") },
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accent,
                                selectedLabelColor = colors.onBrandPrimary
                            )
                        )
                    }
                    items(categories, key = { it.id }) { cat ->
                        FilterChip(
                            selected = selectedCategoryId == cat.id,
                            onClick = { selectedCategoryId = cat.id },
                            label = { Text(cat.name) },
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accent,
                                selectedLabelColor = colors.onBrandPrimary
                            )
                        )
                    }
                }
            }
        }

        // Empty State
        if (filteredItems.isEmpty()) {
            item {
                Surface(
                    shape = RoundedCornerShape(DsCardRadius),
                    color = colors.surface,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.padding(28.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Restaurant,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(36.dp)
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = if (menuItems.isEmpty()) "No menu items synced yet" else "No matching dishes",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = if (menuItems.isEmpty()) {
                                "Tap refresh above to load live dishes from Dera Shanwari."
                            } else {
                                "Try clearing your search or choosing another category."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted
                        )
                        if (menuItems.isEmpty()) {
                            Spacer(Modifier.height(12.dp))
                            Button(
                                onClick = onRefresh,
                                shape = RoundedCornerShape(DsControlRadius),
                                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                            ) {
                                Text("Load Live Menu", color = colors.onBrandPrimary)
                            }
                        }
                    }
                }
            }
        } else {
            items(filteredItems, key = { it.id }) { item ->
                DishCard(
                    item = item,
                    onClickAdd = {
                        if (item.variants.isNotEmpty()) {
                            variantSheetItem = item
                        } else {
                            onAddToCart(item, null)
                        }
                    }
                )
            }
        }

        item { Spacer(Modifier.height(8.dp)) }
    }

    // Variant Selection Modal Sheet
    val sheetItem = variantSheetItem
    if (sheetItem != null) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { variantSheetItem = null },
            sheetState = sheetState,
            containerColor = colors.surface
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = sheetItem.name,
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.text
                )
                if (sheetItem.description.isNotBlank()) {
                    Text(
                        text = sheetItem.description,
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted
                    )
                }
                Text(
                    text = "Choose Portion / Variant",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.textMuted
                )
                sheetItem.variants.forEach { variant ->
                    Surface(
                        shape = RoundedCornerShape(DsControlRadius),
                        color = colors.surface2,
                        border = BorderStroke(1.dp, colors.border),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                onAddToCart(sheetItem, variant)
                                variantSheetItem = null
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = variant.label,
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.text
                            )
                            Text(
                                text = "Rs. ${variant.pricePkr}",
                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                color = colors.accent
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DishCard(
    item: MenuItem,
    onClickAdd: () -> Unit
) {
    val colors = LocalDsColors.current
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
            Box(
                modifier = Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(DsControlRadius))
                    .background(colors.surface2),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Restaurant,
                    contentDescription = null,
                    tint = colors.accent,
                    modifier = Modifier.size(26.dp)
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = item.name,
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    if (item.isPopular) {
                        Spacer(Modifier.width(6.dp))
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = colors.accent.copy(alpha = 0.14f)
                        ) {
                            Text(
                                text = "Popular",
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.accent,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                    }
                }
                if (item.description.isNotBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = item.description,
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    text = if (item.variants.isNotEmpty()) {
                        "From Rs. ${item.displayPricePkr}"
                    } else {
                        "Rs. ${item.basePricePkr}"
                    },
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                    color = colors.accent
                )
            }
            Spacer(Modifier.width(10.dp))
            Button(
                onClick = onClickAdd,
                enabled = item.isAvailable,
                shape = RoundedCornerShape(DsControlRadius),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
            ) {
                if (item.isAvailable) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "Add",
                        tint = colors.onBrandPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (item.variants.isNotEmpty()) "Options" else "Add",
                        color = colors.onBrandPrimary,
                        style = MaterialTheme.typography.labelLarge
                    )
                } else {
                    Text(
                        text = "Sold Out",
                        color = colors.textMuted,
                        style = MaterialTheme.typography.labelLarge
                    )
                }
            }
        }
    }
}
