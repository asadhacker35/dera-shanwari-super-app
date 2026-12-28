package com.derashanwari.counter.data.local;

import android.content.Context;

import androidx.room.Database;
import androidx.room.Room;
import androidx.room.RoomDatabase;

@Database(
    entities = {
        CounterSessionEntity.class,
        MenuCategoryEntity.class,
        MenuItemEntity.class,
        DiningTableEntity.class,
        CounterOrderEntity.class,
        RiderSummaryEntity.class,
        PendingOperationEntity.class,
        PrintJobEntity.class,
        SyncHistoryEntity.class,
        CounterNotificationEntity.class,
        OperationalSettingEntity.class
    },
    version = 1,
    exportSchema = false
)
public abstract class CounterDatabase extends RoomDatabase {

    private static volatile CounterDatabase INSTANCE;

    public abstract CounterDao counterDao();

    public static CounterDatabase getInstance(Context context) {
        if (INSTANCE == null) {
            synchronized (CounterDatabase.class) {
                if (INSTANCE == null) {
                    INSTANCE = Room.databaseBuilder(
                            context.getApplicationContext(),
                            CounterDatabase.class,
                            "dera_shanwari_counter.db"
                    ).fallbackToDestructiveMigration().build();
                }
            }
        }
        return INSTANCE;
    }
}
