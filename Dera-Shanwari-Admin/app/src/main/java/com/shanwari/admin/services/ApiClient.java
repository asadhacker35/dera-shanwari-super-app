package com.shanwari.admin.services;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.shanwari.admin.utils.PreferencesManager;

import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * Background HTTP client for Dera Shanwari Express + Supabase APIs.
 * Automatically attaches Firebase Auth ID Token. Never logs tokens or secrets.
 */
public final class ApiClient {
    private static final MediaType JSON_MEDIA = MediaType.get("application/json; charset=utf-8");
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(25, TimeUnit.SECONDS)
            .build();
    private static final ExecutorService IO_EXEC = Executors.newFixedThreadPool(4);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    public interface Callback {
        void onSuccess(int code, String body);
        void onError(int code, String errorMessage);
    }

    private ApiClient() {}

    public static void request(Context context, String method, String path, JSONObject jsonBody, boolean requireAuth, Callback cb) {
        final String baseUrl = PreferencesManager.getApiBaseUrl(context);
        final String fullUrl = path.startsWith("http") ? path : baseUrl + (path.startsWith("/") ? path : "/" + path);

        if (!requireAuth) {
            executeAsync(method, fullUrl, jsonBody, null, cb);
            return;
        }

        FirebaseUser user = null;
        try {
            user = FirebaseAuth.getInstance().getCurrentUser();
        } catch (Throwable ignored) {}

        if (user == null) {
            MAIN.post(() -> cb.onError(401, "Session expired. Please sign in again."));
            return;
        }

        user.getIdToken(false)
                .addOnSuccessListener(result -> executeAsync(method, fullUrl, jsonBody, result.getToken(), cb))
                .addOnFailureListener(e -> MAIN.post(() -> cb.onError(401, "Unable to verify session token.")));
    }

    private static void executeAsync(String method, String url, JSONObject body, String idToken, Callback cb) {
        IO_EXEC.execute(() -> {
            Request.Builder rb = new Request.Builder().url(url);
            rb.header("Accept", "application/json");
            if (idToken != null && !idToken.isEmpty()) {
                rb.header("Authorization", "Bearer " + idToken);
            }
            RequestBody reqBody = body != null ? RequestBody.create(body.toString(), JSON_MEDIA) : null;
            switch (method.toUpperCase()) {
                case "POST":
                    rb.post(reqBody != null ? reqBody : RequestBody.create("{}", JSON_MEDIA));
                    break;
                case "PUT":
                    rb.put(reqBody != null ? reqBody : RequestBody.create("{}", JSON_MEDIA));
                    break;
                case "PATCH":
                    rb.patch(reqBody != null ? reqBody : RequestBody.create("{}", JSON_MEDIA));
                    break;
                case "DELETE":
                    if (reqBody != null) rb.delete(reqBody);
                    else rb.delete();
                    break;
                default:
                    rb.get();
                    break;
            }

            try (Response resp = HTTP.newCall(rb.build()).execute()) {
                String respStr = resp.body() != null ? resp.body().string() : "";
                int code = resp.code();
                if (resp.isSuccessful()) {
                    String contentType = resp.header("Content-Type", "");
                    if (isHtmlBody(contentType, respStr)) {
                        MAIN.post(() -> cb.onError(code, "Server returned HTML instead of JSON. Check API URL in Settings."));
                    } else {
                        MAIN.post(() -> cb.onSuccess(code, respStr));
                    }
                } else {
                    String msg = extractErrorMessage(code, respStr);
                    MAIN.post(() -> cb.onError(code, msg));
                }
            } catch (IOException io) {
                MAIN.post(() -> cb.onError(0, "Network unavailable. Check internet connection."));
            } catch (Throwable t) {
                MAIN.post(() -> cb.onError(-1, "Request failed."));
            }
        });
    }

    private static boolean isHtmlBody(String contentType, String body) {
        String ct = contentType == null ? "" : contentType.toLowerCase();
        if (ct.contains("text/html")) return true;
        if (body == null) return false;
        String trimmed = body.trim().toLowerCase();
        return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html");
    }

    private static String extractErrorMessage(int code, String rawBody) {
        if (code == 401) return "Unauthorized session. Please sign in again.";
        if (code == 403) return "Forbidden: your account does not have permission for this action.";
        if (isHtmlBody("", rawBody)) return "Server returned an HTML error page (HTTP " + code + "). Check API URL in Settings.";
        try {
            JSONObject obj = new JSONObject(rawBody);
            String err = obj.optString("error", "");
            if (!err.isEmpty()) return err;
            String msg = obj.optString("message", "");
            if (!msg.isEmpty()) return msg;
        } catch (Throwable ignored) {}
        return "Server returned HTTP " + code;
    }
}
