package com.shanwari.admin.sync;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.shanwari.admin.data.local.AdminDao;
import com.shanwari.admin.data.local.AdminDatabase;
import com.shanwari.admin.data.local.PendingAdminOpEntity;
import com.shanwari.admin.data.local.SyncHistoryEntity;
import com.shanwari.admin.utils.PreferencesManager;

import java.util.List;
import java.util.UUID;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * WorkManager worker replaying queued offline Admin operations with Idempotency-Key
 * and conflict detection (HTTP 409 marks CONFLICT instead of silently overwriting).
 */
public class AdminSyncWorker extends Worker {
    private static final MediaType JSON_MEDIA = MediaType.get("application/json; charset=utf-8");

    public AdminSyncWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        AdminDao dao = AdminDatabase.getInstance(getApplicationContext()).adminDao();
        List<PendingAdminOpEntity> pending = dao.getPendingOpsSync();
        if (pending == null || pending.isEmpty()) {
            return Result.success();
        }

        String baseUrl = PreferencesManager.getApiBaseUrl(getApplicationContext());
        OkHttpClient client = new OkHttpClient();
        boolean needsRetry = false;
        int syncedCount = 0;
        int conflictCount = 0;

        for (PendingAdminOpEntity op : pending) {
            try {
                String path = op.endpoint.startsWith("/") ? op.endpoint : "/" + op.endpoint;
                Request.Builder rb = new Request.Builder()
                        .url(baseUrl + path)
                        .header("Accept", "application/json")
                        .header("Idempotency-Key", op.idempotencyKey == null || op.idempotencyKey.isEmpty()
                                ? op.opId : op.idempotencyKey);

                String token = fetchIdTokenBlocking();
                if (token != null && !token.isEmpty()) {
                    rb.header("Authorization", "Bearer " + token);
                }

                RequestBody body = RequestBody.create(op.payloadJson == null ? "{}" : op.payloadJson, JSON_MEDIA);
                if ("POST".equalsIgnoreCase(op.method)) rb.post(body);
                else if ("PUT".equalsIgnoreCase(op.method)) rb.put(body);
                else if ("DELETE".equalsIgnoreCase(op.method)) rb.delete(body);
                else rb.patch(body);

                try (Response resp = client.newCall(rb.build()).execute()) {
                    int code = resp.code();
                    op.updatedAtMs = System.currentTimeMillis();
                    if (code >= 200 && code < 300) {
                        op.status = "SYNCED";
                        op.lastError = "";
                        syncedCount++;
                    } else if (code == 409 || code == 412) {
                        op.status = "CONFLICT";
                        op.lastError = "Server conflict (HTTP " + code + ") — manual review required.";
                        conflictCount++;
                    } else if (code == 401 || code == 403) {
                        op.status = "FAILED";
                        op.lastError = "Authorization error (HTTP " + code + ").";
                    } else {
                        op.status = "PENDING";
                        op.retryCount++;
                        op.lastError = "HTTP " + code;
                        needsRetry = true;
                    }
                    dao.upsertPendingOp(op);
                }
            } catch (Throwable t) {
                op.status = "PENDING";
                op.retryCount++;
                op.lastError = t.getMessage() == null ? "Network error" : t.getMessage();
                op.updatedAtMs = System.currentTimeMillis();
                dao.upsertPendingOp(op);
                needsRetry = true;
            }
        }

        SyncHistoryEntity hist = new SyncHistoryEntity();
        hist.id = UUID.randomUUID().toString();
        hist.action = "Offline Queue Replay";
        hist.status = conflictCount > 0 ? "CONFLICT" : (needsRetry ? "RETRY" : "SYNCED");
        hist.detail = "Synced " + syncedCount + ", conflicts " + conflictCount + ", pending " + dao.countPendingOpsSync();
        hist.timestampMs = System.currentTimeMillis();
        dao.insertSyncHistory(hist);

        return needsRetry ? Result.retry() : Result.success();
    }

    private String fetchIdTokenBlocking() {
        try {
            com.google.firebase.auth.FirebaseUser user =
                    com.google.firebase.auth.FirebaseAuth.getInstance().getCurrentUser();
            if (user == null) return null;
            return com.google.android.gms.tasks.Tasks.await(user.getIdToken(false)).getToken();
        } catch (Throwable t) {
            return null;
        }
    }
}
