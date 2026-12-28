package com.shanwari.rider.utils;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.Locale;

/**
 * Pure coordinate validation, navigation URI generation, WhatsApp deep-link builder,
 * and auto-stop live tracking policy matching `src/lib/locationSharing.ts`.
 *
 * Never invents customer coordinates: uses real coordinates when valid, otherwise falls back
 * to the actual delivery address.
 */
public final class LocationNavigationUtils {
    private LocationNavigationUtils() {}

    public static boolean isValidLatLng(double lat, double lng) {
        if (Double.isNaN(lat) || Double.isNaN(lng) || Double.isInfinite(lat) || Double.isInfinite(lng)) {
            return false;
        }
        if (lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0) {
            return false;
        }
        // Reject uninitialized (0, 0) null-island coordinates
        return Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001;
    }

    public static String formatCoordinates(double lat, double lng) {
        if (!isValidLatLng(lat, lng)) return "Location not pinned";
        return String.format(Locale.US, "%.5f, %.5f", lat, lng);
    }

    public static String buildGoogleMapsWebUrl(double lat, double lng) {
        if (!isValidLatLng(lat, lng)) return null;
        return String.format(Locale.US, "https://www.google.com/maps?q=%.6f,%.6f", lat, lng);
    }

    /**
     * Builds the best navigation URI:
     * 1. Valid coordinates -> `google.navigation:q=lat,lng`
     * 2. No coordinates, non-empty address -> `google.navigation:q=<encoded address>`
     * 3. Neither -> null
     */
    public static String buildNavigationUri(double lat, double lng, String deliveryAddress) {
        if (isValidLatLng(lat, lng)) {
            return String.format(Locale.US, "google.navigation:q=%.6f,%.6f", lat, lng);
        }
        if (deliveryAddress != null && !deliveryAddress.trim().isEmpty()) {
            return "google.navigation:q=" + urlEncode(deliveryAddress.trim());
        }
        return null;
    }

    public static String buildGeoFallbackUri(double lat, double lng, String label, String deliveryAddress) {
        if (isValidLatLng(lat, lng)) {
            String lbl = (label == null || label.trim().isEmpty()) ? "Customer Delivery" : label.trim();
            return String.format(Locale.US, "geo:%.6f,%.6f?q=%.6f,%.6f(%s)",
                    lat, lng, lat, lng, urlEncode(lbl));
        }
        if (deliveryAddress != null && !deliveryAddress.trim().isEmpty()) {
            return "geo:0,0?q=" + urlEncode(deliveryAddress.trim());
        }
        return null;
    }

    public static String normalizePkPhone(String raw) {
        if (raw == null) return "";
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.startsWith("92") && digits.length() == 12) {
            return "0" + digits.substring(2);
        }
        return digits;
    }

    public static String toWhatsAppNumber(String raw) {
        String pk = normalizePkPhone(raw);
        if (pk.startsWith("0") && pk.length() >= 10) {
            return "92" + pk.substring(1);
        }
        return pk;
    }

    public static String buildWhatsAppDeliveryUrl(String customerPhone, String customerName, String riderName, String orderNumber) {
        String waNum = toWhatsAppNumber(customerPhone);
        if (waNum.isEmpty()) return null;
        String msg = "Assalam-o-Alaikum "
                + (customerName == null || customerName.trim().isEmpty() ? "" : customerName.trim())
                + ", main Dera Shanwari rider "
                + (riderName == null || riderName.trim().isEmpty() ? "Rider" : riderName.trim())
                + " bol raha hun. Aap ka order "
                + (orderNumber == null ? "" : orderNumber.trim())
                + " le kar aa raha hun.";
        return "https://wa.me/" + waNum + "?text=" + urlEncode(msg.trim());
    }

    /**
     * Mirrors `shouldAutoStopRiderLiveSharing` in `locationSharing.ts`.
     */
    public static boolean shouldAutoStopLiveSharing(boolean isLiveActive, int remainingActiveCount, String transitionedStatus, boolean riderIsOnline) {
        if (!isLiveActive) return false;
        if (!riderIsOnline) return true;
        if (transitionedStatus != null && DeliveryStateMachine.isTerminal(transitionedStatus)) {
            return remainingActiveCount <= 0;
        }
        return remainingActiveCount <= 0;
    }

    private static String urlEncode(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            return s.replace(" ", "%20");
        }
    }
}
