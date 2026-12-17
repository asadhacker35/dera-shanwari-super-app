package com.derashanwari.counter;

import android.content.Intent;
import android.net.Uri;
import android.content.pm.PackageManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native Android RawBT Intent Bridge for ESC/POS 58mm/80mm thermal printing.
 * Dispatches rawbt:base64,<escposBase64> to ru.a402d.rawbtprinter if installed.
 */
@CapacitorPlugin(name = "RawBtPrint")
public class RawBtPrintPlugin extends Plugin {
    private static final String RAWBT_PACKAGE = "ru.a402d.rawbtprinter";

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        boolean installed = isPackageInstalled(RAWBT_PACKAGE);
        ret.put("available", installed);
        ret.put("packageName", RAWBT_PACKAGE);
        call.resolve(ret);
    }

    @PluginMethod
    public void printBase64(PluginCall call) {
        String base64 = call.getString("base64");
        String printJobId = call.getString("printJobId", "");

        if (base64 == null || base64.isEmpty()) {
            call.reject("Missing base64 ESC/POS payload.");
            return;
        }

        try {
            Uri rawbtUri = Uri.parse("rawbt:base64," + base64);
            Intent intent = new Intent(Intent.ACTION_VIEW, rawbtUri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (isPackageInstalled(RAWBT_PACKAGE)) {
                intent.setPackage(RAWBT_PACKAGE);
            }
            getContext().startActivity(intent);

            JSObject ret = new JSObject();
            ret.put("status", "sent_to_rawbt");
            ret.put("printJobId", printJobId);
            call.resolve(ret);
        } catch (Exception ex) {
            JSObject ret = new JSObject();
            ret.put("status", "failed");
            ret.put("error", "RawBT not installed or failed to launch: " + ex.getMessage());
            call.resolve(ret);
        }
    }

    private boolean isPackageInstalled(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, PackageManager.GET_ACTIVITIES);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }
}
