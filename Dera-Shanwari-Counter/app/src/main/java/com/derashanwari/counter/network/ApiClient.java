package com.derashanwari.counter.network;

import com.derashanwari.counter.BuildConfig;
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

/**
 * Production HTTP client for Dera Shanwari Counter backend (/api/sql/* and /api/push/*).
 *
 * Resilience guarantees:
 * 1. Attaches real Firebase ID token via Authorization: Bearer <idToken>.
 * 2. Flexible JSON extraction: cleanly parses { ok, orders: [...] }, { data: [...] },
 *    or raw JSONArray [...] responses without ever failing with "Failed to parse orders response."
 * 3. Detects HTML proxy/auth interstitials cleanly so callers gracefully fall back to Firestore/Room cache.
 */
public class ApiClient {

    private static final MediaType JSON_MEDIA = MediaType.get("application/json; charset=utf-8");

    public static final class ApiResult {
        public final boolean ok;
        public final int statusCode;
        public final JSONObject jsonObject;
        public final JSONArray jsonArray;
        public final String errorMessage;
        public final boolean isHtmlInterstitial;

        public ApiResult(boolean ok, int statusCode, JSONObject jsonObject, JSONArray jsonArray, String errorMessage, boolean isHtmlInterstitial) {
            this.ok = ok;
            this.statusCode = statusCode;
            this.jsonObject = jsonObject;
            this.jsonArray = jsonArray;
            this.errorMessage = errorMessage;
            this.isHtmlInterstitial = isHtmlInterstitial;
        }
    }

    private final OkHttpClient client;
    private final String baseUrl;

    public ApiClient() {
        this(BuildConfig.API_BASE_URL);
    }

    public ApiClient(String baseUrl) {
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.client = new OkHttpClient.Builder()
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .retryOnConnectionFailure(true)
                .build();
    }

    private String fetchIdTokenBlocking() {
        try {
            FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
            if (user == null) return null;
            GetTokenResult tokenResult = Tasks.await(user.getIdToken(false), 8, TimeUnit.SECONDS);
            return tokenResult != null ? tokenResult.getToken() : null;
        } catch (Exception e) {
            return null;
        }
    }

    public ApiResult getOrders(int limit) {
        return executeRequest("GET", "/api/sql/orders?limit=" + Math.max(20, limit), null);
    }

    public ApiResult upsertOrder(String orderId, JSONObject payload) {
        return executeRequest("PUT", "/api/sql/orders/" + orderId, payload);
    }

    public ApiResult patchOrder(String orderId, JSONObject payload) {
        return executeRequest("PATCH", "/api/sql/orders/" + orderId, payload);
    }

    public ApiResult upsertRiderAssignment(String assignmentId, JSONObject payload) {
        return executeRequest("PUT", "/api/sql/rider-assignments/" + assignmentId, payload);
    }

    public ApiResult upsertPrintJob(String printJobId, JSONObject payload) {
        return executeRequest("PUT", "/api/sql/print-jobs/" + printJobId, payload);
    }

    public ApiResult registerPushToken(String token, String deviceId) {
        try {
            JSONObject body = new JSONObject();
            body.put("fcmToken", token);
            body.put("portal", "counter");
            body.put("platform", "android_native");
            body.put("permissionState", "granted");
            body.put("enabled", true);
            body.put("deviceId", deviceId);
            return executeRequest("POST", "/api/push/register", body);
        } catch (Exception e) {
            return new ApiResult(false, 0, null, null, e.getMessage(), false);
        }
    }

    public ApiResult sendPortalAiChat(
            String portal,
            String message,
            String language,
            JSONArray history,
            JSONObject context
    ) {
        try {
            JSONObject body = new JSONObject();
            body.put("portal", portal != null ? portal : "counter");
            body.put("message", message != null ? message : "");
            body.put("language", language != null ? language : "en");
            if (history != null) body.put("history", history);
            if (context != null) body.put("context", context);
            return executeRequest("POST", "/api/ai/portal-chat", body);
        } catch (Exception e) {
            return new ApiResult(false, 0, null, null, e.getMessage(), false);
        }
    }

    public ApiResult executeRequest(String method, String path, JSONObject body) {
        String idToken = fetchIdTokenBlocking();
        Request.Builder rb = new Request.Builder()
                .url(baseUrl + path)
                .header("Accept", "application/json");
        if (idToken != null && !idToken.isEmpty()) {
            rb.header("Authorization", "Bearer " + idToken);
        }

        RequestBody reqBody = body != null ? RequestBody.create(body.toString(), JSON_MEDIA) : null;
        if ("POST".equals(method)) {
            rb.post(reqBody != null ? reqBody : RequestBody.create("{}", JSON_MEDIA));
        } else if ("PUT".equals(method)) {
            rb.put(reqBody != null ? reqBody : RequestBody.create("{}", JSON_MEDIA));
        } else if ("PATCH".equals(method)) {
            rb.patch(reqBody != null ? reqBody : RequestBody.create("{}", JSON_MEDIA));
        } else {
            rb.get();
        }

        try (Response response = client.newCall(rb.build()).execute()) {
            int code = response.code();
            String contentType = response.header("Content-Type", "");
            String raw = response.body() != null ? response.body().string() : "";
            return parseApiResponse(code, contentType, raw);
        } catch (IOException e) {
            return new ApiResult(false, 0, null, null, "Network error: " + e.getMessage(), false);
        }
    }

    /**
     * Pure static parser tested by unit tests to ensure orders/data/JSONArray/HTML responses
     * are always handled cleanly without brittle JSON exceptions.
     */
    public static ApiResult parseApiResponse(int statusCode, String contentType, String rawBody) {
        String trimmed = rawBody == null ? "" : rawBody.trim();
        boolean looksLikeHtml = (contentType != null && contentType.toLowerCase().contains("text/html"))
                || trimmed.startsWith("<!DOCTYPE")
                || trimmed.startsWith("<html")
                || trimmed.startsWith("<HTML");

        if (looksLikeHtml) {
            return new ApiResult(false, statusCode, null, null,
                    "Backend endpoint returned HTML interstitial; using cached/Firestore data.", true);
        }

        if (trimmed.isEmpty()) {
            boolean ok = statusCode >= 200 && statusCode < 300;
            return new ApiResult(ok, statusCode, new JSONObject(), null, ok ? null : "Empty response (" + statusCode + ")", false);
        }

        try {
            if (trimmed.startsWith("[")) {
                JSONArray arr = new JSONArray(trimmed);
                boolean ok = statusCode >= 200 && statusCode < 300;
                return new ApiResult(ok, statusCode, null, arr, ok ? null : "HTTP " + statusCode, false);
            }
            if (trimmed.startsWith("{")) {
                JSONObject obj = new JSONObject(trimmed);
                boolean ok = statusCode >= 200 && statusCode < 300 && obj.optBoolean("ok", true);
                JSONArray extractedArray = extractArrayFromEnvelope(obj);
                String err = ok ? null : obj.optString("error", obj.optString("message", "HTTP " + statusCode));
                return new ApiResult(ok, statusCode, obj, extractedArray, err, false);
            }
            return new ApiResult(false, statusCode, null, null,
                    "Unexpected non-JSON response (HTTP " + statusCode + ")", false);
        } catch (Exception e) {
            return new ApiResult(false, statusCode, null, null,
                    "Malformed JSON response (HTTP " + statusCode + ")", false);
        }
    }

    public static JSONArray extractArrayFromEnvelope(JSONObject obj) {
        if (obj == null) return null;
        if (obj.has("orders") && obj.optJSONArray("orders") != null) {
            return obj.optJSONArray("orders");
        }
        if (obj.has("data") && obj.optJSONArray("data") != null) {
            return obj.optJSONArray("data");
        }
        if (obj.has("items") && obj.optJSONArray("items") != null) {
            return obj.optJSONArray("items");
        }
        if (obj.has("assignments") && obj.optJSONArray("assignments") != null) {
            return obj.optJSONArray("assignments");
        }
        if (obj.has("printJobs") && obj.optJSONArray("printJobs") != null) {
            return obj.optJSONArray("printJobs");
        }
        return null;
    }
}
