package com.derashanwari.counter.network

import com.derashanwari.counter.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ApiResult<T>(
    val ok: Boolean,
    val data: T? = null,
    val error: String = ""
)

class ApiClient(
    private val baseUrl: String = BuildConfig.API_BASE_URL.trimEnd('/')
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    /**
     * Calls backend AI assistant endpoint: POST /api/ai/portal-chat
     */
    suspend fun sendPortalChat(
        message: String,
        history: List<Pair<String, String>> = emptyList(),
        idToken: String? = null
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        runCatching {
            val historyArray = JSONArray().apply {
                history.takeLast(8).forEach { (role, text) ->
                    put(JSONObject().put("role", role).put("content", text))
                }
            }
            val bodyJson = JSONObject().apply {
                put("portal", "counter")
                put("message", message)
                put("history", historyArray)
            }

            val reqBuilder = Request.Builder()
                .url("$baseUrl/api/ai/portal-chat")
                .post(bodyJson.toString().toRequestBody(jsonMediaType))
                .header("Accept", "application/json")

            if (!idToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $idToken")
            }

            client.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    return@withContext ApiResult(
                        ok = false,
                        error = "HTTP ${resp.code}: ${raw.take(180)}"
                    )
                }
                val parsed = runCatching { JSONObject(raw) }.getOrNull()
                val reply = parsed?.optString("reply")
                    ?.ifBlank { parsed.optString("message") }
                    ?.ifBlank { parsed.optString("text") }
                    ?.ifBlank { raw }
                    ?: raw
                ApiResult(ok = true, data = reply)
            }
        }.getOrElse { ex ->
            ApiResult(ok = false, error = ex.message ?: "Network error")
        }
    }

    /**
     * Relays raw ESC/POS bytes (Base64) to a LAN TCP printer via POST /api/print/tcp
     */
    suspend fun printViaTcpRelay(
        host: String,
        port: Int,
        payloadBase64: String,
        orderNumber: String,
        jobType: String,
        idToken: String? = null
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        runCatching {
            val bodyJson = JSONObject().apply {
                put("host", host)
                put("port", port)
                put("dataBase64", payloadBase64)
                put("orderNumber", orderNumber)
                put("jobType", jobType)
            }

            val reqBuilder = Request.Builder()
                .url("$baseUrl/api/print/tcp")
                .post(bodyJson.toString().toRequestBody(jsonMediaType))
                .header("Accept", "application/json")

            if (!idToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $idToken")
            }

            client.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    return@withContext ApiResult(
                        ok = false,
                        error = "TCP relay HTTP ${resp.code}: ${raw.take(180)}"
                    )
                }
                ApiResult(ok = true, data = "sent_tcp")
            }
        }.getOrElse { ex ->
            ApiResult(ok = false, error = ex.message ?: "TCP relay unreachable")
        }
    }

    /**
     * Fetches authoritative operational orders from GET /api/sql/orders?limit=200
     */
    suspend fun fetchSqlOrders(
        limit: Int = 200,
        idToken: String? = null
    ): ApiResult<JSONArray> = withContext(Dispatchers.IO) {
        runCatching {
            val reqBuilder = Request.Builder()
                .url("$baseUrl/api/sql/orders?limit=$limit")
                .get()
                .header("Accept", "application/json")
            if (!idToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $idToken")
            }
            client.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    return@withContext ApiResult(ok = false, error = "HTTP ${resp.code}: ${raw.take(160)}")
                }
                val trimmed = raw.trimStart()
                val arr = when {
                    trimmed.startsWith("[") -> JSONArray(trimmed)
                    trimmed.startsWith("{") -> {
                        val root = JSONObject(trimmed)
                        root.optJSONArray("orders") ?: root.optJSONArray("data") ?: JSONArray()
                    }
                    else -> JSONArray()
                }
                ApiResult(ok = true, data = arr)
            }
        }.getOrElse { ex ->
            ApiResult(ok = false, error = ex.message ?: "Network error")
        }
    }

    /**
     * Upserts a Counter/POS order to PUT /api/sql/orders/{orderId}
     */
    suspend fun upsertSqlOrder(
        orderId: String,
        payloadJson: String,
        idToken: String? = null
    ): ApiResult<Boolean> = sendSqlOrderMutation("PUT", orderId, payloadJson, idToken)

    /**
     * Patches order status/payment/rider on PATCH /api/sql/orders/{orderId}
     */
    suspend fun patchSqlOrder(
        orderId: String,
        payloadJson: String,
        idToken: String? = null
    ): ApiResult<Boolean> = sendSqlOrderMutation("PATCH", orderId, payloadJson, idToken)

    private suspend fun sendSqlOrderMutation(
        method: String,
        orderId: String,
        payloadJson: String,
        idToken: String?
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val reqBuilder = Request.Builder()
                .url("$baseUrl/api/sql/orders/$orderId")
                .method(method, payloadJson.toRequestBody(jsonMediaType))
                .header("Accept", "application/json")
            if (!idToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $idToken")
            }
            client.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    return@withContext ApiResult(ok = false, error = "HTTP ${resp.code}: ${raw.take(160)}")
                }
                ApiResult(ok = true, data = true)
            }
        }.getOrElse { ex ->
            ApiResult(ok = false, error = ex.message ?: "Network error")
        }
    }
}
