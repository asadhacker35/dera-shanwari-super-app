package com.derashanwari.customer.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.derashanwari.customer.data.model.CartLine
import com.derashanwari.customer.data.model.CustomerOrder
import com.derashanwari.customer.data.model.DailyOffer
import com.derashanwari.customer.data.model.MenuCategory
import com.derashanwari.customer.data.model.MenuItem
import com.derashanwari.customer.data.model.MenuVariant
import com.derashanwari.customer.data.model.OrderStage
import com.derashanwari.customer.data.model.PaymentMethod
import com.derashanwari.customer.data.model.SavedAddress
import com.derashanwari.customer.data.model.ServiceType
import org.json.JSONArray
import org.json.JSONObject

class CustomerLocalDb(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE categories (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE menu_items (
                id TEXT PRIMARY KEY,
                category_id TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                base_price_pkr INTEGER NOT NULL,
                is_available INTEGER NOT NULL DEFAULT 1,
                is_popular INTEGER NOT NULL DEFAULT 0,
                image_url TEXT NOT NULL,
                variants_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE daily_offers (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                original_price_pkr INTEGER NOT NULL,
                discounted_price_pkr INTEGER NOT NULL,
                menu_item_id TEXT NOT NULL,
                badge_text TEXT NOT NULL,
                is_published INTEGER NOT NULL DEFAULT 1
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE cart_lines (
                line_key TEXT PRIMARY KEY,
                item_id TEXT NOT NULL,
                name TEXT NOT NULL,
                variant_label TEXT NOT NULL,
                unit_price_pkr INTEGER NOT NULL,
                quantity INTEGER NOT NULL,
                is_offer INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE saved_addresses (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                full_address TEXT NOT NULL,
                landmark TEXT NOT NULL,
                phone TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE orders (
                local_id TEXT PRIMARY KEY,
                idempotency_key TEXT NOT NULL UNIQUE,
                order_number TEXT NOT NULL,
                service_type TEXT NOT NULL,
                payment_method TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                customer_phone TEXT NOT NULL,
                address TEXT NOT NULL,
                notes TEXT NOT NULL,
                items_json TEXT NOT NULL,
                subtotal_pkr INTEGER NOT NULL,
                delivery_fee_pkr INTEGER NOT NULL,
                total_pkr INTEGER NOT NULL,
                stage TEXT NOT NULL,
                sync_status TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS categories")
        db.execSQL("DROP TABLE IF EXISTS menu_items")
        db.execSQL("DROP TABLE IF EXISTS daily_offers")
        db.execSQL("DROP TABLE IF EXISTS cart_lines")
        db.execSQL("DROP TABLE IF EXISTS saved_addresses")
        db.execSQL("DROP TABLE IF EXISTS orders")
        onCreate(db)
    }

    // --- Categories ---
    fun replaceCategories(items: List<MenuCategory>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("categories", null, null)
            items.forEach { cat ->
                val cv = ContentValues().apply {
                    put("id", cat.id)
                    put("name", cat.name)
                    put("sort_order", cat.sortOrder)
                }
                db.insertWithOnConflict("categories", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCategories(): List<MenuCategory> {
        val list = mutableListOf<MenuCategory>()
        readableDatabase.rawQuery(
            "SELECT id, name, sort_order FROM categories ORDER BY sort_order ASC, name ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(MenuCategory(c.getString(0), c.getString(1), c.getInt(2)))
            }
        }
        return list
    }

    // --- Menu Items ---
    fun replaceMenuItems(items: List<MenuItem>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("menu_items", null, null)
            items.forEach { item ->
                val vArr = JSONArray()
                item.variants.forEach { v ->
                    vArr.put(
                        JSONObject()
                            .put("id", v.id)
                            .put("label", v.label)
                            .put("pricePkr", v.pricePkr)
                    )
                }
                val cv = ContentValues().apply {
                    put("id", item.id)
                    put("category_id", item.categoryId)
                    put("name", item.name)
                    put("description", item.description)
                    put("base_price_pkr", item.basePricePkr)
                    put("is_available", if (item.isAvailable) 1 else 0)
                    put("is_popular", if (item.isPopular) 1 else 0)
                    put("image_url", item.imageUrl)
                    put("variants_json", vArr.toString())
                }
                db.insertWithOnConflict("menu_items", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getMenuItems(): List<MenuItem> {
        val list = mutableListOf<MenuItem>()
        readableDatabase.rawQuery(
            "SELECT id, category_id, name, description, base_price_pkr, is_available, is_popular, image_url, variants_json FROM menu_items ORDER BY is_popular DESC, name ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                val variants = parseVariants(c.getString(8))
                list.add(
                    MenuItem(
                        id = c.getString(0),
                        categoryId = c.getString(1),
                        name = c.getString(2),
                        description = c.getString(3),
                        basePricePkr = c.getInt(4),
                        isAvailable = c.getInt(5) == 1,
                        isPopular = c.getInt(6) == 1,
                        imageUrl = c.getString(7),
                        variants = variants
                    )
                )
            }
        }
        return list
    }

    // --- Daily Offers ---
    fun replaceDailyOffers(offers: List<DailyOffer>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("daily_offers", null, null)
            offers.forEach { offer ->
                val cv = ContentValues().apply {
                    put("id", offer.id)
                    put("title", offer.title)
                    put("description", offer.description)
                    put("original_price_pkr", offer.originalPricePkr)
                    put("discounted_price_pkr", offer.discountedPricePkr)
                    put("menu_item_id", offer.menuItemId)
                    put("badge_text", offer.badgeText)
                    put("is_published", if (offer.isPublished) 1 else 0)
                }
                db.insertWithOnConflict("daily_offers", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getDailyOffers(): List<DailyOffer> {
        val list = mutableListOf<DailyOffer>()
        readableDatabase.rawQuery(
            "SELECT id, title, description, original_price_pkr, discounted_price_pkr, menu_item_id, badge_text, is_published FROM daily_offers WHERE is_published = 1",
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(
                    DailyOffer(
                        id = c.getString(0),
                        title = c.getString(1),
                        description = c.getString(2),
                        originalPricePkr = c.getInt(3),
                        discountedPricePkr = c.getInt(4),
                        menuItemId = c.getString(5),
                        badgeText = c.getString(6),
                        isPublished = c.getInt(7) == 1
                    )
                )
            }
        }
        return list
    }

    // --- Cart ---
    fun saveCart(lines: List<CartLine>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("cart_lines", null, null)
            lines.forEach { line ->
                val cv = ContentValues().apply {
                    put("line_key", line.lineKey)
                    put("item_id", line.itemId)
                    put("name", line.name)
                    put("variant_label", line.variantLabel)
                    put("unit_price_pkr", line.unitPricePkr)
                    put("quantity", line.quantity)
                    put("is_offer", if (line.isOffer) 1 else 0)
                }
                db.insertWithOnConflict("cart_lines", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCart(): List<CartLine> {
        val list = mutableListOf<CartLine>()
        readableDatabase.rawQuery(
            "SELECT line_key, item_id, name, variant_label, unit_price_pkr, quantity, is_offer FROM cart_lines",
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(
                    CartLine(
                        lineKey = c.getString(0),
                        itemId = c.getString(1),
                        name = c.getString(2),
                        variantLabel = c.getString(3),
                        unitPricePkr = c.getInt(4),
                        quantity = c.getInt(5),
                        isOffer = c.getInt(6) == 1
                    )
                )
            }
        }
        return list
    }

    // --- Saved Addresses ---
    fun upsertAddress(address: SavedAddress) {
        val cv = ContentValues().apply {
            put("id", address.id)
            put("label", address.label)
            put("full_address", address.fullAddress)
            put("landmark", address.landmark)
            put("phone", address.phone)
        }
        writableDatabase.insertWithOnConflict(
            "saved_addresses", null, cv, SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun deleteAddress(id: String) {
        writableDatabase.delete("saved_addresses", "id = ?", arrayOf(id))
    }

    fun getAddresses(): List<SavedAddress> {
        val list = mutableListOf<SavedAddress>()
        readableDatabase.rawQuery(
            "SELECT id, label, full_address, landmark, phone FROM saved_addresses ORDER BY label ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(
                    SavedAddress(
                        id = c.getString(0),
                        label = c.getString(1),
                        fullAddress = c.getString(2),
                        landmark = c.getString(3),
                        phone = c.getString(4)
                    )
                )
            }
        }
        return list
    }

    // --- Orders & Offline Queue ---
    fun upsertOrder(order: CustomerOrder) {
        val cv = ContentValues().apply {
            put("local_id", order.localId)
            put("idempotency_key", order.idempotencyKey)
            put("order_number", order.orderNumber)
            put("service_type", order.serviceType.key)
            put("payment_method", order.paymentMethod.key)
            put("customer_name", order.customerName)
            put("customer_phone", order.customerPhone)
            put("address", order.address)
            put("notes", order.notes)
            put("items_json", encodeCartLines(order.items))
            put("subtotal_pkr", order.subtotalPkr)
            put("delivery_fee_pkr", order.deliveryFeePkr)
            put("total_pkr", order.totalPkr)
            put("stage", order.stage.key)
            put("sync_status", order.syncStatus)
            put("created_at_ms", order.createdAtMs)
        }
        writableDatabase.insertWithOnConflict("orders", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getOrders(): List<CustomerOrder> = queryOrders(null, null)

    fun getPendingOrders(): List<CustomerOrder> =
        queryOrders("sync_status != ?", arrayOf("SYNCED"))

    private fun queryOrders(selection: String?, args: Array<String>?): List<CustomerOrder> {
        val list = mutableListOf<CustomerOrder>()
        readableDatabase.query(
            "orders",
            null,
            selection,
            args,
            null,
            null,
            "created_at_ms DESC"
        ).use { c ->
            while (c.moveToNext()) {
                val service = ServiceType.entries.find { it.key == c.getString(3) }
                    ?: ServiceType.DELIVERY
                val payment = PaymentMethod.entries.find { it.key == c.getString(4) }
                    ?: PaymentMethod.COD
                list.add(
                    CustomerOrder(
                        localId = c.getString(0),
                        idempotencyKey = c.getString(1),
                        orderNumber = c.getString(2),
                        serviceType = service,
                        paymentMethod = payment,
                        customerName = c.getString(5),
                        customerPhone = c.getString(6),
                        address = c.getString(7),
                        notes = c.getString(8),
                        items = decodeCartLines(c.getString(9)),
                        subtotalPkr = c.getInt(10),
                        deliveryFeePkr = c.getInt(11),
                        totalPkr = c.getInt(12),
                        stage = OrderStage.fromKey(c.getString(13)),
                        syncStatus = c.getString(14),
                        createdAtMs = c.getLong(15)
                    )
                )
            }
        }
        return list
    }

    private fun parseVariants(raw: String): List<MenuVariant> {
        if (raw.isBlank()) return emptyList()
        val out = mutableListOf<MenuVariant>()
        runCatching {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                out.add(
                    MenuVariant(
                        id = o.optString("id"),
                        label = o.optString("label"),
                        pricePkr = o.optInt("pricePkr")
                    )
                )
            }
        }
        return out
    }

    private fun encodeCartLines(lines: List<CartLine>): String {
        val arr = JSONArray()
        lines.forEach { l ->
            arr.put(
                JSONObject()
                    .put("lineKey", l.lineKey)
                    .put("itemId", l.itemId)
                    .put("name", l.name)
                    .put("variantLabel", l.variantLabel)
                    .put("unitPricePkr", l.unitPricePkr)
                    .put("quantity", l.quantity)
                    .put("isOffer", l.isOffer)
            )
        }
        return arr.toString()
    }

    private fun decodeCartLines(raw: String): List<CartLine> {
        if (raw.isBlank()) return emptyList()
        val out = mutableListOf<CartLine>()
        runCatching {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                out.add(
                    CartLine(
                        lineKey = o.optString("lineKey"),
                        itemId = o.optString("itemId"),
                        name = o.optString("name"),
                        variantLabel = o.optString("variantLabel"),
                        unitPricePkr = o.optInt("unitPricePkr"),
                        quantity = o.optInt("quantity", 1),
                        isOffer = o.optBoolean("isOffer", false)
                    )
                )
            }
        }
        return out
    }

    companion object {
        private const val DB_NAME = "dera_shanwari_customer.db"
        private const val DB_VERSION = 1
    }
}
