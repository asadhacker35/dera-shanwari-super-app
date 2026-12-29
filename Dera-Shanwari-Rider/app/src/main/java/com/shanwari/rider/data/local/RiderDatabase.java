package com.shanwari.rider.data.local;

import android.content.Context;

import androidx.room.Database;
import androidx.room.Room;
import androidx.room.RoomDatabase;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Database(
        entities = {
                RiderProfileEntity.class,
                DeliveryAssignmentEntity.class,
                PendingOperationEntity.class,
                SyncHistoryEntity.class,
                RiderNotificationEntity.class
        },
        version = 2, // v2: codDuePkr (sirf baqi COD). fallbackToDestructiveMigration hai, purana cache dobara sync hoga.
        exportSchema = false
)
public abstract class RiderDatabase extends RoomDatabase {
    private static volatile RiderDatabase INSTANCE;
    public static final ExecutorService IO_EXECUTOR = Executors.newFixedThreadPool(4);

    public abstract RiderProfileDao riderProfileDao();
    public abstract DeliveryAssignmentDao deliveryAssignmentDao();
    public abstract PendingOperationDao pendingOperationDao();
    public abstract SyncHistoryDao syncHistoryDao();
    public abstract RiderNotificationDao riderNotificationDao();

    public static RiderDatabase getInstance(Context context) {
        if (INSTANCE == null) {
            synchronized (RiderDatabase.class) {
                if (INSTANCE == null) {
                    INSTANCE = Room.databaseBuilder(
                                    context.getApplicationContext(),
                                    RiderDatabase.class,
                                    "dera_shanwari_rider_offline.db"
                            )
                            .fallbackToDestructiveMigration()
                            .build();
                }
            }
        }
        return INSTANCE;
    }
}
