package com.derashanwari.waiter;

import com.derashanwari.waiter.utils.EscPosFormatter;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterTableResolver;

import org.junit.Test;

import static org.junit.Assert.*;

public class WaiterRawBtEscPosAndPrintQueueTest {

    private EscPosFormatter.WaiterSlipData sampleSlip() {
        EscPosFormatter.WaiterSlipData d = new EscPosFormatter.WaiterSlipData();
        d.orderNumber = "DS-W120501";
        d.tableLabel = "Table 7";
        d.guestCount = 4;
        d.waiterName = "Ali";
        d.spiceLevel = "Spicy";
        d.notes = "Less oil, serve naan hot";
        d.formattedTime = "28 Dec, 02:15 PM";
        d.orderRevision = 2;
        d.subtotalPkr = 2400;
        d.totalPkr = 2400;
        d.itemsJson = "[{\"name\":\"Mutton Karahi\",\"variant\":\"1 KG\",\"quantity\":1,\"price\":2200,\"lineTotal\":2200,\"notes\":\"Extra ginger\"},{\"name\":\"Roghni Naan\",\"quantity\":4,\"price\":50,\"lineTotal\":200}]";
        return d;
    }

    @Test
    public void kitchenKotAndAddonKotNeverPrintPricesAndIncludeEscPosInitAndCut() {
        EscPosFormatter.FormattedPayload kot58 = EscPosFormatter.buildPayload(
                sampleSlip(), EscPosFormatter.DOC_KITCHEN_TICKET, EscPosFormatter.WIDTH_58MM
        );
        assertEquals(32, kot58.columns);
        assertTrue(kot58.plainText.contains("KITCHEN KOT"));
        assertTrue(kot58.plainText.contains("TABLE 7"));
        assertTrue(kot58.plainText.contains("1x Mutton Karahi (1 KG)"));
        assertTrue(kot58.plainText.contains("Extra ginger"));
        assertFalse("Kitchen KOT must NEVER print PKR totals", kot58.plainText.contains("Rs 2200"));
        assertFalse("Kitchen KOT must NEVER print ESTIMATED BILL", kot58.plainText.contains("ESTIMATED BILL"));

        // Verify ESC @ init bytes and GS V partial cut bytes
        assertEquals(0x1B, kot58.escPosBytes[0] & 0xFF);
        assertEquals(0x40, kot58.escPosBytes[1] & 0xFF);
        int len = kot58.escPosBytes.length;
        assertEquals(0x1D, kot58.escPosBytes[len - 4] & 0xFF);
        assertEquals(0x56, kot58.escPosBytes[len - 3] & 0xFF);
        assertNotNull(kot58.escPosBase64);
        assertTrue(kot58.escPosBase64.length() > 20);

        EscPosFormatter.FormattedPayload addon80 = EscPosFormatter.buildPayload(
                sampleSlip(), EscPosFormatter.DOC_KITCHEN_ADDON, EscPosFormatter.WIDTH_80MM
        );
        assertEquals(48, addon80.columns);
        assertTrue(addon80.plainText.contains("ADD-ON KOT"));
        assertTrue(addon80.plainText.contains("EXTRA ITEMS (REV 2)"));
        assertFalse(addon80.plainText.contains("Rs 2400"));
    }

    @Test
    public void tableBillPrintsEstimatedTotalAndCounterSettlementNotice() {
        EscPosFormatter.FormattedPayload bill = EscPosFormatter.buildPayload(
                sampleSlip(), EscPosFormatter.DOC_TABLE_BILL, EscPosFormatter.WIDTH_80MM
        );
        assertTrue(bill.plainText.contains("DINE-IN TABLE BILL"));
        assertTrue(bill.plainText.contains("Rs 2400"));
        assertTrue(bill.plainText.contains("Please settle bill at Counter."));
    }

    @Test
    public void printDuplicateKeyPreventsAccidentalDoublePrintAndAllowsExplicitReprint() {
        String first = WaiterTableResolver.buildPrintDuplicateKey("dinein-1", 1, EscPosFormatter.DOC_KITCHEN_TICKET, false, 100L);
        String accidental = WaiterTableResolver.buildPrintDuplicateKey("dinein-1", 1, EscPosFormatter.DOC_KITCHEN_TICKET, false, 999L);
        assertEquals(first, accidental);

        String reprint = WaiterTableResolver.buildPrintDuplicateKey("dinein-1", 1, EscPosFormatter.DOC_KITCHEN_TICKET, true, 12345L);
        assertNotEquals(first, reprint);
        assertTrue(reprint.contains(":reprint:12345"));
    }

    @Test
    public void privateLanIpv4GuardBlocksPublicAddresses() {
        assertTrue(FormatUtils.isPrivateLanIpv4("192.168.1.200"));
        assertTrue(FormatUtils.isPrivateLanIpv4("10.0.0.50"));
        assertTrue(FormatUtils.isPrivateLanIpv4("172.16.0.10"));
        assertTrue(FormatUtils.isPrivateLanIpv4("127.0.0.1"));

        assertFalse(FormatUtils.isPrivateLanIpv4("8.8.8.8"));
        assertFalse(FormatUtils.isPrivateLanIpv4("172.32.0.1"));
        assertFalse(FormatUtils.isPrivateLanIpv4("example.com"));
        assertFalse(FormatUtils.isPrivateLanIpv4(""));
    }
}
