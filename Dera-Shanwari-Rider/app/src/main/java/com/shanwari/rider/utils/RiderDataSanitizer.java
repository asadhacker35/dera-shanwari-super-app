package com.shanwari.rider.utils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Enforces strict financial data restriction for the Rider application at the data-ingestion
 * and notification layer — mirroring `stripFinancialFieldsForRider` in `src/lib/persistentCache.ts`.
 *
 * Riders must NEVER store or display bills, total sale, revenue, profit, payment proofs.
 * Sirf baqi COD (codDuePkr / remainingBalancePkr) guzarta hai, jo customer se lena hai.
 */
public final class RiderDataSanitizer {
    private static final Pattern FINANCIAL_KEY_PATTERN = Pattern.compile(
            "(total_?pkr|subtotal_?pkr|paid_?pkr|payment_?status|payment_?method|payment_?state|"
                    + "payment_?verification|payment_?proof|transaction_?id|collected_?cash|"
                    + "cod_?expected|cod_?collected|cod_?collection|cash_?handover|cash_?shortage|"
                    + "delivery_?fee|tax_?pkr|discount_?pkr|extra_?charges|unit_?price|line_?total|"
                    + "revenue|profit|price_?pkr|amount_?due|balance_?pkr|bill_?amount)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern SECRET_KEY_PATTERN = Pattern.compile(
            "(id_?token|access_?token|refresh_?token|auth_?token|session_?token|secret|"
                    + "api_?key|service_?role|authorization|password|passcode|private_?key|credential)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern CURRENCY_IN_TEXT_PATTERN = Pattern.compile(
            "(?i)(?:pkr|rs\\.?)\\s*[0-9,]+(?:\\.[0-9]+)?|\\b(?:collect|cod|bill|amount|paid)\\s*[:=]?\\s*(?:rs\\.?|pkr)?\\s*[0-9,]+",
            Pattern.CASE_INSENSITIVE
    );

    private RiderDataSanitizer() {}

    public static boolean isRestrictedKey(String key) {
        if (key == null) return false;
        String k = key.trim();
        // Sirf baqi COD allow hai, total/paid/bill phir bhi band hain.
        String lower = k.toLowerCase(Locale.US);
        if (lower.equals("codduepkr") || lower.equals("cod_due_pkr")
                || lower.equals("remainingbalancepkr") || lower.equals("remaining_balance_pkr")) {
            return false;
        }
        return FINANCIAL_KEY_PATTERN.matcher(k).find() || SECRET_KEY_PATTERN.matcher(k).find();
    }

    /**
     * Returns a deep copy of the JSONObject with all financial, payment, and credential keys removed.
     */
    public static JSONObject stripFinancialAndSecretFields(JSONObject source) {
        JSONObject clean = new JSONObject();
        if (source == null) return clean;
        Iterator<String> it = source.keys();
        while (it.hasNext()) {
            String key = it.next();
            if (isRestrictedKey(key)) continue;
            Object val = source.opt(key);
            try {
                if (val instanceof JSONObject) {
                    clean.put(key, stripFinancialAndSecretFields((JSONObject) val));
                } else if (val instanceof JSONArray) {
                    clean.put(key, stripFinancialArray((JSONArray) val));
                } else {
                    clean.put(key, val);
                }
            } catch (Exception ignored) {}
        }
        return clean;
    }

    private static JSONArray stripFinancialArray(JSONArray arr) {
        JSONArray out = new JSONArray();
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            Object val = arr.opt(i);
            if (val instanceof JSONObject) {
                out.put(stripFinancialAndSecretFields((JSONObject) val));
            } else if (val instanceof JSONArray) {
                out.put(stripFinancialArray((JSONArray) val));
            } else {
                out.put(val);
            }
        }
        return out;
    }

    /**
     * Strips any accidental currency amounts or COD figures from push notification bodies
     * so Rider notifications strictly never expose payment amounts.
     */
    public static String sanitizeNotificationText(String raw) {
        if (raw == null) return "";
        String cleaned = CURRENCY_IN_TEXT_PATTERN.matcher(raw).replaceAll("[Delivery Only]").trim();
        if (cleaned.toLowerCase(Locale.US).contains("payment proof")) {
            cleaned = cleaned.replaceAll("(?i)payment\\s*proof[^.\\n]*", "Delivery update");
        }
        return cleaned;
    }
}
