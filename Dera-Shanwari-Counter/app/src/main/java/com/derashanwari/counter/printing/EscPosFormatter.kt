package com.derashanwari.counter.printing

import android.util.Base64
import com.derashanwari.counter.data.model.CounterOrder
import com.derashanwari.counter.data.model.PublicSettings
import java.io.ByteArrayOutputStream
import java.nio.charset.Charset
import java.security.MessageDigest

/**
 * ESC/POS formatter supporting 58mm (32 chars) and 80mm (48 chars) thermal paper.
 * KOT strictly omits ALL PKR prices, subtotals, discounts, and totals.
 */
object EscPosFormatter {

    private val ESC = 0x1B.toByte()
    private val GS = 0x1D.toByte()
    private val INIT = byteArrayOf(ESC, 0x40)
    private val ALIGN_LEFT = byteArrayOf(ESC, 0x61, 0x00)
    private val ALIGN_CENTER = byteArrayOf(ESC, 0x61, 0x01)
    private val BOLD_ON = byteArrayOf(ESC, 0x45, 0x01)
    private val BOLD_OFF = byteArrayOf(ESC, 0x45, 0x00)
    private val DOUBLE_ON = byteArrayOf(GS, 0x21, 0x11)
    private val DOUBLE_OFF = byteArrayOf(GS, 0x21, 0x00)
    private val CUT_PAPER = byteArrayOf(GS, 0x56, 0x42, 0x00)
    private val LINE_FEED = byteArrayOf(0x0A)
    private val ASCII: Charset = Charset.forName("UTF-8")

    fun charsPerLine(paperWidthMm: Int): Int = if (paperWidthMm <= 58) 32 else 48

    /**
     * Generates a Kitchen Order Ticket (KOT) with ZERO PKR prices.
     */
    fun buildKotBytes(order: CounterOrder, paperWidthMm: Int): ByteArray {
        val width = charsPerLine(paperWidthMm)
        val sep = "-".repeat(width)
        val out = ByteArrayOutputStream()

        fun writeText(text: String) {
            out.write(text.toByteArray(ASCII))
        }

        fun writeLine(text: String = "") {
            writeText(text)
            out.write(LINE_FEED)
        }

        out.write(INIT)
        out.write(ALIGN_CENTER)
        out.write(DOUBLE_ON)
        out.write(BOLD_ON)
        writeLine("KITCHEN ORDER TICKET")
        out.write(DOUBLE_OFF)
        writeLine("ORDER #${order.orderNumber}")
        out.write(BOLD_OFF)
        writeLine(sep)

        out.write(ALIGN_LEFT)
        val tableInfo = order.tableNumber?.let { " | Table $it" }.orEmpty()
        writeLine("Type: ${order.orderType.label}$tableInfo")
        if (order.customerName.isNotBlank()) {
            writeLine("Customer: ${order.customerName.take(width - 10)}")
        }
        if (order.createdAtIso.isNotBlank()) {
            writeLine("Time: ${order.createdAtIso.take(19).replace('T', ' ')}")
        }
        writeLine(sep)

        // Strictly no prices on KOT
        out.write(BOLD_ON)
        writeLine("QTY  ITEM")
        out.write(BOLD_OFF)
        writeLine(sep)

        order.items.forEach { item ->
            val variant = if (item.variantName.isNotBlank()) " (${item.variantName})" else ""
            val qtyStr = item.quantity.toString().padEnd(4, ' ')
            wrapText("$qtyStr ${item.name}$variant", width).forEach { line ->
                writeLine(line)
            }
            if (item.note.isNotBlank()) {
                wrapText("  * NOTE: ${item.note}", width).forEach { line ->
                    writeLine(line)
                }
            }
        }

        if (order.notes.isNotBlank()) {
            writeLine(sep)
            wrapText("ORDER NOTE: ${order.notes}", width).forEach { line ->
                writeLine(line)
            }
        }

        writeLine(sep)
        out.write(ALIGN_CENTER)
        writeLine("*** PREPARE IMMEDIATELY ***")
        out.write(LINE_FEED)
        out.write(LINE_FEED)
        out.write(LINE_FEED)
        out.write(CUT_PAPER)
        return out.toByteArray()
    }

    /**
     * Generates a Customer Receipt with full PKR breakdown.
     */
    fun buildReceiptBytes(
        order: CounterOrder,
        settings: PublicSettings,
        paperWidthMm: Int
    ): ByteArray {
        val width = charsPerLine(paperWidthMm)
        val sep = "-".repeat(width)
        val out = ByteArrayOutputStream()

        fun writeText(text: String) {
            out.write(text.toByteArray(ASCII))
        }

        fun writeLine(text: String = "") {
            writeText(text)
            out.write(LINE_FEED)
        }

        fun writePair(left: String, right: String) {
            val space = (width - left.length - right.length).coerceAtLeast(1)
            writeLine(left + " ".repeat(space) + right)
        }

        out.write(INIT)
        out.write(ALIGN_CENTER)
        out.write(DOUBLE_ON)
        out.write(BOLD_ON)
        writeLine(settings.restaurantName.uppercase())
        out.write(DOUBLE_OFF)
        out.write(BOLD_OFF)
        if (settings.branchName.isNotBlank()) {
            writeLine(settings.branchName)
        }
        if (settings.address.isNotBlank()) {
            wrapText(settings.address, width).forEach(::writeLine)
        }
        if (settings.phone.isNotBlank()) {
            writeLine("Tel: ${settings.phone}")
        }
        writeLine(sep)

        out.write(ALIGN_LEFT)
        writePair("Order #${order.orderNumber}", order.orderType.label)
        order.tableNumber?.let { writeLine("Table: $it") }
        if (order.customerName.isNotBlank()) {
            writeLine("Customer: ${order.customerName}")
        }
        if (order.customerPhone.isNotBlank()) {
            writeLine("Phone: ${order.customerPhone}")
        }
        if (order.deliveryAddress.isNotBlank()) {
            wrapText("Addr: ${order.deliveryAddress}", width).forEach(::writeLine)
        }
        writeLine(sep)

        order.items.forEach { item ->
            val variant = if (item.variantName.isNotBlank()) " (${item.variantName})" else ""
            val left = "${item.quantity}x ${item.name}$variant"
            val right = "Rs ${item.lineTotalPkr}"
            if (left.length + right.length + 1 <= width) {
                writePair(left, right)
            } else {
                wrapText(left, width).forEach(::writeLine)
                writePair("", right)
            }
        }

        writeLine(sep)
        writePair("Subtotal", "PKR ${order.subtotalPkr}")
        if (order.deliveryFeePkr > 0) {
            writePair("Delivery Fee", "PKR ${order.deliveryFeePkr}")
        }
        if (order.discountPkr > 0) {
            writePair("Discount", "-PKR ${order.discountPkr}")
        }
        out.write(BOLD_ON)
        writePair("TOTAL", "PKR ${order.totalPkr}")
        out.write(BOLD_OFF)
        writePair(
            "Payment",
            if (order.paid) "PAID (${order.paymentMethod.uppercase()})" else "UNPAID"
        )
        writeLine(sep)
        out.write(ALIGN_CENTER)
        writeLine("Thank you for dining with us!")
        writeLine("Powered by Dera Shanwari POS")
        out.write(LINE_FEED)
        out.write(LINE_FEED)
        out.write(LINE_FEED)
        out.write(CUT_PAPER)
        return out.toByteArray()
    }

    fun toBase64(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.NO_WRAP)

    fun sha256(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }.take(24)
    }

    private fun wrapText(text: String, width: Int): List<String> {
        if (text.length <= width) return listOf(text)
        val lines = mutableListOf<String>()
        var remaining = text
        while (remaining.length > width) {
            val splitAt = remaining.lastIndexOf(' ', width).let { if (it <= 0) width else it }
            lines.add(remaining.substring(0, splitAt).trimEnd())
            remaining = remaining.substring(splitAt).trimStart()
        }
        if (remaining.isNotEmpty()) lines.add(remaining)
        return lines
    }
}
