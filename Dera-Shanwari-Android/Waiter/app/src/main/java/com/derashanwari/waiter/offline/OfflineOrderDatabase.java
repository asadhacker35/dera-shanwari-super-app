package com.derashanwari.waiter.offline;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import com.derashanwari.waiter.models.OrderItemModel;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class OfflineOrderDatabase extends SQLiteOpenHelper {

    public static class PendingWaiterOrder {
        public long rowId;
        public String orderId;
        public String orderNumber;
        public String tableId;
        public String tableLabel;
        public double totalPkr;
        public List<OrderItemModel> items = new ArrayList<>();
    }

    private static final String DB_NAME = "dera_waiter_offline.db";
    private static final int DB_VERSION = 1;
    private static final String TABLE = "offline_waiter_orders";

    public OfflineOrderDatabase(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE " + TABLE + " ("
                + "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                + "order_id TEXT NOT NULL, "
                + "order_number TEXT NOT NULL, "
                + "table_id TEXT NOT NULL, "
                + "table_label TEXT NOT NULL, "
                + "total_pkr REAL NOT NULL, "
                + "items_json TEXT NOT NULL, "
                + "created_at INTEGER NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        db.execSQL("DROP TABLE IF EXISTS " + TABLE);
        onCreate(db);
    }

    public void enqueue(String orderId, String orderNumber, String tableId, String tableLabel,
                        double totalPkr, List<OrderItemModel> items) {
        try {
            JSONArray arr = new JSONArray();
            for (OrderItemModel it : items) {
                JSONObject o = new JSONObject();
                o.put("itemId", it.itemId);
                o.put("name", it.name);
                o.put("quantity", it.quantity);
                o.put("unitPricePkr", it.unitPricePkr);
                arr.put(o);
            }
            ContentValues cv = new ContentValues();
            cv.put("order_id", orderId);
            cv.put("order_number", orderNumber);
            cv.put("table_id", tableId);
            cv.put("table_label", tableLabel);
            cv.put("total_pkr", totalPkr);
            cv.put("items_json", arr.toString());
            cv.put("created_at", System.currentTimeMillis());
            getWritableDatabase().insert(TABLE, null, cv);
        } catch (Exception ignored) {}
    }

    public List<PendingWaiterOrder> getAllPending() {
        List<PendingWaiterOrder> list = new ArrayList<>();
        try (Cursor c = getReadableDatabase().query(TABLE,
                new String[]{"id", "order_id", "order_number", "table_id", "table_label", "total_pkr", "items_json"},
                null, null, null, null, "created_at ASC")) {
            while (c.moveToNext()) {
                PendingWaiterOrder p = new PendingWaiterOrder();
                p.rowId = c.getLong(0);
                p.orderId = c.getString(1);
                p.orderNumber = c.getString(2);
                p.tableId = c.getString(3);
                p.tableLabel = c.getString(4);
                p.totalPkr = c.getDouble(5);
                try {
                    JSONArray arr = new JSONArray(c.getString(6));
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.getJSONObject(i);
                        p.items.add(new OrderItemModel(
                                o.optString("itemId"),
                                o.optString("name"),
                                o.optInt("quantity", 1),
                                o.optDouble("unitPricePkr", 0)
                        ));
                    }
                } catch (Exception ignored) {}
                list.add(p);
            }
        }
        return list;
    }

    public void deleteRow(long rowId) {
        getWritableDatabase().delete(TABLE, "id = ?", new String[]{String.valueOf(rowId)});
    }

    public int count() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM " + TABLE, null)) {
            if (c.moveToFirst()) return c.getInt(0);
        }
        return 0;
    }
}
