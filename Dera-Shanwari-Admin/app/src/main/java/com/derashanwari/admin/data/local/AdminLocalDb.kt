package com.derashanwari.admin.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.derashanwari.admin.data.models.AdminOrder
import com.derashanwari.admin.data.models.AuditLogEntry
import com.derashanwari.admin.data.models.DailyOffer
import com.derashanwari.admin.data.models.StaffMember
import org.json.JSONArray
import org.json.JSONObject

class AdminLocalDb(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE orders_cache (
                id TEXT PRIMARY KEY,
                order_number TEXT,
                channel TEXT,
                status TEXT,
                payment_status TEXT,
                payment_method TEXT,
                table_number TEXT,
                customer_name TEXT,
                customer_phone TEXT,
                total_pkr REAL,
                items_json TEXT,
                assigned_staff TEXT,
                notes TEXT,
                override_reason TEXT,
                created_at INTEGER,
                updated_at INTEGER
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE offers_cache (
                id TEXT PRIMARY KEY,
                title TEXT,
                description TEXT,
                original_price_pkr REAL,
                discounted_price_pkr REAL,
                discount_percent INTEGER,
                published INTEGER,
                category TEXT,
                updated_at INTEGER
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE staff_cache (
                email TEXT PRIMARY KEY,
                name TEXT,
                roles_csv TEXT,
                can_manage_offers INTEGER,
                can_release_tables INTEGER,
                status TEXT,
                updated_at INTEGER,
                updated_by TEXT
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE audit_logs (
                id TEXT PRIMARY KEY,
                action TEXT,
                actor_email TEXT,
                target TEXT,
                reason TEXT,
                timestamp INTEGER
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE sync_queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT,
                payload_json TEXT,
                created_at INTEGER
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS orders_cache")
        db.execSQL("DROP TABLE IF EXISTS offers_cache")
        db.execSQL("DROP TABLE IF EXISTS staff_cache")
        db.execSQL("DROP TABLE IF EXISTS audit_logs")
        db.execSQL("DROP TABLE IF EXISTS sync_queue")
        onCreate(db)
    }

    fun cacheOrders(orders: List<AdminOrder>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("orders_cache", null, null)
            for (o in orders) {
                val cv = ContentValues().apply {
                    put("id", o.id)
                    put("order_number", o.orderNumber)
                    put("channel", o.channel)
                    put("status", o.status)
                    put("payment_status", o.paymentStatus)
                    put("payment_method", o.paymentMethod)
                    put("table_number", o.tableNumber)
                    put("customer_name", o.customerName)
                    put("customer_phone", o.customerPhone)
                    put("total_pkr", o.totalPkr)
                    put("items_json", JSONArray().apply {
                        o.items.forEach {
                            put(JSONObject().apply {
                                put("name", it.name)
                                put("quantity", it.quantity)
                                put("unitPricePkr", it.unitPricePkr)
                                put("variant", it.variant)
                            })
                        }
                    }.toString())
                    put("assigned_staff", o.assignedStaff)
                    put("notes", o.notes)
                    put("override_reason", o.overrideReason)
                    put("created_at", o.createdAt)
                    put("updated_at", o.updatedAt)
                }
                db.insertWithOnConflict("orders_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCachedOrders(): List<AdminOrder> {
        val result = mutableListOf<AdminOrder>()
        readableDatabase.rawQuery("SELECT * FROM orders_cache ORDER BY created_at DESC", null).use { c ->
            while (c.moveToNext()) {
                val items = mutableListOf<com.derashanwari.admin.data.models.OrderItem>()
                val itemsJson = c.getString(c.getColumnIndexOrThrow("items_json")) ?: "[]"
                runCatching {
                    val arr = JSONArray(itemsJson)
                    for (i in 0 until arr.length()) {
                        val obj = arr.getJSONObject(i)
                        items.add(
                            com.derashanwari.admin.data.models.OrderItem(
                                name = obj.optString("name", "Item"),
                                quantity = obj.optInt("quantity", 1),
                                unitPricePkr = obj.optDouble("unitPricePkr", 0.0),
                                variant = obj.optString("variant", "")
                            )
                        )
                    }
                }
                result.add(
                    AdminOrder(
                        id = c.getString(c.getColumnIndexOrThrow("id")),
                        orderNumber = c.getString(c.getColumnIndexOrThrow("order_number")) ?: "",
                        channel = c.getString(c.getColumnIndexOrThrow("channel")) ?: "dine_in",
                        status = c.getString(c.getColumnIndexOrThrow("status")) ?: "pending",
                        paymentStatus = c.getString(c.getColumnIndexOrThrow("payment_status")) ?: "unpaid",
                        paymentMethod = c.getString(c.getColumnIndexOrThrow("payment_method")) ?: "cash",
                        tableNumber = c.getString(c.getColumnIndexOrThrow("table_number")) ?: "",
                        customerName = c.getString(c.getColumnIndexOrThrow("customer_name")) ?: "Walk-in",
                        customerPhone = c.getString(c.getColumnIndexOrThrow("customer_phone")) ?: "",
                        totalPkr = c.getDouble(c.getColumnIndexOrThrow("total_pkr")),
                        items = items,
                        assignedStaff = c.getString(c.getColumnIndexOrThrow("assigned_staff")) ?: "",
                        notes = c.getString(c.getColumnIndexOrThrow("notes")) ?: "",
                        overrideReason = c.getString(c.getColumnIndexOrThrow("override_reason")) ?: "",
                        createdAt = c.getLong(c.getColumnIndexOrThrow("created_at")),
                        updatedAt = c.getLong(c.getColumnIndexOrThrow("updated_at"))
                    )
                )
            }
        }
        return result
    }

    fun cacheOffers(offers: List<DailyOffer>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("offers_cache", null, null)
            for (offer in offers) {
                val cv = ContentValues().apply {
                    put("id", offer.id)
                    put("title", offer.title)
                    put("description", offer.description)
                    put("original_price_pkr", offer.originalPricePkr)
                    put("discounted_price_pkr", offer.discountedPricePkr)
                    put("discount_percent", offer.discountPercent)
                    put("published", if (offer.published) 1 else 0)
                    put("category", offer.category)
                    put("updated_at", offer.updatedAt)
                }
                db.insertWithOnConflict("offers_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun cacheStaff(staffList: List<StaffMember>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("staff_cache", null, null)
            for (s in staffList) {
                val cv = ContentValues().apply {
                    put("email", s.email)
                    put("name", s.name)
                    put("roles_csv", s.roles.joinToString(","))
                    put("can_manage_offers", if (s.canManageOffers) 1 else 0)
                    put("can_release_tables", if (s.canReleaseTables) 1 else 0)
                    put("status", s.status)
                    put("updated_at", s.updatedAt)
                    put("updated_by", s.updatedBy)
                }
                db.insertWithOnConflict("staff_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun insertAuditLog(entry: AuditLogEntry) {
        val cv = ContentValues().apply {
            put("id", entry.id)
            put("action", entry.action)
            put("actor_email", entry.actorEmail)
            put("target", entry.target)
            put("reason", entry.reason)
            put("timestamp", entry.timestamp)
        }
        writableDatabase.insertWithOnConflict("audit_logs", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getAuditLogs(): List<AuditLogEntry> {
        val result = mutableListOf<AuditLogEntry>()
        readableDatabase.rawQuery("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 100", null).use { c ->
            while (c.moveToNext()) {
                result.add(
                    AuditLogEntry(
                        id = c.getString(c.getColumnIndexOrThrow("id")),
                        action = c.getString(c.getColumnIndexOrThrow("action")) ?: "",
                        actorEmail = c.getString(c.getColumnIndexOrThrow("actor_email")) ?: "",
                        target = c.getString(c.getColumnIndexOrThrow("target")) ?: "",
                        reason = c.getString(c.getColumnIndexOrThrow("reason")) ?: "",
                        timestamp = c.getLong(c.getColumnIndexOrThrow("timestamp"))
                    )
                )
            }
        }
        return result
    }

    fun pendingSyncCount(): Int {
        readableDatabase.rawQuery("SELECT COUNT(*) FROM sync_queue", null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    companion object {
        private const val DB_NAME = "dera_shanwari_admin.db"
        private const val DB_VERSION = 1
    }
}
