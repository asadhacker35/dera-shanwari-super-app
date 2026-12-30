package com.derashanwari.customer.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddShoppingCart
import androidx.compose.material.icons.rounded.LocalOffer
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.derashanwari.customer.data.model.DailyOffer
import com.derashanwari.customer.ui.theme.DsCardRadius
import com.derashanwari.customer.ui.theme.DsControlRadius
import com.derashanwari.customer.ui.theme.LocalDsColors
import com.derashanwari.customer.ui.theme.StatusSuccess

@Composable
fun OffersScreen(
    offers: List<DailyOffer>,
    onRefresh: () -> Unit,
    onAddOfferToCart: (DailyOffer) -> Unit
) {
    val colors = LocalDsColors.current

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Text(
                        text = "Daily Offers",
                        style = MaterialTheme.typography.headlineMedium,
                        color = colors.text
                    )
                    Text(
                        text = "Live published deals from Dera Shanwari",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted
                    )
                }
                IconButton(onClick = onRefresh) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Refresh offers",
                        tint = colors.accent
                    )
                }
            }
        }

        if (offers.isEmpty()) {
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
                            imageVector = Icons.Rounded.LocalOffer,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(36.dp)
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "No active daily offers right now",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = "Check back soon or pull refresh for updated deals.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted
                        )
                    }
                }
            }
        } else {
            items(offers, key = { it.id }) { offer ->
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
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = StatusSuccess.copy(alpha = 0.14f)
                            ) {
                                Text(
                                    text = when {
                                        offer.discountPercent > 0 -> "${offer.discountPercent}% OFF"
                                        offer.badgeText.isNotBlank() -> offer.badgeText
                                        else -> "TODAY'S DEAL"
                                    },
                                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                                    color = StatusSuccess,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                            Text(
                                text = "Live",
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.textMuted
                            )
                        }

                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = offer.title,
                            style = MaterialTheme.typography.titleLarge,
                            color = colors.text
                        )
                        if (offer.description.isNotBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = offer.description,
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.textMuted
                            )
                        }

                        Spacer(Modifier.height(14.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    text = "Rs. ${offer.discountedPricePkr}",
                                    style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
                                    color = colors.accent
                                )
                                if (offer.originalPricePkr > offer.discountedPricePkr) {
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        text = "Rs. ${offer.originalPricePkr}",
                                        style = MaterialTheme.typography.bodyMedium.copy(
                                            textDecoration = TextDecoration.LineThrough
                                        ),
                                        color = colors.textMuted
                                    )
                                }
                            }
                            Button(
                                onClick = { onAddOfferToCart(offer) },
                                shape = RoundedCornerShape(DsControlRadius),
                                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.AddShoppingCart,
                                    contentDescription = null,
                                    tint = colors.onBrandPrimary,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = "Add Offer",
                                    color = colors.onBrandPrimary,
                                    style = MaterialTheme.typography.labelLarge
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
