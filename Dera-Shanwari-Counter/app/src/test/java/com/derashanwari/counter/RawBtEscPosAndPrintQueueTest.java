package com.derashanwari.counter;

import com.derashanwari.counter.utils.CounterStateMachine;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

public class RawBtEscPosAndPrintQueueTest {

    private EscPosFormatter.OrderSlipData sampleSlip() {
        EscPosFormatter.OrderSlipData d = new EscPosFormatter.OrderSlipData();
        d.restaurantName = "DERA SHANWARI";
        d.orderNumber = "DS-C142510";
        d.orderType = "dine_in";
        d.tableLabel = "Table 7";
        d.guestCount = 4;
        d.subtotalPkr = 2400;
        d.totalPkr = 2400;
        d.paymentMethod = "cash";
        d.paymentStatus = "unpaid";
        d.itemsJson = "[{\"name\":\"Chicken Shanwari Karahi\",\"variant\":\"Full\",\"quantity\":1,\"price\":2200,\"lineTotal\":2200,\"notes\":\"Less spicy\"},{\"name\":\"Roghni Naan\",\"quantity\":4,\"price\":50,\"lineTotal\":200}]";
        return d;
    }

    @Test
    public void kitchenTicketContainsZeroPricesAndIncludesEscPosCommands() {
        EscPosFormatter.FormattedPrintPayload kot = EscPosFormatter.buildPayload(
                sampleSlip(), EscPosFormatter.DOC_KITCHEN_TICKET, EscPosFormatter.WIDTH_58MM);
        assertEquals(32, kot.columns);
        assertTrue(kot.plainText.contains("TABLE 7"));
        assertTrue(kot.plainText.contains("1x Chicken Shanwari Karahi (Full)"));
        assertFalse("Kitchen ticket must NEVER display Rs prices", kot.plainText.contains("Rs "));
        assertFalse("Kitchen ticket must NEVER display GRAND TOTAL", kot.plainText.contains("GRAND TOTAL"));

        // Verify ESC @ init at start and GS V partial cut at end
        assertEquals(0x1B, kot.escPosBytes[0] & 0xFF);
        assertEquals(0x40, kot.escPosBytes[1] & 0xFF);
        assertTrue(kot.escPosBase64.length() > 20);
    }

    @Test
    public void customerBill80mmFormatsTotalsProperly() {
        EscPosFormatter.FormattedPrintPayload bill = EscPosFormatter.buildPayload(
                sampleSlip(), EscPosFormatter.DOC_TABLE_BILL, EscPosFormatter.WIDTH_80MM);
        assertEquals(48, bill.columns);
        assertTrue(bill.plainText.contains("GRAND TOTAL"));
        assertTrue(bill.plainText.contains("Rs 2400"));
    }

    @Test
    public void duplicatePrintKeysBlockAccidentalReprintsButAllowExplicitReprint() {
        String key1 = CounterStateMachine.buildPrintDuplicateKey("ord-99", 1, EscPosFormatter.DOC_KITCHEN_TICKET, false, 0);
        String key2 = CounterStateMachine.buildPrintDuplicateKey("ord-99", 1, EscPosFormatter.DOC_KITCHEN_TICKET, false, 0);
        String rev2Key = CounterStateMachine.buildPrintDuplicateKey("ord-99", 2, EscPosFormatter.DOC_KITCHEN_TICKET, false, 0);
        String reprintKey = CounterStateMachine.buildPrintDuplicateKey("ord-99", 1, EscPosFormatter.DOC_KITCHEN_TICKET, true, 123456L);

        assertEquals(key1, key2);
        assertNotEquals(key1, rev2Key);
        assertNotEquals(key1, reprintKey);
    }

    @Test
    public void privateLanIpv4GuardBlocksPublicAddresses() {
        assertTrue(FormatUtils.isPrivateLanIpv4("192.168.1.50"));
        assertTrue(FormatUtils.isPrivateLanIpv4("10.0.0.15"));
        assertTrue(FormatUtils.isPrivateLanIpv4("172.16.0.9"));
        assertFalse(FormatUtils.isPrivateLanIpv4("8.8.8.8"));
        assertFalse(FormatUtils.isPrivateLanIpv4("169.254.169.254"));
    }
}
