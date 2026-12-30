package com.derashanwari.waiter.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.derashanwari.waiter.data.model.DiningOrder
import com.derashanwari.waiter.data.model.MenuCategory
import com.derashanwari.waiter.data.model.MenuItem
import com.derashanwari.waiter.data.model.MenuVariant
import com.derashanwari.waiter.data.model.OrderItem
import com.derashanwari.waiter.data.model.PendingSyncAction
import com.derashanwari.waiter.data.model.RestaurantTable
import org.json.JSONArray
import org.json.JSONObject

class WaiterLocalDb(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS menu_categories (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS menu_items (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                category_id TEXT NOT NULL,
                category_name TEXT NOT NULL,
                price_pkr REAL NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                available INTEGER NOT NULL DEFAULT 1,
                is_kitchen_item INTEGER NOT NULL DEFAULT 1,
                variants_json TEXT NOT NULL DEFAULT '[]'
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS tables_cache (
                id TEXT PRIMARY KEY,
                number INTEGER NOT NULL,
                label TEXT NOT NULL,
                floor TEXT NOT NULL,
                capacity INTEGER NOT NULL,
                status TEXT NOT NULL,
                active_order_id TEXT,
                assigned_waiter_id TEXT,
                assigned_waiter_name TEXT,
                updated_at_millis INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS orders_cache (
                id TEXT PRIMARY KEY,
                order_number TEXT NOT NULL,
                table_id TEXT NOT NULL,
                table_number INTEGER NOT NULL,
                waiter_id TEXT NOT NULL,
                waiter_name TEXT NOT NULL,
                status TEXT NOT NULL,
                items_json TEXT NOT NULL,
                subtotal_pkr REAL NOT NULL,
                total_pkr REAL NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                created_at_millis INTEGER NOT NULL,
                updated_at_millis INTEGER NOT NULL,
                kot_round INTEGER NOT NULL DEFAULT 1,
                is_synced INTEGER NOT NULL DEFAULT 1
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS pending_sync_queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action_type TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at_millis INTEGER NOT NULL,
                retry_count INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS menu_categories")
        db.execSQL("DROP TABLE IF EXISTS menu_items")
        db.execSQL("DROP TABLE IF EXISTS tables_cache")
        db.execSQL("DROP TABLE IF EXISTS orders_cache")
        db.execSQL("DROP TABLE IF EXISTS pending_sync_queue")
        onCreate(db)
    }

    fun replaceCategories(categories: List<MenuCategory>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("menu_categories", null, null)
            for (cat in categories) {
                val cv = ContentValues().apply {
                    put("id", cat.id)
                    put("name", cat.name)
                    put("sort_order", cat.sortOrder)
                }
                db.insertWithOnConflict("menu_categories", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCategories(): List<MenuCategory> {
        val result = mutableListOf<MenuCategory>()
        readableDatabase.rawQuery(
            "SELECT id, name, sort_order FROM menu_categories ORDER BY sort_order ASC, name ASC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result += MenuCategory(
                    id = cursor.getString(0),
                    name = cursor.getString(1),
                    sortOrder = cursor.getInt(2)
                )
            }
        }
        return result
    }

    fun replaceMenuItems(items: List<MenuItem>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("menu_items", null, null)
            for (item in items) {
                val variantsArr = JSONArray()
                item.variants.forEach { v ->
                    variantsArr.put(
                        JSONObject()
                            .put("name", v.name)
                            .put("priceDeltaPkr", v.priceDeltaPkr)
                    )
                }
                val cv = ContentValues().apply {
                    put("id", item.id)
                    put("name", item.name)
                    put("category_id", item.categoryId)
                    put("category_name", item.categoryName)
                    put("price_pkr", item.pricePkr)
                    put("description", item.description)
                    put("available", if (item.available) 1 else 0)
                    put("is_kitchen_item", if (item.isKitchenItem) 1 else 0)
                    put("variants_json", variantsArr.toString())
                }
                db.insertWithOnConflict("menu_items", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getMenuItems(): List<MenuItem> {
        val result = mutableListOf<MenuItem>()
        readableDatabase.rawQuery(
            "SELECT id, name, category_id, category_name, price_pkr, description, available, is_kitchen_item, variants_json FROM menu_items ORDER BY name ASC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val variants = parseVariantsJson(cursor.getString(8))
                result += MenuItem(
                    id = cursor.getString(0),
                    name = cursor.getString(1),
                    categoryId = cursor.getString(2),
                    categoryName = cursor.getString(3),
                    pricePkr = cursor.getDouble(4),
                    description = cursor.getString(5),
                    available = cursor.getInt(6) == 1,
                    isKitchenItem = cursor.getInt(7) == 1,
                    variants = variants
                )
            }
        }
        return result
    }

    fun replaceTables(tables: List<RestaurantTable>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("tables_cache", null, null)
            for (t in tables) {
                val cv = ContentValues().apply {
                    put("id", t.id)
                    put("number", t.number)
                    put("label", t.label)
                    put("floor", t.floor)
                    put("capacity", t.capacity)
                    put("status", t.status)
                    put("active_order_id", t.activeOrderId)
                    put("assigned_waiter_id", t.assignedWaiterId)
                    put("assigned_waiter_name", t.assignedWaiterName)
                    put("updated_at_millis", t.updatedAtMillis)
                }
                db.insertWithOnConflict("tables_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getTables(): List<RestaurantTable> {
        val result = mutableListOf<RestaurantTable>()
        readableDatabase.rawQuery(
            "SELECT id, number, label, floor, capacity, status, active_order_id, assigned_waiter_id, assigned_waiter_name, updated_at_millis FROM tables_cache ORDER BY floor ASC, number ASC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result += RestaurantTable(
                    id = cursor.getString(0),
                    number = cursor.getInt(1),
                    label = cursor.getString(2),
                    floor = cursor.getString(3),
                    capacity = cursor.getInt(4),
                    status = cursor.getString(5),
                    activeOrderId = cursor.getString(6),
                    assignedWaiterId = cursor.getString(7),
                    assignedWaiterName = cursor.getString(8),
                    updatedAtMillis = cursor.getLong(9)
                )
            }
        }
        return result
    }

    fun upsertOrder(order: DiningOrder) {
        val itemsArr = JSONArray()
        order.items.forEach { item ->
            itemsArr.put(
                JSONObject()
                    .put("menuItemId", item.menuItemId)
                    .put("name", item.name)
                    .put("quantity", item.quantity)
                    .put("unitPricePkr", item.unitPricePkr)
                    .put("variantName", item.variantName ?: JSONObject.NULL)
                    .put("notes", item.notes)
            )
        }
        val cv = ContentValues().apply {
            put("id", order.id)
            put("order_number", order.orderNumber)
            put("table_id", order.tableId)
            put("table_number", order.tableNumber)
            put("waiter_id", order.waiterId)
            put("waiter_name", order.waiterName)
            put("status", order.status)
            put("items_json", itemsArr.toString())
            put("subtotal_pkr", order.subtotalPkr)
            put("total_pkr", order.totalPkr)
            put("notes", order.notes)
            put("created_at_millis", order.createdAtMillis)
            put("updated_at_millis", order.updatedAtMillis)
            put("kot_round", order.kotRound)
            put("is_synced", if (order.isSynced) 1 else 0)
        }
        writableDatabase.insertWithOnConflict("orders_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun replaceSyncedOrders(orders: List<DiningOrder>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("orders_cache", "is_synced = 1", null)
            orders.forEach { upsertOrder(it.copy(isSynced = true)) }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getOrders(): List<DiningOrder> {
        val result = mutableListOf<DiningOrder>()
        readableDatabase.rawQuery(
            "SELECT id, order_number, table_id, table_number, waiter_id, waiter_name, status, items_json, subtotal_pkr, total_pkr, notes, created_at_millis, updated_at_millis, kot_round, is_synced FROM orders_cache ORDER BY updated_at_millis DESC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result += DiningOrder(
                    id = cursor.getString(0),
                    orderNumber = cursor.getString(1),
                    tableId = cursor.getString(2),
                    tableNumber = cursor.getInt(3),
                    waiterId = cursor.getString(4),
                    waiterName = cursor.getString(5),
                    status = cursor.getString(6),
                    items = parseOrderItemsJson(cursor.getString(7)),
                    subtotalPkr = cursor.getDouble(8),
                    totalPkr = cursor.getDouble(9),
                    notes = cursor.getString(10),
                    createdAtMillis = cursor.getLong(11),
                    updatedAtMillis = cursor.getLong(12),
                    kotRound = cursor.getInt(13),
                    isSynced = cursor.getInt(14) == 1
                )
            }
        }
        return result
    }

    fun enqueueSyncAction(actionType: String, payloadJson: String): Long {
        val cv = ContentValues().apply {
            put("action_type", actionType)
            put("payload_json", payloadJson)
            put("created_at_millis", System.currentTimeMillis())
            put("retry_count", 0)
        }
        return writableDatabase.insert("pending_sync_queue", null, cv)
    }

    fun getPendingSyncActions(): List<PendingSyncAction> {
        val result = mutableListOf<PendingSyncAction>()
        readableDatabase.rawQuery(
            "SELECT id, action_type, payload_json, created_at_millis, retry_count FROM pending_sync_queue ORDER BY id ASC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result += PendingSyncAction(
                    id = cursor.getLong(0),
                    actionType = cursor.getString(1),
                    payloadJson = cursor.getString(2),
                    createdAtMillis = cursor.getLong(3),
                    retryCount = cursor.getInt(4)
                )
            }
        }
        return result
    }

    fun getPendingSyncCount(): Int {
        readableDatabase.rawQuery("SELECT COUNT(*) FROM pending_sync_queue", null).use { cursor ->
            return if (cursor.moveToFirst()) cursor.getInt(0) else 0
        }
    }

    fun deletePendingSyncAction(id: Long) {
        writableDatabase.delete("pending_sync_queue", "id = ?", arrayOf(id.toString()))
    }

    fun incrementSyncRetry(id: Long) {
        writableDatabase.execSQL(
            "UPDATE pending_sync_queue SET retry_count = retry_count + 1 WHERE id = ?",
            arrayOf(id)
        )
    }

    private fun parseVariantsJson(raw: String?): List<MenuVariant> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val name = obj.optString("name", "").trim()
                    if (name.isNotEmpty()) {
                        add(MenuVariant(name = name, priceDeltaPkr = obj.optDouble("priceDeltaPkr", 0.0)))
                    }
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun parseOrderItemsJson(raw: String?): List<OrderItem> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    add(
                        OrderItem(
                            menuItemId = obj.optString("menuItemId", ""),
                            name = obj.optString("name", ""),
                            quantity = obj.optInt("quantity", 1),
                            unitPricePkr = obj.optDouble("unitPricePkr", 0.0),
                            variantName = if (obj.isNull("variantName")) null else obj.optString("variantName", null),
                            notes = obj.optString("notes", "")
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    companion object {
        private const val DB_NAME = "dera_shanwari_waiter.db"
        private const val DB_VERSION = 1
    }
}
