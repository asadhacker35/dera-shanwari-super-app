package com.derashanwari.counter.utils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pure Java ESC/POS thermal receipt & kitchen ticket generator matching src/lib/rawbtPrint.ts.
 * Supports 58mm (32 cols) and 80mm (48 cols) thermal printers via RawBT (ru.a402d.rawbtprinter)
 * or direct LAN TCP port 9100.
 *
 * Security & Operational Rule:
 * - Kitchen Tickets (KOT / Add-On KOT) NEVER display PKR prices or totals.
 * - All non-ASCII characters are sanitized to clean thermal-safe ASCII.
 */
public final class EscPosFormatter {

    public static final String DOC_KITCHEN_TICKET = "kitchen_ticket";
    public static final String DOC_KITCHEN_ADDON = "kitchen_addon_ticket";
    public static final String DOC_CUSTOMER_RECEIPT = "customer_receipt";
    public static final String DOC_COUNTER_POS = "counter_pos_receipt";
    public static final String DOC_TABLE_BILL = "table_bill";
    public static final String DOC_REPRINT = "duplicate_receipt";

    public static final String WIDTH_58MM = "58mm";
    public static final String WIDTH_80MM = "80mm";

    // Standard ESC/POS command sequences
    public static final byte[] CMD_INIT = new byte[]{0x1B, 0x40};
    public static final byte[] CMD_ALIGN_LEFT = new byte[]{0x1B, 0x61, 0x00};
    public static final byte[] CMD_ALIGN_CENTER = new byte[]{0x1B, 0x61, 0x01};
    public static final byte[] CMD_BOLD_ON = new byte[]{0x1B, 0x45, 0x01};
    public static final byte[] CMD_BOLD_OFF = new byte[]{0x1B, 0x45, 0x00};
    public static final byte[] CMD_DOUBLE_SIZE_ON = new byte[]{0x1D, 0x21, 0x11};
    public static final byte[] CMD_NORMAL_SIZE = new byte[]{0x1D, 0x21, 0x00};
    public static final byte[] CMD_FEED_4 = new byte[]{0x1B, 0x64, 0x04};
    public static final byte[] CMD_PARTIAL_CUT = new byte[]{0x1D, 0x56, 0x42, 0x00};

    public static final class OrderSlipData {
        public String restaurantName = "DERA SHANWARI";
        public String restaurantSubtitle = "Restaurant & Fast Food";
        public String restaurantPhone = "";
        public String restaurantAddress = "";
        public String footerText = "Thank you for dining with Dera Shanwari!";

        public String orderNumber = "";
        public String orderType = "takeaway";
        public String tableLabel = "";
        public int guestCount = 0;
        public String customerName = "";
        public String customerPhone = "";
        public String deliveryAddress = "";
        public String paymentMethod = "cash";
        public String paymentStatus = "unpaid";
        public String notes = "";
        public String formattedTime = "";
        public String staffName = "";
        public int orderRevision = 1;
        public boolean isReprint = false;

        public double subtotalPkr = 0;
        public double discountPkr = 0;
        public double taxPkr = 0;
        public double deliveryFeePkr = 0;
        public double totalPkr = 0;
        public double paidPkr = 0;

        public String itemsJson = "[]";
    }

    public static final class FormattedPrintPayload {
        public final String plainText;
        public final byte[] escPosBytes;
        public final String escPosBase64;
        public final int columns;

        public FormattedPrintPayload(String plainText, byte[] escPosBytes, String escPosBase64, int columns) {
            this.plainText = plainText;
            this.escPosBytes = escPosBytes;
            this.escPosBase64 = escPosBase64;
            this.columns = columns;
        }
    }

    private EscPosFormatter() {}

    public static int resolveColumns(String paperWidth) {
        if (WIDTH_80MM.equalsIgnoreCase(paperWidth)) {
            return 48;
        }
        return 32;
    }

    public static String sanitizeAscii(String input) {
        if (input == null) return "";
        StringBuilder sb = new StringBuilder(input.length());
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (c == '\n' || c == '\r' || c == '\t') {
                sb.append(' ');
            } else if (c >= 32 && c <= 126) {
                sb.append(c);
            } else if (c == '\u2013' || c == '\u2014') {
                sb.append('-');
            } else if (c == '\u2018' || c == '\u2019') {
                sb.append('\'');
            } else if (c == '\u201C' || c == '\u201D') {
                sb.append('"');
            }
        }
        return sb.toString().replaceAll("\\s+", " ").trim();
    }

    public static String repeatChar(char c, int count) {
        StringBuilder sb = new StringBuilder(Math.max(0, count));
        for (int i = 0; i < count; i++) {
            sb.append(c);
        }
        return sb.toString();
    }

    public static String padRightLeft(String left, String right, int width) {
        String l = sanitizeAscii(left);
        String r = sanitizeAscii(right);
        if (l.length() + r.length() + 1 <= width) {
            return l + repeatChar(' ', width - l.length() - r.length()) + r;
        }
        int maxLeft = Math.max(4, width - r.length() - 1);
        if (l.length() > maxLeft) {
            l = l.substring(0, maxLeft);
        }
        int spaces = Math.max(1, width - l.length() - r.length());
        return l + repeatChar(' ', spaces) + r;
    }

    public static List<String> wrapText(String text, int width) {
        List<String> lines = new ArrayList<>();
        String clean = sanitizeAscii(text);
        if (clean.isEmpty()) return lines;
        String[] words = clean.split(" ");
        StringBuilder current = new StringBuilder();
        for (String w : words) {
            if (current.length() == 0) {
                current.append(w);
            } else if (current.length() + 1 + w.length() <= width) {
                current.append(' ').append(w);
            } else {
                lines.add(current.toString());
                current = new StringBuilder(w);
            }
        }
        if (current.length() > 0) {
            lines.add(current.toString());
        }
        return lines;
    }

    public static FormattedPrintPayload buildPayload(OrderSlipData data, String documentType, String paperWidth) {
        int cols = resolveColumns(paperWidth);
        String doc = documentType == null ? DOC_COUNTER_POS : documentType.trim().toLowerCase(Locale.US);
        boolean isKitchen = DOC_KITCHEN_TICKET.equals(doc) || DOC_KITCHEN_ADDON.equals(doc);

        String divider = repeatChar('-', cols);
        String strongDivider = repeatChar('=', cols);
        StringBuilder plain = new StringBuilder();
        ByteArrayOutputStream out = new ByteArrayOutputStream();

        writeBytes(out, CMD_INIT);
        writeBytes(out, CMD_ALIGN_CENTER);
        writeBytes(out, CMD_BOLD_ON);
        writeBytes(out, CMD_DOUBLE_SIZE_ON);

        String headerTitle;
        if (DOC_KITCHEN_ADDON.equals(doc)) {
            headerTitle = "ADD-ON KOT";
        } else if (DOC_KITCHEN_TICKET.equals(doc)) {
            headerTitle = "KITCHEN KOT";
        } else if (DOC_TABLE_BILL.equals(doc)) {
            headerTitle = sanitizeAscii(data.restaurantName);
        } else {
            headerTitle = sanitizeAscii(data.restaurantName);
        }
        writeLine(out, plain, headerTitle);

        writeBytes(out, CMD_NORMAL_SIZE);
        writeBytes(out, CMD_BOLD_OFF);

        if (!isKitchen) {
            if (!sanitizeAscii(data.restaurantSubtitle).isEmpty()) {
                writeLine(out, plain, sanitizeAscii(data.restaurantSubtitle));
            }
            if (!sanitizeAscii(data.restaurantAddress).isEmpty()) {
                for (String l : wrapText(data.restaurantAddress, cols)) {
                    writeLine(out, plain, l);
                }
            }
            if (!sanitizeAscii(data.restaurantPhone).isEmpty()) {
                writeLine(out, plain, "Tel: " + sanitizeAscii(data.restaurantPhone));
            }
        }

        String docBanner;
        if (data.isReprint || DOC_REPRINT.equals(doc)) {
            docBanner = "*** REPRINT / DUPLICATE ***";
        } else if (DOC_KITCHEN_ADDON.equals(doc)) {
            docBanner = "ADD-ON ITEMS (REV " + data.orderRevision + ")";
        } else if (DOC_KITCHEN_TICKET.equals(doc)) {
            docBanner = "KITCHEN ORDER TICKET";
        } else if (DOC_TABLE_BILL.equals(doc)) {
            docBanner = "DINE-IN TABLE BILL";
        } else if (DOC_CUSTOMER_RECEIPT.equals(doc)) {
            docBanner = "CUSTOMER RECEIPT";
        } else {
            docBanner = "COUNTER POS RECEIPT";
        }
        writeBytes(out, CMD_BOLD_ON);
        writeLine(out, plain, docBanner);
        writeBytes(out, CMD_BOLD_OFF);

        writeBytes(out, CMD_ALIGN_LEFT);
        writeLine(out, plain, strongDivider);

        // Prominent Table Number at TOP for Dine-In
        if (data.tableLabel != null && !data.tableLabel.trim().isEmpty()) {
            writeBytes(out, CMD_BOLD_ON);
            writeBytes(out, CMD_DOUBLE_SIZE_ON);
            writeLine(out, plain, sanitizeAscii(data.tableLabel).toUpperCase(Locale.US));
            writeBytes(out, CMD_NORMAL_SIZE);
            writeBytes(out, CMD_BOLD_OFF);
        }

        writeLine(out, plain, padRightLeft("Order: " + sanitizeAscii(data.orderNumber),
                sanitizeAscii(data.orderType).toUpperCase(Locale.US), cols));
        if (!sanitizeAscii(data.formattedTime).isEmpty()) {
            writeLine(out, plain, "Time:  " + sanitizeAscii(data.formattedTime));
        }
        if (data.guestCount > 0) {
            writeLine(out, plain, "Guests: " + data.guestCount);
        }
        if (!sanitizeAscii(data.staffName).isEmpty()) {
            writeLine(out, plain, "Staff: " + sanitizeAscii(data.staffName));
        }
        if (!isKitchen) {
            if (!sanitizeAscii(data.customerName).isEmpty()) {
                writeLine(out, plain, "Cust:  " + sanitizeAscii(data.customerName));
            }
            if (!sanitizeAscii(data.customerPhone).isEmpty()) {
                writeLine(out, plain, "Phone: " + sanitizeAscii(data.customerPhone));
            }
            if (!sanitizeAscii(data.deliveryAddress).isEmpty()) {
                for (String l : wrapText("Addr: " + data.deliveryAddress, cols)) {
                    writeLine(out, plain, l);
                }
            }
        }

        writeLine(out, plain, divider);
        if (isKitchen) {
            writeBytes(out, CMD_BOLD_ON);
            writeLine(out, plain, padRightLeft("QTY  ITEM", "NOTE", cols));
            writeBytes(out, CMD_BOLD_OFF);
        } else {
            writeBytes(out, CMD_BOLD_ON);
            writeLine(out, plain, padRightLeft("ITEM (QTY)", "AMOUNT", cols));
            writeBytes(out, CMD_BOLD_OFF);
        }
        writeLine(out, plain, divider);

        // Items
        try {
            JSONArray items = new JSONArray(data.itemsJson == null || data.itemsJson.trim().isEmpty() ? "[]" : data.itemsJson);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String name = sanitizeAscii(item.optString("name", "Item"));
                String variant = sanitizeAscii(item.optString("variant", item.optString("selectedOption", "")));
                int qty = Math.max(1, item.optInt("quantity", 1));
                double unitPrice = item.optDouble("price", item.optDouble("unitPricePkr", 0));
                double lineTotal = item.optDouble("lineTotal", unitPrice * qty);
                String itemNote = sanitizeAscii(item.optString("notes", ""));

                String fullName = variant.isEmpty() ? name : (name + " (" + variant + ")");
                if (isKitchen) {
                    writeBytes(out, CMD_BOLD_ON);
                    writeLine(out, plain, qty + "x " + fullName);
                    writeBytes(out, CMD_BOLD_OFF);
                    if (!itemNote.isEmpty()) {
                        for (String nl : wrapText("  >> " + itemNote, cols)) {
                            writeLine(out, plain, nl);
                        }
                    }
                } else {
                    String qtyLabel = qty + "x " + fullName;
                    String amtStr = String.format(Locale.US, "Rs %.0f", lineTotal);
                    if (qtyLabel.length() + amtStr.length() + 1 <= cols) {
                        writeLine(out, plain, padRightLeft(qtyLabel, amtStr, cols));
                    } else {
                        for (String nl : wrapText(qtyLabel, cols)) {
                            writeLine(out, plain, nl);
                        }
                        writeLine(out, plain, padRightLeft("   " + qty + " @ " + String.format(Locale.US, "%.0f", unitPrice), amtStr, cols));
                    }
                }
            }
        } catch (Exception ignored) {
            writeLine(out, plain, "(Item details unavailable)");
        }

        if (!sanitizeAscii(data.notes).isEmpty()) {
            writeLine(out, plain, divider);
            for (String nl : wrapText("NOTE: " + data.notes, cols)) {
                writeLine(out, plain, nl);
            }
        }

        if (!isKitchen) {
            writeLine(out, plain, divider);
            writeLine(out, plain, padRightLeft("Subtotal", formatRs(data.subtotalPkr), cols));
            if (data.discountPkr > 0) {
                writeLine(out, plain, padRightLeft("Discount", "-" + formatRs(data.discountPkr), cols));
            }
            if (data.deliveryFeePkr > 0) {
                writeLine(out, plain, padRightLeft("Delivery Fee", formatRs(data.deliveryFeePkr), cols));
            }
            if (data.taxPkr > 0) {
                writeLine(out, plain, padRightLeft("Tax", formatRs(data.taxPkr), cols));
            }
            writeLine(out, plain, strongDivider);
            writeBytes(out, CMD_BOLD_ON);
            writeLine(out, plain, padRightLeft("GRAND TOTAL", formatRs(data.totalPkr), cols));
            writeBytes(out, CMD_BOLD_OFF);

            String payLabel = sanitizeAscii(data.paymentMethod).toUpperCase(Locale.US)
                    + " / " + sanitizeAscii(data.paymentStatus).toUpperCase(Locale.US);
            writeLine(out, plain, padRightLeft("Payment", payLabel, cols));
            if (data.paidPkr > 0 && data.paidPkr >= data.totalPkr) {
                double change = data.paidPkr - data.totalPkr;
                writeLine(out, plain, padRightLeft("Paid", formatRs(data.paidPkr), cols));
                if (change > 0) {
                    writeLine(out, plain, padRightLeft("Change", formatRs(change), cols));
                }
            }
            writeLine(out, plain, divider);
            writeBytes(out, CMD_ALIGN_CENTER);
            for (String fl : wrapText(data.footerText, cols)) {
                writeLine(out, plain, fl);
            }
        } else {
            writeLine(out, plain, strongDivider);
            writeBytes(out, CMD_ALIGN_CENTER);
            writeLine(out, plain, "-- END OF KITCHEN TICKET --");
        }

        writeBytes(out, CMD_FEED_4);
        writeBytes(out, CMD_PARTIAL_CUT);

        byte[] bytes = out.toByteArray();
        String base64 = encodeBase64(bytes);
        return new FormattedPrintPayload(plain.toString(), bytes, base64, cols);
    }

    private static String formatRs(double amount) {
        return String.format(Locale.US, "Rs %.0f", Math.max(0, amount));
    }

    private static void writeBytes(ByteArrayOutputStream out, byte[] data) {
        out.write(data, 0, data.length);
    }

    private static void writeLine(ByteArrayOutputStream out, StringBuilder plain, String line) {
        String clean = line == null ? "" : line;
        plain.append(clean).append('\n');
        byte[] bytes = (clean + "\n").getBytes(StandardCharsets.US_ASCII);
        out.write(bytes, 0, bytes.length);
    }

    /**
     * Pure Java Base64 encoder (RFC 4648) so EscPosFormatter runs identically
     * on Android and pure JVM JUnit tests without android.util.Base64 stubs.
     */
    public static String encodeBase64(byte[] input) {
        final char[] alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
        StringBuilder out = new StringBuilder(((input.length + 2) / 3) * 4);
        int i = 0;
        while (i < input.length) {
            int b0 = input[i++] & 0xFF;
            int b1 = i < input.length ? (input[i++] & 0xFF) : -1;
            int b2 = i < input.length ? (input[i++] & 0xFF) : -1;

            out.append(alphabet[b0 >> 2]);
            out.append(alphabet[((b0 & 0x03) << 4) | (b1 >= 0 ? (b1 >> 4) : 0)]);
            out.append(b1 >= 0 ? alphabet[((b1 & 0x0F) << 2) | (b2 >= 0 ? (b2 >> 6) : 0)] : '=');
            out.append(b2 >= 0 ? alphabet[b2 & 0x3F] : '=');
        }
        return out.toString();
    }
}
