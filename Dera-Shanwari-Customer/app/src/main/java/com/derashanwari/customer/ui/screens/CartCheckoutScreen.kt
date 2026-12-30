package com.derashanwari.customer.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.ShoppingCart
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.derashanwari.customer.data.model.CartLine
import com.derashanwari.customer.data.model.PaymentMethod
import com.derashanwari.customer.data.model.PublicSettings
import com.derashanwari.customer.data.model.SavedAddress
import com.derashanwari.customer.data.model.ServiceType
import com.derashanwari.customer.ui.theme.DsCardRadius
import com.derashanwari.customer.ui.theme.DsControlRadius
import com.derashanwari.customer.ui.theme.LocalDsColors
import com.derashanwari.customer.ui.theme.StatusWarning
import java.net.URLEncoder

@Composable
fun CartCheckoutScreen(
    cart: List<CartLine>,
    serviceType: ServiceType,
    settings: PublicSettings,
    addresses: List<SavedAddress>,
    defaultName: String,
    isSubmitting: Boolean,
    onUpdateQuantity: (String, Int) -> Unit,
    onPlaceOrder: (name: String, phone: String, address: String, payment: PaymentMethod, notes: String) -> Unit,
    onBuildWhatsAppDraft: (name: String, phone: String, address: String, payment: PaymentMethod, notes: String) -> String
) {
    val colors = LocalDsColors.current
    val context = LocalContext.current

    var customerName by remember(defaultName) { mutableStateOf(defaultName) }
    var customerPhone by remember { mutableStateOf(addresses.firstOrNull()?.phone.orEmpty()) }
    var address by remember { mutableStateOf(addresses.firstOrNull()?.fullAddress.orEmpty()) }
    var notes by remember { mutableStateOf("") }
    var paymentMethod by remember { mutableStateOf(PaymentMethod.COD) }
    var formError by remember { mutableStateOf<String?>(null) }

    val subtotal = cart.sumOf { it.lineTotalPkr }
    val deliveryFee = if (serviceType == ServiceType.DELIVERY && cart.isNotEmpty()) settings.deliveryFeePkr else 0
    val total = subtotal + deliveryFee

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = colors.accent,
        unfocusedBorderColor = colors.border,
        focusedContainerColor = colors.surface,
        unfocusedContainerColor = colors.surface
    )

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Text(
                text = "Cart & Checkout",
                style = MaterialTheme.typography.headlineMedium,
                color = colors.text
            )
            Text(
                text = "Order Type: ${serviceType.label}",
                style = MaterialTheme.typography.bodyMedium,
                color = colors.textMuted
            )
        }

        if (cart.isEmpty()) {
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
                            imageVector = Icons.Rounded.ShoppingCart,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(38.dp)
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "Your cart is empty",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Text(
                            text = "Add dishes from Home or grab a deal from Offers.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted
                        )
                    }
                }
            }
        } else {
            // Cart items
            items(cart, key = { it.lineKey }) { line ->
                Surface(
                    shape = RoundedCornerShape(DsCardRadius),
                    color = colors.surface,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = line.name,
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.text
                            )
                            if (line.variantLabel.isNotBlank()) {
                                Text(
                                    text = line.variantLabel,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = colors.textMuted
                                )
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "Rs. ${line.lineTotalPkr}",
                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                color = colors.accent
                            )
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.surface2
                            ) {
                                IconButton(
                                    onClick = { onUpdateQuantity(line.lineKey, -1) },
                                    modifier = Modifier.size(32.dp)
                                ) {
                                    Icon(Icons.Rounded.Remove, contentDescription = "Decrease", tint = colors.text, modifier = Modifier.size(16.dp))
                                }
                            }
                            Text(
                                text = "${line.quantity}",
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.text,
                                modifier = Modifier.padding(horizontal = 6.dp)
                            )
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.accent
                            ) {
                                IconButton(
                                    onClick = { onUpdateQuantity(line.lineKey, 1) },
                                    modifier = Modifier.size(32.dp)
                                ) {
                                    Icon(Icons.Rounded.Add, contentDescription = "Increase", tint = colors.onBrandPrimary, modifier = Modifier.size(16.dp))
                                }
                            }
                        }
                    }
                }
            }

            // Customer & Delivery Info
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
                        Text(
                            text = "Customer Details",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        OutlinedTextField(
                            value = customerName,
                            onValueChange = { customerName = it },
                            label = { Text("Full Name") },
                            singleLine = true,
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = customerPhone,
                            onValueChange = { customerPhone = it },
                            label = { Text("Mobile Number (03xx-xxxxxxx)") },
                            singleLine = true,
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth()
                        )
                        if (serviceType == ServiceType.DELIVERY) {
                            OutlinedTextField(
                                value = address,
                                onValueChange = { address = it },
                                label = { Text("Delivery Address") },
                                minLines = 2,
                                shape = RoundedCornerShape(DsControlRadius),
                                colors = fieldColors,
                                modifier = Modifier.fillMaxWidth()
                            )
                            if (addresses.isNotEmpty()) {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    addresses.take(3).forEach { saved ->
                                        OutlinedButton(
                                            onClick = {
                                                address = saved.fullAddress
                                                if (saved.phone.isNotBlank()) customerPhone = saved.phone
                                            },
                                            shape = RoundedCornerShape(10.dp),
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                        ) {
                                            Text(saved.label, style = MaterialTheme.typography.labelMedium)
                                        }
                                    }
                                }
                            }
                        }
                        OutlinedTextField(
                            value = notes,
                            onValueChange = { notes = it },
                            label = { Text("Special Instructions (Optional)") },
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            }

            // Payment Method
            item {
                Surface(
                    shape = RoundedCornerShape(DsCardRadius),
                    color = colors.surface,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text(
                            text = "Payment Method",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.text
                        )
                        Spacer(Modifier.height(8.dp))
                        PaymentMethod.entries.forEach { method ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { paymentMethod = method }
                                    .padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                RadioButton(
                                    selected = paymentMethod == method,
                                    onClick = { paymentMethod = method },
                                    colors = RadioButtonDefaults.colors(selectedColor = colors.accent)
                                )
                                Column {
                                    Text(
                                        text = method.label,
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = colors.text
                                    )
                                    Text(
                                        text = method.hint,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = colors.textMuted
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Summary & Actions
            item {
                Surface(
                    shape = RoundedCornerShape(DsCardRadius),
                    color = colors.surface,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        SummaryRow("Subtotal", "Rs. $subtotal")
                        if (deliveryFee > 0) {
                            SummaryRow("Delivery Fee", "Rs. $deliveryFee")
                        }
                        HorizontalDivider(color = colors.border)
                        SummaryRow("Total", "Rs. $total", bold = true)

                        if (!formError.isNullOrBlank()) {
                            Text(
                                text = formError!!,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.error
                            )
                        }

                        Spacer(Modifier.height(4.dp))
                        Button(
                            onClick = {
                                when {
                                    customerName.isBlank() -> formError = "Please enter your name."
                                    customerPhone.isBlank() -> formError = "Please enter your mobile number."
                                    serviceType == ServiceType.DELIVERY && address.isBlank() ->
                                        formError = "Please enter delivery address."
                                    else -> {
                                        formError = null
                                        onPlaceOrder(customerName, customerPhone, address, paymentMethod, notes)
                                    }
                                }
                            },
                            enabled = !isSubmitting,
                            shape = RoundedCornerShape(DsControlRadius),
                            colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp)
                        ) {
                            if (isSubmitting) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(20.dp),
                                    strokeWidth = 2.dp,
                                    color = colors.onBrandPrimary
                                )
                            } else {
                                Text(
                                    text = "Place Order · Rs. $total",
                                    color = colors.onBrandPrimary,
                                    style = MaterialTheme.typography.titleMedium
                                )
                            }
                        }

                        // WhatsApp Offline Draft (explicitly labelled unconfirmed)
                        Surface(
                            shape = RoundedCornerShape(DsControlRadius),
                            color = StatusWarning.copy(alpha = 0.12f),
                            border = BorderStroke(1.dp, StatusWarning.copy(alpha = 0.35f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(
                                        imageVector = Icons.Rounded.Warning,
                                        contentDescription = null,
                                        tint = StatusWarning,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(Modifier.width(6.dp))
                                    Text(
                                        text = "Offline WhatsApp Draft (Unconfirmed)",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = StatusWarning
                                    )
                                }
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = "Use only when internet/API is down. Sending a WhatsApp draft does not confirm the order until the counter accepts it.",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = colors.textMuted
                                )
                                Spacer(Modifier.height(8.dp))
                                OutlinedButton(
                                    onClick = {
                                        val msg = onBuildWhatsAppDraft(
                                            customerName.ifBlank { "Customer" },
                                            customerPhone.ifBlank { "N/A" },
                                            address.ifBlank { serviceType.label },
                                            paymentMethod,
                                            notes
                                        )
                                        val encoded = URLEncoder.encode(msg, "UTF-8")
                                        val phone = settings.whatsappPhone.filter { it.isDigit() }
                                        val url = if (phone.isNotBlank()) {
                                            "https://wa.me/$phone?text=$encoded"
                                        } else {
                                            "https://wa.me/?text=$encoded"
                                        }
                                        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                        runCatching { context.startActivity(intent) }
                                    },
                                    shape = RoundedCornerShape(DsControlRadius),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text("Send Unconfirmed WhatsApp Draft")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SummaryRow(label: String, value: String, bold: Boolean = false) {
    val colors = LocalDsColors.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            text = label,
            style = if (bold) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
            color = if (bold) colors.text else colors.textMuted
        )
        Text(
            text = value,
            style = if (bold) {
                MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            } else {
                MaterialTheme.typography.bodyLarge
            },
            color = if (bold) colors.accent else colors.text
        )
    }
}
