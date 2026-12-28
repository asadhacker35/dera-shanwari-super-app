package com.derashanwari.counter.utils;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure Java mirror of src/lib/whatsappOrderParser.ts:
 * - Parses pasted WhatsApp order text locally using cached Room menu items (works 100% offline).
 * - Extracts customer name, Pakistani phone number, order type, table number, address, GPS link, notes.
 * - Matches requested items against cached menu items and flags uncertain/unresolved lines explicitly
 *   for Counter staff manual confirmation (NEVER fabricates menu names or prices).
 * - Computes deterministic message fingerprint to prevent accidental duplicate imports.
 */
public final class WhatsAppOrderParser {

    public static final class CatalogItem {
        public final String id;
        public final String name;
        public final double pricePkr;
        public final String variantLabel;

        public CatalogItem(String id, String name, double pricePkr, String variantLabel) {
            this.id = id;
            this.name = name;
            this.pricePkr = pricePkr;
            this.variantLabel = variantLabel == null ? "" : variantLabel;
        }
    }

    public static final class ParsedLineItem {
        public String rawLine;
        public String matchedItemId;
        public String matchedName;
        public String matchedVariant;
        public int quantity;
        public double unitPricePkr;
        public boolean resolved;
        public double confidence; // 0.0 - 1.0
    }

    public static final class ParsedWhatsAppOrder {
        public String fingerprint;
        public String customerName = "";
        public String customerPhone = "";
        public String orderType = "delivery";
        public String tableHint = "";
        public String deliveryAddress = "";
        public String mapUrl = "";
        public Double lat = null;
        public Double lng = null;
        public String notes = "";
        public final List<ParsedLineItem> items = new ArrayList<>();
        public int unresolvedCount = 0;
        public double estimatedSubtotalPkr = 0;
    }

    private static final Pattern PHONE_PATTERN = Pattern.compile("(?:\\+?92|0)?3\\d{2}[-\\s]?\\d{7}");
    private static final Pattern URL_PATTERN = Pattern.compile("https?://\\S+");
    private static final Pattern COORD_PATTERN = Pattern.compile("(-?\\d{1,2}\\.\\d{4,8})[,\\s]+(-?\\d{1,3}\\.\\d{4,8})");
    private static final Pattern TABLE_PATTERN = Pattern.compile("(?i)(?:table|tbl|t)\\s*#?\\s*(\\d{1,3})");
    private static final Pattern QTY_PREFIX_PATTERN = Pattern.compile("^\\s*(?:[-*]\\s*)?(\\d{1,2})\\s*[xX*]\\s*(.+)$");
    private static final Pattern QTY_LEADING_PATTERN = Pattern.compile("^\\s*(?:[-*]\\s*)?(\\d{1,2})\\s+([a-zA-Z].+)$");
    private static final Pattern QTY_SUFFIX_PATTERN = Pattern.compile("^\\s*(?:[-*]\\s*)?(.+?)\\s*[xX*]\\s*(\\d{1,2})\\s*$");

    private WhatsAppOrderParser() {}

    public static String computeFingerprint(String rawText) {
        String normalized = (rawText == null ? "" : rawText)
                .toLowerCase(Locale.US)
                .replaceAll("\\s+", " ")
                .trim();
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(normalized.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 12 && i < hash.length; i++) {
                hex.append(String.format(Locale.US, "%02x", hash[i]));
            }
            return "wa-" + hex;
        } catch (Exception e) {
            return "wa-" + Integer.toHexString(normalized.hashCode());
        }
    }

    public static ParsedWhatsAppOrder parse(String rawText, List<CatalogItem> catalog) {
        ParsedWhatsAppOrder result = new ParsedWhatsAppOrder();
        if (rawText == null || rawText.trim().isEmpty()) {
            result.fingerprint = computeFingerprint("");
            return result;
        }
        result.fingerprint = computeFingerprint(rawText);

        String lowerFull = rawText.toLowerCase(Locale.US);
        if (lowerFull.contains("dine in") || lowerFull.contains("dine-in") || TABLE_PATTERN.matcher(rawText).find()) {
            result.orderType = "dine_in";
        } else if (lowerFull.contains("takeaway") || lowerFull.contains("take away") || lowerFull.contains("pickup") || lowerFull.contains("pick up")) {
            result.orderType = "takeaway";
        } else {
            result.orderType = "delivery";
        }

        Matcher tableMatcher = TABLE_PATTERN.matcher(rawText);
        if (tableMatcher.find()) {
            result.tableHint = "Table " + tableMatcher.group(1);
        }

        Matcher phoneMatcher = PHONE_PATTERN.matcher(rawText);
        if (phoneMatcher.find()) {
            result.customerPhone = phoneMatcher.group().replaceAll("[\\s-]", "");
        }

        Matcher urlMatcher = URL_PATTERN.matcher(rawText);
        if (urlMatcher.find()) {
            result.mapUrl = urlMatcher.group();
        }

        Matcher coordMatcher = COORD_PATTERN.matcher(rawText);
        if (coordMatcher.find()) {
            try {
                result.lat = Double.parseDouble(coordMatcher.group(1));
                result.lng = Double.parseDouble(coordMatcher.group(2));
            } catch (NumberFormatException ignored) {}
        }

        String[] lines = rawText.split("\\r?\\n");
        StringBuilder noteBuilder = new StringBuilder();

        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;

            String lower = line.toLowerCase(Locale.US);
            if (lower.startsWith("name:") || lower.startsWith("customer:")) {
                result.customerName = line.substring(line.indexOf(':') + 1).trim();
                continue;
            }
            if (lower.startsWith("phone:") || lower.startsWith("mobile:") || lower.startsWith("contact:")) {
                String val = line.substring(line.indexOf(':') + 1).trim();
                if (!val.isEmpty()) result.customerPhone = val.replaceAll("[\\s-]", "");
                continue;
            }
            if (lower.startsWith("address:") || lower.startsWith("location:") || lower.startsWith("addr:")) {
                result.deliveryAddress = line.substring(line.indexOf(':') + 1).trim();
                continue;
            }
            if (lower.startsWith("note:") || lower.startsWith("notes:") || lower.startsWith("instructions:")) {
                if (noteBuilder.length() > 0) noteBuilder.append("; ");
                noteBuilder.append(line.substring(line.indexOf(':') + 1).trim());
                continue;
            }
            if (lower.startsWith("http://") || lower.startsWith("https://")
                    || lower.startsWith("order type:") || lower.startsWith("table:")) {
                continue;
            }
            if (PHONE_PATTERN.matcher(line).matches()) {
                continue;
            }

            // Try to parse as an item line
            int qty = 1;
            String itemText = line;
            boolean explicitQty = false;

            Matcher mPrefix = QTY_PREFIX_PATTERN.matcher(line);
            Matcher mSuffix = QTY_SUFFIX_PATTERN.matcher(line);
            Matcher mLeading = QTY_LEADING_PATTERN.matcher(line);

            if (mPrefix.matches()) {
                qty = parseSafeQty(mPrefix.group(1));
                itemText = mPrefix.group(2).trim();
                explicitQty = true;
            } else if (mSuffix.matches()) {
                itemText = mSuffix.group(1).trim();
                qty = parseSafeQty(mSuffix.group(2));
                explicitQty = true;
            } else if (mLeading.matches()) {
                qty = parseSafeQty(mLeading.group(1));
                itemText = mLeading.group(2).trim();
                explicitQty = true;
            }

            // Strip trailing price hints like "Rs 1200" if customer pasted from menu
            itemText = itemText.replaceAll("(?i)\\b(?:rs\\.?|pkr)\\s*\\d+\\b", "").trim();
            if (itemText.length() < 2) continue;

            CatalogItem best = findBestMatch(itemText, catalog);
            if (best != null) {
                double score = scoreMatch(itemText, best);
                ParsedLineItem parsed = new ParsedLineItem();
                parsed.rawLine = line;
                parsed.quantity = qty;
                parsed.confidence = score;
                if (score >= 0.45) {
                    parsed.matchedItemId = best.id;
                    parsed.matchedName = best.name;
                    parsed.matchedVariant = best.variantLabel;
                    parsed.unitPricePkr = best.pricePkr;
                    parsed.resolved = true;
                    result.estimatedSubtotalPkr += (best.pricePkr * qty);
                } else if (explicitQty) {
                    parsed.matchedName = itemText;
                    parsed.unitPricePkr = 0;
                    parsed.resolved = false;
                    result.unresolvedCount++;
                } else {
                    // Might be free-form address or customer name if not yet extracted
                    if (result.customerName.isEmpty() && line.length() <= 35 && !line.matches(".*\\d.*")) {
                        result.customerName = line;
                    } else if (result.deliveryAddress.isEmpty() && "delivery".equals(result.orderType)) {
                        result.deliveryAddress = line;
                    }
                    continue;
                }
                result.items.add(parsed);
            } else if (explicitQty) {
                ParsedLineItem unresolved = new ParsedLineItem();
                unresolved.rawLine = line;
                unresolved.matchedName = itemText;
                unresolved.quantity = qty;
                unresolved.unitPricePkr = 0;
                unresolved.resolved = false;
                unresolved.confidence = 0;
                result.unresolvedCount++;
                result.items.add(unresolved);
            }
        }

        result.notes = noteBuilder.toString();
        return result;
    }

    private static int parseSafeQty(String raw) {
        try {
            int q = Integer.parseInt(raw.trim());
            return Math.max(1, Math.min(q, 50));
        } catch (Exception e) {
            return 1;
        }
    }

    private static CatalogItem findBestMatch(String query, List<CatalogItem> catalog) {
        if (catalog == null || catalog.isEmpty()) return null;
        CatalogItem best = null;
        double bestScore = 0;
        for (CatalogItem item : catalog) {
            double score = scoreMatch(query, item);
            if (score > bestScore) {
                bestScore = score;
                best = item;
            }
        }
        return best;
    }

    private static double scoreMatch(String query, CatalogItem item) {
        String q = normalizeTokenText(query);
        String target = normalizeTokenText(item.name + " " + item.variantLabel);
        if (q.isEmpty() || target.isEmpty()) return 0;
        if (q.equals(target) || target.contains(q) || q.contains(target)) {
            return 0.92;
        }
        String[] qTokens = q.split(" ");
        String[] tTokens = target.split(" ");
        int matched = 0;
        for (String qt : qTokens) {
            if (qt.length() < 2) continue;
            for (String tt : tTokens) {
                if (tt.equals(qt) || (qt.length() >= 3 && (tt.startsWith(qt) || qt.startsWith(tt)))) {
                    matched++;
                    break;
                }
            }
        }
        if (qTokens.length == 0) return 0;
        return (double) matched / (double) Math.max(qTokens.length, 1);
    }

    private static String normalizeTokenText(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.US)
                .replaceAll("[^a-z0-9\\s]", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }
}
