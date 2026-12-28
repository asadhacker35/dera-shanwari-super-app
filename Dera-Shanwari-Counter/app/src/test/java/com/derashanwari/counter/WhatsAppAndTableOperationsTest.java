package com.derashanwari.counter;

import com.derashanwari.counter.utils.TableStateResolver;
import com.derashanwari.counter.utils.WhatsAppOrderParser;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class WhatsAppAndTableOperationsTest {

    @Test
    public void whatsappParserMatchesCachedMenuAndFlagsUnresolvedItems() {
        List<WhatsAppOrderParser.CatalogItem> catalog = Arrays.asList(
                new WhatsAppOrderParser.CatalogItem("m1", "Chicken Shanwari Karahi", 2200, "Full"),
                new WhatsAppOrderParser.CatalogItem("m2", "Roghni Naan", 50, "")
        );

        String message = "Name: Bilal Khan\n"
                + "Phone: 0300-1234567\n"
                + "Address: House 12, Gulshan Block 4\n"
                + "https://maps.google.com/?q=24.9204,67.0942\n"
                + "1x Chicken Shanwari Karahi Full\n"
                + "4x Roghni Naan\n"
                + "2x Mystery Special Item";

        WhatsAppOrderParser.ParsedWhatsAppOrder parsed = WhatsAppOrderParser.parse(message, catalog);
        assertEquals("Bilal Khan", parsed.customerName);
        assertEquals("03001234567", parsed.customerPhone);
        assertEquals("delivery", parsed.orderType);
        assertNotNull(parsed.lat);
        assertEquals(3, parsed.items.size());
        assertEquals(1, parsed.unresolvedCount);
        assertEquals(2400.0, parsed.estimatedSubtotalPkr, 0.01);

        // Deterministic fingerprint prevents duplicate imports
        assertEquals(parsed.fingerprint, WhatsAppOrderParser.computeFingerprint(message));
    }

    @Test
    public void tableStateResolverDetectsOfflineMultiDeviceConflicts() {
        TableStateResolver.ConflictCheckResult conflict = TableStateResolver.detectTableConflict(
                "local-order-1", true, 1000L, "remote-order-2", 1200L);
        assertTrue(conflict.hasConflict);
        assertNotNull(conflict.reason);

        TableStateResolver.ConflictCheckResult clean = TableStateResolver.detectTableConflict(
                "same-order-1", true, 1000L, "same-order-1", 1200L);
        assertFalse(clean.hasConflict);
    }
}
