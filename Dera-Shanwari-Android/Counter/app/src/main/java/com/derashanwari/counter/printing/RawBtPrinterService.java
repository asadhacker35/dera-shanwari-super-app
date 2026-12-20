package com.derashanwari.counter.printing;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.util.Base64;

import androidx.annotation.NonNull;

import com.derashanwari.counter.models.OrderItemModel;
import com.derashanwari.counter.models.OrderModel;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public class RawBtPrinterService {

    public static final String RAWBT_PACKAGE = "ru.a402d.rawbtprinter";

    public static boolean isRawBtInstalled(@NonNull Context context) {
        try {
            context.getPackageManager().getPackageInfo(RAWBT_PACKAGE, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    public static boolean printKitchenTicket(@NonNull Context context,
                                             @NonNull String orderNumber,
                                             @NonNull String targetLabel,
                                             @NonNull List<OrderItemModel> items,
                                             int paperMm) {
        String text = buildKotText(orderNumber, targetLabel, items, paperMm == 58 ? 32 : 48);
        return sendRawEscPos(context, text);
    }

    public static boolean printCustomerBill(@NonNull Context context,
                                            @NonNull OrderModel order,
                                            int paperMm) {
        String text = buildCustomerBillText(order, paperMm == 58 ? 32 : 48);
        return sendRawEscPos(context, text);
    }

    public static boolean printTestReceipt(@NonNull Context context, int paperMm) {
        int width = paperMm == 58 ? 32 : 48;
        String sep = repeat('-', width);
        String body = "DERA SHANWARI RESTAURANT\n"
                + "Native Android Counter POS\n"
                + sep + "\n"
                + "Paper Width: " + paperMm + "mm\n"
                + "Time: " + nowStamp() + "\n"
                + "RawBT Print Bridge: OK\n"
                + sep + "\n\n\n";
        return sendRawEscPos(context, body);
    }

    public static boolean sendRawEscPos(@NonNull Context context, @NonNull String receiptText) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            // ESC @ (Initialize printer)
            out.write(new byte[]{0x1B, 0x40});
            out.write(receiptText.getBytes(StandardCharsets.UTF_8));
            // Feed + partial cut (GS V 66 3)
            out.write(new byte[]{0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x42, 0x03});

            String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("rawbt:base64," + base64));
            intent.setPackage(RAWBT_PACKAGE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String buildKotText(String orderNumber, String targetLabel, List<OrderItemModel> items, int width) {
        String sep = repeat('=', width);
        StringBuilder sb = new StringBuilder();
        sb.append("   *** KITCHEN ORDER (KOT) ***\n");
        sb.append("DERA SHANWARI RESTAURANT\n");
        sb.append(sep).append("\n");
        sb.append("Order : #").append(orderNumber).append("\n");
        sb.append("Target: ").append(targetLabel).append("\n");
        sb.append("Time  : ").append(nowStamp()).append("\n");
        sb.append(repeat('-', width)).append("\n");
        for (OrderItemModel it : items) {
            sb.append(String.format(Locale.US, "%-4s %s\n", it.quantity + "x", it.name));
        }
        sb.append(sep).append("\n\n");
        return sb.toString();
    }

    private static String buildCustomerBillText(OrderModel order, int width) {
        String sep = repeat('=', width);
        String dash = repeat('-', width);
        StringBuilder sb = new StringBuilder();
        sb.append("     DERA SHANWARI RESTAURANT\n");
        sb.append("       Fast Food & BBQ\n");
        sb.append(sep).append("\n");
        sb.append("Bill # : ").append(order.orderNumber).append("\n");
        if (order.tableLabel != null && !order.tableLabel.isEmpty()) {
            sb.append("Table  : ").append(order.tableLabel).append("\n");
        } else if (order.customerName != null && !order.customerName.isEmpty()) {
            sb.append("Guest  : ").append(order.customerName).append("\n");
        }
        sb.append("Type   : ").append(order.orderType.toUpperCase(Locale.US)).append("\n");
        sb.append("Date   : ").append(nowStamp()).append("\n");
        sb.append(dash).append("\n");
        for (OrderItemModel it : order.items) {
            String left = it.quantity + "x " + it.name;
            String right = String.format(Locale.US, "Rs.%.0f", it.getLineTotal());
            sb.append(padLine(left, right, width)).append("\n");
        }
        sb.append(dash).append("\n");
        sb.append(padLine("TOTAL", String.format(Locale.US, "Rs. %,.0f", order.totalPkr), width)).append("\n");
        sb.append(sep).append("\n");
        sb.append("   Thank you for dining with us!\n\n");
        return sb.toString();
    }

    private static String padLine(String left, String right, int width) {
        int spaces = Math.max(1, width - left.length() - right.length());
        return left + repeat(' ', spaces) + right;
    }

    private static String repeat(char c, int count) {
        StringBuilder sb = new StringBuilder(count);
        for (int i = 0; i < count; i++) sb.append(c);
        return sb.toString();
    }

    private static String nowStamp() {
        return new SimpleDateFormat("dd-MMM-yyyy hh:mm a", Locale.US).format(new Date());
    }
}
