package com.derashanwari.waiter.printing;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import com.derashanwari.waiter.models.OrderItemModel;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public final class RawBtKitchenPrinter {
    private static final String RAWBT_PACKAGE = "ru.a402d.rawbtprinter";
    private RawBtKitchenPrinter() {}

    public static boolean printKot(Context context, String orderNumber, String tableLabel, List<OrderItemModel> items) {
        try {
            StringBuilder sb = new StringBuilder();
            sb.append("  *** WAITER KITCHEN KOT ***\n");
            sb.append("DERA SHANWARI RESTAURANT\n");
            sb.append("================================\n");
            sb.append("Order : #").append(orderNumber).append("\n");
            sb.append("Table : ").append(tableLabel).append("\n");
            sb.append("Time  : ").append(new SimpleDateFormat("hh:mm a", Locale.US).format(new Date())).append("\n");
            sb.append("--------------------------------\n");
            for (OrderItemModel it : items) {
                sb.append(it.quantity).append("x ").append(it.name).append("\n");
            }
            sb.append("================================\n\n");

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            out.write(new byte[]{0x1B, 0x40});
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            out.write(new byte[]{0x0A, 0x0A, 0x1D, 0x56, 0x42, 0x03});

            String b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("rawbt:base64," + b64));
            i.setPackage(RAWBT_PACKAGE);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
