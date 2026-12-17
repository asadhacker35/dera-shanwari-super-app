package com.shanwari.rider.data;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;

import androidx.annotation.NonNull;

import java.util.Locale;

public final class LocaleHelper {
    private static final String PREFS = "dera_rider_prefs";
    private static final String KEY_LANG = "app_language";

    private LocaleHelper() {}

    @NonNull
    public static String getSavedLanguage(@NonNull Context context) {
        try {
            SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            return sp.getString(KEY_LANG, "en");
        } catch (Throwable ignored) {
            return "en";
        }
    }

    public static void setLanguage(@NonNull Context context, @NonNull String langCode) {
        String clean = "ur".equals(langCode) ? "ur" : "en";
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_LANG, clean)
                    .apply();
        } catch (Throwable ignored) {
        }
    }

    @NonNull
    public static Context wrapContext(@NonNull Context context) {
        try {
            String lang = getSavedLanguage(context);
            if (!"ur".equals(lang)) {
                return context;
            }
            Locale locale = new Locale("ur");
            Locale.setDefault(locale);
            Configuration config = new Configuration(context.getResources().getConfiguration());
            config.setLocale(locale);
            config.setLayoutDirection(locale);
            return context.createConfigurationContext(config);
        } catch (Throwable ignored) {
            return context;
        }
    }
}
