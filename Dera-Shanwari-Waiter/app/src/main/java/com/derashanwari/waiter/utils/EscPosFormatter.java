package com.derashanwari.waiter.utils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pure Java ESC/POS thermal ticket formatter for Dera Shanwari Waiter App.
 * Matches src/lib/rawbtPrint.ts across 58mm (32 cols) and 80mm (48 cols):
 * - Kitchen Order Ticket (KOT)
 * - Add-On Kitchen Ticket (new round items only)
 * - Updated Order Ticket
 * - Permitted Table Bill (only when Waiter has printReceipts permission)
 * - Controlled Reprint
 *
 * Kitchen tickets strictly NEVER print PKR prices or totals.
 */
public final class EscPosFormatter {

    public static final String DOC_KITCHEN_TICKET = "kitchen_ticket";
    public static final String DOC_KITCHEN_ADDON = "kitchen_addon_ticket";
    public static final String DOC_UPDATED_ORDER = "updated_order_ticket";
    public static final String DOC_TABLE_BILL = "table_bill";
    public static final String DOC_REPRINT = "duplicate_ticket";

    public static final String WIDTH_58MM = "58mm";
    public static final String WIDTH_80MM = "80mm";

    public static final byte[] CMD_INIT = new byte[]{0x1B, 0x40};
    public static final byte[] CMD_ALIGN_LEFT = new byte[]{0x1B, 0x61, 0x00};
    public static final byte[] CMD_ALIGN_CENTER = new byte[]{0x1B, 0x61, 0x01};
    public static final byte[] CMD_BOLD_ON = new byte[]{0x1B, 0x45, 0x01};
    public static final byte[] CMD_BOLD_OFF = new byte[]{0x1B, 0x45, 0x00};
    public static final byte[] CMD_DOUBLE_SIZE_ON = new byte[]{0x1D, 0x21, 0x11};
    public static final byte[] CMD_NORMAL_SIZE = new byte[]{0x1D, 0x21, 0x00};
    public static final byte[] CMD_FEED_4 = new byte[]{0x1B, 0x64, 0x04};
    public static final byte[] CMD_PARTIAL_CUT = new byte[]{0x1D, 0x56, 0x42, 0x00};

    public static final class WaiterSlipData {
        public String restaurantName = "DERA SHANWARI";
        public String restaurantSubtitle = "Restaurant & Fast Food";
        public String restaurantPhone = "";
        public String footerText = "Thank you for dining with Dera Shanwari!";

        public String orderNumber = "";
        public String tableLabel = "";
        public int guestCount = 2;
        public String waiterName = "Waiter";
        public String spiceLevel = "Medium";
        public String notes = "";
        public String formattedTime = "";
        public int orderRevision = 1;
        public boolean isReprint = false;

        public double subtotalPkr = 0;
        public double totalPkr = 0;
        public String itemsJson = "[]";
    }

    public static final class FormattedPayload {
        public final String plainText;
        public final byte[] escPosBytes;
        public final String escPosBase64;
        public final int columns;

        public FormattedPayload(String plainText, byte[] escPosBytes, String escPosBase64, int columns) {
            this.plainText = plainText;
            this.escPosBytes = escPosBytes;
            this.escPosBase64 = escPosBase64;
            this.columns = columns;
        }
    }

    private EscPosFormatter() {}

    public static int resolveColumns(String paperWidth) {
        return WIDTH_80MM.equalsIgnoreCase(paperWidth) ? 48 : 32;
    }

    public static String sanitizeAscii(String input) {
        if (input == null) return "";
        StringBuilder sb = new StringBuilder(input.length());
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (c == '\n' || c == '\r' || c == '\t') sb.append(' ');
            else if (c >= 32 && c <= 126) sb.append(c);
            else if (c == '\u2013' || c == '\u2014') sb.append('-');
        }
        return sb.toString().replaceAll("\\s+", " ").trim();
    }

    public static String repeatChar(char c, int count) {
        StringBuilder sb = new StringBuilder(Math.max(0, count));
        for (int i = 0; i < count; i++) sb.append(c);
        return sb.toString();
    }

    public static String padRightLeft(String left, String right, int width) {
        String l = sanitizeAscii(left);
        String r = sanitizeAscii(right);
        if (l.length() + r.length() + 1 <= width) {
            return l + repeatChar(' ', width - l.length() - r.length()) + r;
        }
        int maxL = Math.max(4, width - r.length() - 1);
        if (l.length() > maxL) l = l.substring(0, maxL);
        return l + repeatChar(' ', Math.max(1, width - l.length() - r.length())) + r;
    }

    public static List<String> wrapText(String text, int width) {
        List<String> lines = new ArrayList<>();
        String clean = sanitizeAscii(text);
        if (clean.isEmpty()) return lines;
        StringBuilder cur = new StringBuilder();
        for (String w : clean.split(" ")) {
            if (cur.length() == 0) cur.append(w);
            else if (cur.length() + 1 + w.length() <= width) cur.append(' ').append(w);
            else {
                lines.add(cur.toString());
                cur = new StringBuilder(w);
            }
        }
        if (cur.length() > 0) lines.add(cur.toString());
        return lines;
    }

    public static FormattedPayload buildPayload(WaiterSlipData data, String documentType, String paperWidth) {
        int cols = resolveColumns(paperWidth);
        String doc = documentType == null ? DOC_KITCHEN_TICKET : documentType.trim().toLowerCase(Locale.US);
        boolean isBill = DOC_TABLE_BILL.equals(doc);
        boolean isKitchen = !isBill;

        String divider = repeatChar('-', cols);
        String strongDivider = repeatChar('=', cols);
        StringBuilder plain = new StringBuilder();
        ByteArrayOutputStream out = new ByteArrayOutputStream();

        writeBytes(out, CMD_INIT);
        writeBytes(out, CMD_ALIGN_CENTER);
        writeBytes(out, CMD_BOLD_ON);
        writeBytes(out, CMD_DOUBLE_SIZE_ON);

        if (DOC_KITCHEN_ADDON.equals(doc)) {
            writeLine(out, plain, "ADD-ON KOT");
        } else if (DOC_UPDATED_ORDER.equals(doc)) {
            writeLine(out, plain, "UPDATED KOT");
        } else if (isBill) {
            writeLine(out, plain, sanitizeAscii(data.restaurantName));
        } else {
            writeLine(out, plain, "KITCHEN KOT");
        }

        writeBytes(out, CMD_NORMAL_SIZE);
        writeBytes(out, CMD_BOLD_OFF);

        if (isBill && !sanitizeAscii(data.restaurantSubtitle).isEmpty()) {
            writeLine(out, plain, sanitizeAscii(data.restaurantSubtitle));
        }

        String banner;
        if (data.isReprint || DOC_REPRINT.equals(doc)) {
            banner = "*** REPRINT / DUPLICATE ***";
        } else if (DOC_KITCHEN_ADDON.equals(doc)) {
            banner = "EXTRA ITEMS (REV " + data.orderRevision + ")";
        } else if (DOC_UPDATED_ORDER.equals(doc)) {
            banner = "UPDATED ORDER (REV " + data.orderRevision + ")";
        } else if (isBill) {
            banner = "DINE-IN TABLE BILL";
        } else {
            banner = "WAITER KITCHEN TICKET";
        }
        writeBytes(out, CMD_BOLD_ON);
        writeLine(out, plain, banner);
        writeBytes(out, CMD_BOLD_OFF);

        writeBytes(out, CMD_ALIGN_LEFT);
        writeLine(out, plain, strongDivider);

        // Prominent Table Number at TOP
        if (!sanitizeAscii(data.tableLabel).isEmpty()) {
            writeBytes(out, CMD_BOLD_ON);
            writeBytes(out, CMD_DOUBLE_SIZE_ON);
            writeLine(out, plain, sanitizeAscii(data.tableLabel).toUpperCase(Locale.US));
            writeBytes(out, CMD_NORMAL_SIZE);
            writeBytes(out, CMD_BOLD_OFF);
        }

        writeLine(out, plain, padRightLeft("Order: " + sanitizeAscii(data.orderNumber), "DINE-IN", cols));
        writeLine(out, plain, padRightLeft("Waiter: " + sanitizeAscii(data.waiterName), "Guests: " + Math.max(1, data.guestCount), cols));
        if (!sanitizeAscii(data.formattedTime).isEmpty()) {
            writeLine(out, plain, "Time:   " + sanitizeAscii(data.formattedTime));
        }
        if (isKitchen && !sanitizeAscii(data.spiceLevel).isEmpty()) {
            writeLine(out, plain, "Spice:  " + sanitizeAscii(data.spiceLevel));
        }

        writeLine(out, plain, divider);
        writeBytes(out, CMD_BOLD_ON);
        writeLine(out, plain, isKitchen
                ? padRightLeft("QTY  DISH", "PREP", cols)
                : padRightLeft("ITEM (QTY)", "AMOUNT", cols));
        writeBytes(out, CMD_BOLD_OFF);
        writeLine(out, plain, divider);

        try {
            JSONArray items = new JSONArray(data.itemsJson == null || data.itemsJson.trim().isEmpty() ? "[]" : data.itemsJson);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String name = sanitizeAscii(item.optString("name", "Item"));
                String variant = sanitizeAscii(item.optString("variant", ""));
                int qty = Math.max(1, item.optInt("quantity", 1));
                double unitPrice = item.optDouble("price", item.optDouble("unitPricePkr", 0));
                double lineTotal = item.optDouble("lineTotal", unitPrice * qty);
                String note = sanitizeAscii(item.optString("notes", ""));

                String fullName = variant.isEmpty() ? name : (name + " (" + variant + ")");
                if (isKitchen) {
                    writeBytes(out, CMD_BOLD_ON);
                    writeLine(out, plain, qty + "x " + fullName);
                    writeBytes(out, CMD_BOLD_OFF);
                    if (!note.isEmpty()) {
                        for (String nl : wrapText("  >> " + note, cols)) {
                            writeLine(out, plain, nl);
                        }
                    }
                } else {
                    String qtyLabel = qty + "x " + fullName;
                    String amt = String.format(Locale.US, "Rs %.0f", lineTotal);
                    if (qtyLabel.length() + amt.length() + 1 <= cols) {
                        writeLine(out, plain, padRightLeft(qtyLabel, amt, cols));
                    } else {
                        for (String nl : wrapText(qtyLabel, cols)) writeLine(out, plain, nl);
                        writeLine(out, plain, padRightLeft("   " + qty + " @ " + String.format(Locale.US, "%.0f", unitPrice), amt, cols));
                    }
                }
            }
        } catch (Exception ignored) {
            writeLine(out, plain, "(Items unavailable)");
        }

        if (!sanitizeAscii(data.notes).isEmpty()) {
            writeLine(out, plain, divider);
            for (String nl : wrapText("NOTE: " + data.notes, cols)) {
                writeLine(out, plain, nl);
            }
        }

        if (isBill) {
            writeLine(out, plain, strongDivider);
            writeBytes(out, CMD_BOLD_ON);
            writeLine(out, plain, padRightLeft("ESTIMATED BILL", String.format(Locale.US, "Rs %.0f", Math.max(0, data.totalPkr)), cols));
            writeBytes(out, CMD_BOLD_OFF);
            writeLine(out, plain, divider);
            writeBytes(out, CMD_ALIGN_CENTER);
            writeLine(out, plain, "Please settle bill at Counter.");
            for (String fl : wrapText(data.footerText, cols)) writeLine(out, plain, fl);
        } else {
            writeLine(out, plain, strongDivider);
            writeBytes(out, CMD_ALIGN_CENTER);
            writeLine(out, plain, "-- END OF KITCHEN TICKET --");
        }

        writeBytes(out, CMD_FEED_4);
        writeBytes(out, CMD_PARTIAL_CUT);

        byte[] bytes = out.toByteArray();
        return new FormattedPayload(plain.toString(), bytes, encodeBase64(bytes), cols);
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
