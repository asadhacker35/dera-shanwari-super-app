package com.derashanwari.counter.sync;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.data.repository.CounterRepository;

/**
 * Reliable WorkManager background worker that synchronizes all offline-created
 * Counter orders, Dine-In table changes, Rider assignments, and status updates
 * to the production backend automatically once connectivity returns.
 *
 * Notice: Sync retries NEVER re-trigger RawBT thermal printing.
 */
public class CounterSyncWorker extends Worker {

    public CounterSyncWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        CounterApp app = CounterApp.getInstance();
        if (app == null || app.getRepository() == null) {
            return Result.retry();
        }
        CounterRepository repo = app.getRepository();
        boolean ok = repo.processPendingOperationsBlocking();
        return ok ? Result.success() : Result.retry();
    }
}
