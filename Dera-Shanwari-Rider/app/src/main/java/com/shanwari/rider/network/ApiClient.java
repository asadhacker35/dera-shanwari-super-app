package com.shanwari.rider.network;

import android.content.Context;

import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GetTokenResult;
import com.shanwari.rider.utils.RiderDataSanitizer;
import com.shanwari.rider.utils.RiderPrefs;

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
 * HTTPS-only OkHttp client connecting to the existing Dera Shanwari Express backend.
 * Automatically attaches Firebase ID Token (or Phone-Rider Bearer Token) and strips any
 * financial or credential keys from Rider responses.
 */
public final class ApiClient {
    private static final MediaType JSON_MEDIA = MediaType.get("application/json; charset=utf-8");

    public static class ApiResponse {
        public final int statusCode;
        public final boolean ok;
        public final JSONObject json;
        public final String rawBody;
        public final String error;

        public ApiResponse(int statusCode, boolean ok, JSONObject json, String rawBody, String error) {
            this.statusCode = statusCode;
            this.ok = ok;
            this.json = json;
            this.rawBody = rawBody;
            this.error = error;
        }

        public boolean isAuthRejected() {
            return statusCode == 401 || statusCode == 403;
        }

        public boolean isConflictOrGone() {
            return statusCode == 404 || statusCode == 409 || statusCode == 410;
        }
    }

    private static volatile ApiClient instance;
    private final Context appContext;
    private final OkHttpClient client;

    private ApiClient(Context context) {
        this.appContext = context.getApplicationContext();
        this.client = new OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .retryOnConnectionFailure(true)
                .build();
    }

    public static ApiClient getInstance(Context context) {
        if (instance == null) {
            synchronized (ApiClient.class) {
                if (instance == null) {
                    instance = new ApiClient(context);
                }
            }
        }
        return instance;
    }

    private String resolveBearerToken(boolean forceRefresh) {
        try {
            FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
            if (user != null) {
                GetTokenResult result = Tasks.await(user.getIdToken(forceRefresh), 10, TimeUnit.SECONDS);
                if (result != null && result.getToken() != null && !result.getToken().trim().isEmpty()) {
                    return result.getToken().trim();
                }
            }
        } catch (Exception ignored) {
        }
        String phoneToken = RiderPrefs.getInstance(appContext).getPhoneAuthToken();
        return (phoneToken == null || phoneToken.trim().isEmpty()) ? null : phoneToken.trim();
    }

    public ApiResponse getJson(String path, boolean requireAuth, boolean sanitize) {
        return execute("GET", path, null, requireAuth, sanitize);
    }

    public ApiResponse postJson(String path, JSONObject body, boolean requireAuth, boolean sanitize) {
        return execute("POST", path, body, requireAuth, sanitize);
    }

    public ApiResponse patchJson(String path, JSONObject body, boolean requireAuth, boolean sanitize) {
        return execute("PATCH", path, body, requireAuth, sanitize);
    }

    private ApiResponse execute(String method, String path, JSONObject body, boolean requireAuth, boolean sanitize) {
        String baseUrl = RiderPrefs.getInstance(appContext).getApiBaseUrl();
        String normalizedPath = path.startsWith("/") ? path : "/" + path;
        String url = baseUrl + normalizedPath;

        String token = requireAuth ? resolveBearerToken(false) : null;
        if (requireAuth && token == null) {
            return new ApiResponse(401, false, null, "", "Authentication token unavailable");
        }

        Request.Builder rb = new Request.Builder()
                .url(url)
                .header("Accept", "application/json");
        if (token != null) {
            rb.header("Authorization", "Bearer " + token);
        }

        if ("POST".equals(method)) {
            RequestBody reqBody = RequestBody.create(body == null ? "{}" : body.toString(), JSON_MEDIA);
            rb.post(reqBody);
        } else if ("PATCH".equals(method)) {
            RequestBody reqBody = RequestBody.create(body == null ? "{}" : body.toString(), JSON_MEDIA);
            rb.patch(reqBody);
        } else {
            rb.get();
        }

        try (Response resp = client.newCall(rb.build()).execute()) {
            int code = resp.code();
            ResponseBody respBody = resp.body();
            String text = respBody != null ? respBody.string() : "";
            JSONObject parsed = null;
            if (!text.trim().isEmpty() && text.trim().startsWith("{")) {
                try {
                    JSONObject rawObj = new JSONObject(text);
                    parsed = sanitize ? RiderDataSanitizer.stripFinancialAndSecretFields(rawObj) : rawObj;
                } catch (Exception ignored) {
                }
            }
            if (resp.isSuccessful()) {
                return new ApiResponse(code, true, parsed != null ? parsed : new JSONObject(), text, "");
            }
            String errMsg = parsed != null ? parsed.optString("error", "") : "";
            if (errMsg.isEmpty()) {
                errMsg = "HTTP " + code;
            }
            return new ApiResponse(code, false, parsed, text, errMsg);
        } catch (IOException e) {
            return new ApiResponse(0, false, null, "", e.getMessage() != null ? e.getMessage() : "Network error");
        } catch (Exception e) {
            return new ApiResponse(0, false, null, "", e.getMessage() != null ? e.getMessage() : "Request failed");
        }
    }
}
