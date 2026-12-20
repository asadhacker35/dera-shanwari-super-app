package com.derashanwari.counter.offline;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class OfflineSyncDatabase extends SQLiteOpenHelper {

    public static class QueuedOrder {
        public long rowId;
        public String orderId;
        public String payloadJson;
    }

    private static final String DB_NAME = "dera_counter_offline.db";
    private static final int DB_VERSION = 1;
    private static final String TABLE_QUEUE = "queued_orders";

    public OfflineSyncDatabase(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE " + TABLE_QUEUE + " ("
                + "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                + "order_id TEXT NOT NULL, "
                + "payload_json TEXT NOT NULL, "
                + "created_at INTEGER NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        db.execSQL("DROP TABLE IF EXISTS " + TABLE_QUEUE);
        onCreate(db);
    }

    public void enqueueOrder(String orderId, JSONObject payload) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("order_id", orderId);
        cv.put("payload_json", payload.toString());
        cv.put("created_at", System.currentTimeMillis());
        db.insert(TABLE_QUEUE, null, cv);
    }

    public List<QueuedOrder> getPendingOrders() {
        List<QueuedOrder> list = new ArrayList<>();
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.query(TABLE_QUEUE, new String[]{"id", "order_id", "payload_json"},
                null, null, null, null, "created_at ASC")) {
            while (c.moveToNext()) {
                QueuedOrder q = new QueuedOrder();
                q.rowId = c.getLong(0);
                q.orderId = c.getString(1);
                q.payloadJson = c.getString(2);
                list.add(q);
            }
        }
        return list;
    }

    public void removeQueued(long rowId) {
        getWritableDatabase().delete(TABLE_QUEUE, "id = ?", new String[]{String.valueOf(rowId)});
    }

    public int countPending() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM " + TABLE_QUEUE, null)) {
            if (c.moveToFirst()) return c.getInt(0);
        }
        return 0;
    }
}
