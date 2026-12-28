package com.shanwari.admin.repositories;

import android.content.Context;

import com.shanwari.admin.services.ApiClient;

public class SettingsRepository {
    public void checkBackendHealth(Context context, ApiClient.Callback cb) {
        ApiClient.request(context, "GET", "/health", null, false, cb);
    }

    public void checkSqlHealth(Context context, ApiClient.Callback cb) {
        ApiClient.request(context, "GET", "/api/sql/health", null, false, cb);
    }
}
