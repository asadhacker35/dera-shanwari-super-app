package com.shanwari.rider.data;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;

public final class PhoneUtils {
    private PhoneUtils() {}

    @NonNull
    public static String cleanDialNumber(@Nullable String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[^0-9+]", "");
    }

    @NonNull
    public static String toWhatsAppDigits(@Nullable String raw) {
        if (raw == null) return "";
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return "";
        if (digits.startsWith("00")) {
            digits = digits.substring(2);
        } else if (digits.startsWith("0") && digits.length() == 11) {
            digits = "92" + digits.substring(1);
        }
        return digits;
    }

    @NonNull
    public static String buildWhatsAppUrl(@Nullable String rawPhone) {
        String digits = toWhatsAppDigits(rawPhone);
        if (digits.isEmpty()) return "";
        return "https://wa.me/" + digits;
    }

    @NonNull
    public static String buildMapsNavigationUri(
            @Nullable Double lat,
            @Nullable Double lng,
            @Nullable String address
    ) {
        if (lat != null && lng != null && !(lat == 0.0 && lng == 0.0)) {
            return "google.navigation:q=" + lat + "," + lng;
        }
        String addr = address != null ? address.trim() : "";
        if (!addr.isEmpty()) {
            try {
                return "geo:0,0?q=" + URLEncoder.encode(addr, "UTF-8");
            } catch (UnsupportedEncodingException e) {
                return "geo:0,0?q=" + addr;
            }
        }
        return "";
    }
}
