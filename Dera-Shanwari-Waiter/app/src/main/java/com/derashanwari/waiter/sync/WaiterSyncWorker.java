package com.derashanwari.waiter.sync;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.derashanwari.waiter.WaiterApp;

public class WaiterSyncWorker extends Worker {

    public WaiterSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        WaiterApp app = WaiterApp.getInstance();
        if (app == null || app.getRepository() == null) {
            return Result.retry();
        }
        if (!app.getNetworkMonitor().checkOnlineNow()) {
            return Result.retry();
        }
        boolean ok = app.getRepository().runFullSyncBlocking();
        return ok ? Result.success() : Result.retry();
    }
}
