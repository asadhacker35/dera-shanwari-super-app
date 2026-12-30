package com.derashanwari.admin.services

import com.derashanwari.admin.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ApiResponse(
    val code: Int,
    val body: String,
    val contentType: String,
    val isSuccessful: Boolean,
    val isHtml: Boolean
)

object ApiClient {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    /**
     * Guards against SPA HTML fallback pages masquerading as JSON responses.
     */
    fun isHtmlBody(contentType: String, respStr: String): Boolean {
        val ct = contentType.lowercase()
        val trimmed = respStr.trimStart()
        return ct.contains("text/html") ||
            trimmed.startsWith("<!doctype html", ignoreCase = true) ||
            trimmed.startsWith("<html", ignoreCase = true) ||
            trimmed.startsWith("<head", ignoreCase = true) ||
            trimmed.startsWith("<body", ignoreCase = true)
    }

    suspend fun get(path: String, bearerToken: String? = null): ApiResponse =
        withContext(Dispatchers.IO) {
            val url = buildUrl(path)
            val reqBuilder = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .get()
            if (!bearerToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $bearerToken")
            }
            execute(reqBuilder.build())
        }

    suspend fun post(path: String, payload: JSONObject, bearerToken: String? = null): ApiResponse =
        withContext(Dispatchers.IO) {
            val url = buildUrl(path)
            val reqBuilder = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(jsonMediaType))
            if (!bearerToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $bearerToken")
            }
            execute(reqBuilder.build())
        }

    suspend fun patch(path: String, payload: JSONObject, bearerToken: String? = null): ApiResponse =
        withContext(Dispatchers.IO) {
            val url = buildUrl(path)
            val reqBuilder = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .patch(payload.toString().toRequestBody(jsonMediaType))
            if (!bearerToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $bearerToken")
            }
            execute(reqBuilder.build())
        }

    private fun buildUrl(path: String): String {
        val base = BuildConfig.API_BASE_URL.trimEnd('/')
        val cleanPath = if (path.startsWith("/")) path else "/$path"
        return "$base$cleanPath"
    }

    private fun execute(request: Request): ApiResponse {
        client.newCall(request).execute().use { response ->
            val contentType = response.header("Content-Type") ?: ""
            val bodyStr = response.body?.string() ?: ""
            val html = isHtmlBody(contentType, bodyStr)
            return ApiResponse(
                code = response.code,
                body = bodyStr,
                contentType = contentType,
                isSuccessful = response.isSuccessful && !html,
                isHtml = html
            )
        }
    }
}
