package com.shanwari.rider.data;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import java.io.PrintWriter;
import java.io.StringWriter;

public final class CrashShield {
    private static final String PREF_NAME = "dera_rider_crash_shield";
    private static final String KEY_LAST_CRASH = "last_crash_trace";

    private CrashShield() {}

    public static void install(Context context) {
        if (context == null) return;
        final Context appCtx = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler defaultHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                StringWriter sw = new StringWriter();
                throwable.printStackTrace(new PrintWriter(sw));
                String trace = sw.toString();
                if (trace.length() > 3500) {
                    trace = trace.substring(0, 3500);
                }
                SharedPreferences prefs = appCtx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
                prefs.edit().putString(KEY_LAST_CRASH, trace).commit();
                Log.e("DeraRiderCrashShield", trace);
            } catch (Throwable ignored) {
            }
            if (defaultHandler != null) {
                defaultHandler.uncaughtException(thread, throwable);
            }
        });
    }

    public static String getLastCrash(Context context) {
        if (context == null) return "";
        try {
            return context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                    .getString(KEY_LAST_CRASH, "");
        } catch (Throwable ignored) {
            return "";
        }
    }

    public static void clearLastCrash(Context context) {
        if (context == null) return;
        try {
            context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(KEY_LAST_CRASH)
                    .apply();
        } catch (Throwable ignored) {
        }
    }
}
