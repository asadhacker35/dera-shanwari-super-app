package com.derashanwari.waiter.data.local;

import android.content.Context;

import androidx.room.Database;
import androidx.room.Room;
import androidx.room.RoomDatabase;

@Database(
    entities = {
        WaiterSessionEntity.class,
        MenuCategoryEntity.class,
        MenuItemEntity.class,
        DiningTableEntity.class,
        DineInOrderEntity.class,
        PendingWaiterOpEntity.class,
        PrintJobEntity.class,
        SyncHistoryEntity.class,
        WaiterNotificationEntity.class,
        OperationalSettingEntity.class
    },
    version = 2,
    exportSchema = false
)
public abstract class WaiterDatabase extends RoomDatabase {

    private static volatile WaiterDatabase INSTANCE;

    public abstract WaiterDao waiterDao();

    public static WaiterDatabase getInstance(Context context) {
        if (INSTANCE == null) {
            synchronized (WaiterDatabase.class) {
                if (INSTANCE == null) {
                    INSTANCE = Room.databaseBuilder(
                            context.getApplicationContext(),
                            WaiterDatabase.class,
                            "dera_shanwari_waiter.db"
                    ).fallbackToDestructiveMigration().build();
                }
            }
        }
        return INSTANCE;
    }
}
