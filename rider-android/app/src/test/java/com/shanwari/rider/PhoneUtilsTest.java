package com.shanwari.rider;

import com.shanwari.rider.data.PhoneUtils;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class PhoneUtilsTest {

    @Test
    public void convertsPakistaniLocalNumberToWhatsAppUrl() {
        assertEquals("https://wa.me/923001234567", PhoneUtils.buildWhatsAppUrl("0300-1234567"));
        assertEquals("https://wa.me/923119876543", PhoneUtils.buildWhatsAppUrl("+92 311 9876543"));
        assertEquals("", PhoneUtils.buildWhatsAppUrl(""));
    }

    @Test
    public void buildsMapsUriWithCoordinatesOrAddressFallback() {
        assertEquals("google.navigation:q=31.5204,74.3587",
                PhoneUtils.buildMapsNavigationUri(31.5204, 74.3587, "Gulberg"));

        String fallback = PhoneUtils.buildMapsNavigationUri(null, null, "Main Boulevard Gulberg");
        assertTrue(fallback.startsWith("geo:0,0?q="));
        assertTrue(fallback.contains("Gulberg"));
    }
}
