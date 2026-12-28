package com.shanwari.admin.data.local;

import android.content.Context;

import androidx.room.Database;
import androidx.room.Room;
import androidx.room.RoomDatabase;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Database(
        entities = {
                AdminSessionEntity.class,
                CachedPayloadEntity.class,
                PendingAdminOpEntity.class,
                AdminNotificationEntity.class,
                SyncHistoryEntity.class
        },
        version = 1,
        exportSchema = false
)
public abstract class AdminDatabase extends RoomDatabase {
    public static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static volatile AdminDatabase INSTANCE;

    public abstract AdminDao adminDao();

    public static AdminDatabase getInstance(Context context) {
        if (INSTANCE == null) {
            synchronized (AdminDatabase.class) {
                if (INSTANCE == null) {
                    INSTANCE = Room.databaseBuilder(
                                    context.getApplicationContext(),
                                    AdminDatabase.class,
                                    "dera_admin_offline.db"
                            )
                            .fallbackToDestructiveMigration()
                            .build();
                }
            }
        }
        return INSTANCE;
    }
}
