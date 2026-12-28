package com.shanwari.rider.sync;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.shanwari.rider.data.RiderRepository;

/**
 * WorkManager background synchronization worker.
 * Replays pending offline Rider delivery status updates, online/offline toggles, and profile edits
 * safely with duplicate prevention, conflict detection, and exponential retry on transient failures.
 */
public class RiderSyncWorker extends Worker {
    public RiderSyncWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        RiderRepository repo = RiderRepository.getInstance(getApplicationContext());
        RiderRepository.SyncBatchOutcome outcome = repo.processPendingOperationsBlocking();
        if (outcome == RiderRepository.SyncBatchOutcome.RETRY_NEEDED) {
            return Result.retry();
        }
        return Result.success();
    }
}
