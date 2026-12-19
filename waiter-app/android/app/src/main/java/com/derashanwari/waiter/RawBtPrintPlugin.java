package com.derashanwari.waiter;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RawBtPrint")
public class RawBtPrintPlugin extends Plugin {
    private static final String RAWBT_PACKAGE = "ru.a402d.rawbtprinter";

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", isPackageInstalled(RAWBT_PACKAGE));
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
            boolean installed = isPackageInstalled(RAWBT_PACKAGE);
            Uri rawbtUri = Uri.parse("rawbt:base64," + base64);
            Intent intent = new Intent(Intent.ACTION_VIEW, rawbtUri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (installed) {
                intent.setPackage(RAWBT_PACKAGE);
            }
            if (!installed && intent.resolveActivity(getContext().getPackageManager()) == null) {
                JSObject ret = new JSObject();
                ret.put("status", "failed");
                ret.put("error", "RawBT Android app (ru.a402d.rawbtprinter) is not installed on this device.");
                call.resolve(ret);
                return;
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
