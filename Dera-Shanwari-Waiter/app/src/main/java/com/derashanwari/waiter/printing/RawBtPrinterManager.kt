package com.derashanwari.waiter.printing

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Base64
import com.derashanwari.waiter.BuildConfig
import com.derashanwari.waiter.data.model.DiningOrder
import com.derashanwari.waiter.data.model.OrderItem
import com.derashanwari.waiter.data.model.PaperWidth
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object RawBtPrinterManager {
    private const val RAWBT_PACKAGE = BuildConfig.RAWBT_PACKAGE
    private val dateFormat = SimpleDateFormat("dd MMM yyyy, hh:mm a", Locale.US)

    fun isRawBtInstalled(context: Context): Boolean {
        return runCatching {
            context.packageManager.getPackageInfo(RAWBT_PACKAGE, PackageManager.GET_ACTIVITIES)
            true
        }.getOrDefault(false)
    }

    /**
     * Formats a Kitchen Order Ticket (KOT) strictly WITHOUT any PKR prices.
     */
    fun formatKotText(
        order: DiningOrder,
        itemsToPrint: List<OrderItem> = order.items,
        paperWidth: PaperWidth = PaperWidth.MM_58,
        isAddOn: Boolean = false
    ): String {
        val w = paperWidth.charsPerLine
        val rule = "-".repeat(w)
        val doubleRule = "=".repeat(w)
        val sb = StringBuilder()

        sb.appendLine(center("DERA SHANWARI", w))
        sb.appendLine(center(if (isAddOn) "ADD-ON KOT #${order.kotRound}" else "KITCHEN ORDER TICKET", w))
        sb.appendLine(doubleRule)
        sb.appendLine("Table  : T-${order.tableNumber}")
        sb.appendLine("Order  : ${order.orderNumber}")
        sb.appendLine("Waiter : ${order.waiterName}")
        sb.appendLine("Time   : ${dateFormat.format(Date(order.updatedAtMillis))}")
        sb.appendLine(rule)
        sb.appendLine("QTY  ITEM")
        sb.appendLine(rule)

        itemsToPrint.forEach { item ->
            val variantSuffix = if (!item.variantName.isNullOrBlank()) " (${item.variantName})" else ""
            sb.appendLine("${item.quantity.toString().padEnd(4)} ${item.name}$variantSuffix")
            if (item.notes.isNotBlank()) {
                sb.appendLine("     Note: ${item.notes}")
            }
        }

        if (order.notes.isNotBlank()) {
            sb.appendLine(rule)
            sb.appendLine("ORDER NOTE: ${order.notes}")
        }

        sb.appendLine(doubleRule)
        sb.appendLine(center("*** KITCHEN COPY ***", w))
        sb.appendLine("\n\n")
        return sb.toString()
    }

    /**
     * Formats a customer Table Bill with PKR pricing.
     */
    fun formatTableBillText(
        order: DiningOrder,
        paperWidth: PaperWidth = PaperWidth.MM_58
    ): String {
        val w = paperWidth.charsPerLine
        val rule = "-".repeat(w)
        val doubleRule = "=".repeat(w)
        val sb = StringBuilder()

        sb.appendLine(center("DERA SHANWARI RESTAURANT", w))
        sb.appendLine(center("FAST FOOD & BBQ", w))
        sb.appendLine(center("TABLE BILL", w))
        sb.appendLine(doubleRule)
        sb.appendLine("Table  : T-${order.tableNumber}")
        sb.appendLine("Order  : ${order.orderNumber}")
        sb.appendLine("Waiter : ${order.waiterName}")
        sb.appendLine("Date   : ${dateFormat.format(Date(order.updatedAtMillis))}")
        sb.appendLine(rule)

        order.items.forEach { item ->
            val variantSuffix = if (!item.variantName.isNullOrBlank()) " (${item.variantName})" else ""
            val title = "${item.quantity}x ${item.name}$variantSuffix"
            val amount = "PKR ${item.lineTotalPkr.toInt()}"
            sb.appendLine(leftRight(title, amount, w))
        }

        sb.appendLine(rule)
        sb.appendLine(leftRight("SUBTOTAL", "PKR ${order.subtotalPkr.toInt()}", w))
        sb.appendLine(doubleRule)
        sb.appendLine(leftRight("TOTAL DUE", "PKR ${order.totalPkr.toInt()}", w))
        sb.appendLine(doubleRule)
        sb.appendLine(center("Thank you for dining with us!", w))
        sb.appendLine(center("Pay at Counter POS", w))
        sb.appendLine("\n\n")
        return sb.toString()
    }

    fun printKot(
        context: Context,
        order: DiningOrder,
        itemsToPrint: List<OrderItem> = order.items,
        paperWidth: PaperWidth = PaperWidth.MM_58,
        isAddOn: Boolean = false
    ): Result<String> {
        val content = formatKotText(order, itemsToPrint, paperWidth, isAddOn)
        return sendToRawBt(context, content)
    }

    fun printTableBill(
        context: Context,
        order: DiningOrder,
        paperWidth: PaperWidth = PaperWidth.MM_58
    ): Result<String> {
        val content = formatTableBillText(order, paperWidth)
        return sendToRawBt(context, content)
    }

    private fun sendToRawBt(context: Context, text: String): Result<String> {
        return try {
            val encoded = Base64.encodeToString(text.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
            val rawBtIntent = Intent(Intent.ACTION_VIEW, Uri.parse("rawbt:base64,$encoded")).apply {
                setPackage(RAWBT_PACKAGE)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(rawBtIntent)
            Result.success("Sent to RawBT printer")
        } catch (_: ActivityNotFoundException) {
            try {
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, text)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val chooser = Intent.createChooser(shareIntent, "RawBT not installed — share ticket").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
                Result.success("RawBT not found; opened share sheet")
            } catch (err: Exception) {
                Result.failure(err)
            }
        } catch (err: Exception) {
            Result.failure(err)
        }
    }

    private fun center(text: String, width: Int): String {
        if (text.length >= width) return text.take(width)
        val pad = (width - text.length) / 2
        return " ".repeat(pad) + text
    }

    private fun leftRight(left: String, right: String, width: Int): String {
        val availableLeft = (width - right.length - 1).coerceAtLeast(1)
        val trimmedLeft = if (left.length > availableLeft) left.take(availableLeft) else left
        val spaces = (width - trimmedLeft.length - right.length).coerceAtLeast(1)
        return trimmedLeft + " ".repeat(spaces) + right
    }
}
