package com.derashanwari.waiter.network;

import com.derashanwari.waiter.BuildConfig;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GetTokenResult;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Authenticated HTTP client for the shared Dera Shanwari backend APIs.
 * Includes resilient JSON/HTML parsing so Cloud Run HTML interstitials or alternate
 * wrapper envelopes ({ok, orders}, {data}, raw JSONArray) NEVER trigger parse-error toasts.
 */
public class ApiClient {

    private static final MediaType JSON_MEDIA = MediaType.get("application/json; charset=utf-8");

    public static final class ApiResult {
        public final boolean ok;
        public final int statusCode;
        public final JSONObject jsonObject;
        public final JSONArray jsonArray;
        public final String errorMessage;
        public final boolean transientHtmlOrGateway;

        public ApiResult(boolean ok, int statusCode, JSONObject jsonObject, JSONArray jsonArray, String errorMessage, boolean transientHtmlOrGateway) {
            this.ok = ok;
            this.statusCode = statusCode;
            this.jsonObject = jsonObject;
            this.jsonArray = jsonArray;
            this.errorMessage = errorMessage;
            this.transientHtmlOrGateway = transientHtmlOrGateway;
        }
    }

    private final OkHttpClient client;

    public ApiClient() {
        this.client = new OkHttpClient.Builder()
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .build();
    }

    public ApiResult get(String path) {
        return execute("GET", path, null);
    }

    public ApiResult post(String path, JSONObject payload) {
        return execute("POST", path, payload == null ? "{}" : payload.toString());
    }

    public ApiResult patch(String path, JSONObject payload) {
        return execute("PATCH", path, payload == null ? "{}" : payload.toString());
    }

    private ApiResult execute(String method, String path, String bodyJson) {
        String url = BuildConfig.API_BASE_URL + (path.startsWith("/") ? path : ("/" + path));
        Request.Builder builder = new Request.Builder()
                .url(url)
                .header("Accept", "application/json");

        String token = fetchIdTokenBlocking();
        if (token != null && !token.isEmpty()) {
            builder.header("Authorization", "Bearer " + token);
        }

        if ("POST".equals(method)) {
            builder.post(RequestBody.create(bodyJson == null ? "{}" : bodyJson, JSON_MEDIA));
        } else if ("PATCH".equals(method)) {
            builder.patch(RequestBody.create(bodyJson == null ? "{}" : bodyJson, JSON_MEDIA));
        } else {
            builder.get();
        }

        try (Response response = client.newCall(builder.build()).execute()) {
            int code = response.code();
            ResponseBody rb = response.body();
            String raw = rb != null ? rb.string() : "";
            return parseApiResponse(code, raw);
        } catch (IOException e) {
            return new ApiResult(false, 0, null, null, "Network unreachable: " + e.getMessage(), false);
        } catch (Exception e) {
            return new ApiResult(false, 0, null, null, "Request failed: " + e.getMessage(), false);
        }
    }

    private String fetchIdTokenBlocking() {
        try {
            FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
            if (user == null) return null;
            GetTokenResult res = Tasks.await(user.getIdToken(false), 8, TimeUnit.SECONDS);
            return res != null ? res.getToken() : null;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Pure-Java resilient response parser (covered by JUnit tests).
     * Handles:
     * - Empty 2xx responses
     * - HTML gateway/Cloud Run interstitials (flagged as transientHtmlOrGateway)
     * - Raw JSONArray responses
     * - JSONObject envelopes: { ok, orders }, { ok, data }, { items }, or direct object
     */
    public static ApiResult parseApiResponse(int statusCode, String rawBody) {
        String trimmed = rawBody == null ? "" : rawBody.trim();
        if (trimmed.isEmpty()) {
            boolean success = statusCode >= 200 && statusCode < 300;
            return new ApiResult(success, statusCode, new JSONObject(), null, success ? null : ("HTTP " + statusCode), false);
        }

        String lower = trimmed.toLowerCase();
        if (lower.startsWith("<!doctype html") || lower.startsWith("<html") || lower.startsWith("<head")) {
            return new ApiResult(false, statusCode, null, null, "Server returned HTML gateway page (will retry silently).", true);
        }

        try {
            if (trimmed.startsWith("[")) {
                JSONArray arr = new JSONArray(trimmed);
                boolean ok = statusCode >= 200 && statusCode < 300;
                return new ApiResult(ok, statusCode, null, arr, ok ? null : ("HTTP " + statusCode), false);
            }
            if (trimmed.startsWith("{")) {
                JSONObject obj = new JSONObject(trimmed);
                JSONArray array = obj.optJSONArray("orders");
                if (array == null) array = obj.optJSONArray("data");
                if (array == null) array = obj.optJSONArray("items");
                if (array == null) array = obj.optJSONArray("tables");

                boolean httpOk = statusCode >= 200 && statusCode < 300;
                boolean jsonOk = !obj.has("ok") || obj.optBoolean("ok", true);
                boolean ok = httpOk && jsonOk;
                String err = ok ? null : obj.optString("error", obj.optString("message", "HTTP " + statusCode));
                return new ApiResult(ok, statusCode, obj, array, err, false);
            }
        } catch (Exception e) {
            return new ApiResult(false, statusCode, null, null, "Unexpected response format (HTTP " + statusCode + ")", false);
        }

        return new ApiResult(false, statusCode, null, null, "Non-JSON response (HTTP " + statusCode + ")", false);
    }
}
