package com.derashanwari.counter.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.derashanwari.counter.data.model.OutboxRecord
import com.derashanwari.counter.data.model.PrintJobRecord
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Pure Kotlin SQLiteOpenHelper for offline-first outbox queuing,
 * duplicate-print guarding, and print queue history (no KSP/KAPT required).
 */
class CounterLocalDb(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_OUTBOX (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entity_type TEXT NOT NULL,
                entity_id TEXT NOT NULL,
                action TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0,
                last_error TEXT NOT NULL DEFAULT '',
                created_at_iso TEXT NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_PRINT_JOBS (
                id TEXT PRIMARY KEY,
                order_id TEXT NOT NULL,
                order_number TEXT NOT NULL,
                job_type TEXT NOT NULL,
                paper_width_mm INTEGER NOT NULL,
                transport TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                raw_payload_base64 TEXT NOT NULL,
                status TEXT NOT NULL,
                status_detail TEXT NOT NULL DEFAULT '',
                created_at_iso TEXT NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_print_hash
            ON $TABLE_PRINT_JOBS(order_id, job_type, content_hash)
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        onCreate(db)
    }

    fun enqueueOutbox(
        entityType: String,
        entityId: String,
        action: String,
        payloadJson: String
    ): Long {
        val values = ContentValues().apply {
            put("entity_type", entityType)
            put("entity_id", entityId)
            put("action", action)
            put("payload_json", payloadJson)
            put("status", "pending")
            put("attempts", 0)
            put("last_error", "")
            put("created_at_iso", nowIso())
        }
        return writableDatabase.insert(TABLE_OUTBOX, null, values)
    }

    fun getPendingOutbox(): List<OutboxRecord> = queryOutbox("status = 'pending'")

    fun getAllOutbox(limit: Int = 100): List<OutboxRecord> {
        val rows = mutableListOf<OutboxRecord>()
        readableDatabase.rawQuery(
            "SELECT id, entity_type, entity_id, action, payload_json, status, attempts, last_error, created_at_iso FROM $TABLE_OUTBOX ORDER BY id DESC LIMIT ?",
            arrayOf(limit.toString())
        ).use { c ->
            while (c.moveToNext()) {
                rows.add(
                    OutboxRecord(
                        id = c.getLong(0),
                        entityType = c.getString(1),
                        entityId = c.getString(2),
                        action = c.getString(3),
                        payloadJson = c.getString(4),
                        status = c.getString(5),
                        attempts = c.getInt(6),
                        lastError = c.getString(7),
                        createdAtIso = c.getString(8)
                    )
                )
            }
        }
        return rows
    }

    private fun queryOutbox(whereClause: String): List<OutboxRecord> {
        val rows = mutableListOf<OutboxRecord>()
        readableDatabase.rawQuery(
            "SELECT id, entity_type, entity_id, action, payload_json, status, attempts, last_error, created_at_iso FROM $TABLE_OUTBOX WHERE $whereClause ORDER BY id ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                rows.add(
                    OutboxRecord(
                        id = c.getLong(0),
                        entityType = c.getString(1),
                        entityId = c.getString(2),
                        action = c.getString(3),
                        payloadJson = c.getString(4),
                        status = c.getString(5),
                        attempts = c.getInt(6),
                        lastError = c.getString(7),
                        createdAtIso = c.getString(8)
                    )
                )
            }
        }
        return rows
    }

    fun markOutboxSynced(id: Long) {
        val values = ContentValues().apply {
            put("status", "synced")
            put("last_error", "")
        }
        writableDatabase.update(TABLE_OUTBOX, values, "id = ?", arrayOf(id.toString()))
    }

    fun markOutboxFailed(id: Long, error: String, currentAttempts: Int) {
        val nextAttempts = currentAttempts + 1
        val values = ContentValues().apply {
            put("status", if (nextAttempts >= 5) "failed" else "pending")
            put("attempts", nextAttempts)
            put("last_error", error.take(300))
        }
        writableDatabase.update(TABLE_OUTBOX, values, "id = ?", arrayOf(id.toString()))
    }

    fun retryFailedOutbox() {
        val values = ContentValues().apply {
            put("status", "pending")
            put("attempts", 0)
            put("last_error", "")
        }
        writableDatabase.update(TABLE_OUTBOX, values, "status = 'failed'", null)
    }

    fun hasPrintedContentHash(orderId: String, jobType: String, contentHash: String): Boolean {
        readableDatabase.rawQuery(
            "SELECT COUNT(1) FROM $TABLE_PRINT_JOBS WHERE order_id = ? AND job_type = ? AND content_hash = ? AND status IN ('sent_to_rawbt', 'sent_tcp')",
            arrayOf(orderId, jobType, contentHash)
        ).use { c ->
            return c.moveToFirst() && c.getInt(0) > 0
        }
    }

    fun recordPrintJob(job: PrintJobRecord) {
        val values = ContentValues().apply {
            put("id", job.id)
            put("order_id", job.orderId)
            put("order_number", job.orderNumber)
            put("job_type", job.jobType)
            put("paper_width_mm", job.paperWidthMm)
            put("transport", job.transport)
            put("content_hash", job.contentHash)
            put("raw_payload_base64", job.rawPayloadBase64)
            put("status", job.status)
            put("status_detail", job.statusDetail)
            put("created_at_iso", job.createdAtIso.ifBlank { nowIso() })
        }
        writableDatabase.insertWithOnConflict(
            TABLE_PRINT_JOBS,
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun getPrintJobs(limit: Int = 80): List<PrintJobRecord> {
        val rows = mutableListOf<PrintJobRecord>()
        readableDatabase.rawQuery(
            "SELECT id, order_id, order_number, job_type, paper_width_mm, transport, content_hash, raw_payload_base64, status, status_detail, created_at_iso FROM $TABLE_PRINT_JOBS ORDER BY created_at_iso DESC LIMIT ?",
            arrayOf(limit.toString())
        ).use { c ->
            while (c.moveToNext()) {
                rows.add(
                    PrintJobRecord(
                        id = c.getString(0),
                        orderId = c.getString(1),
                        orderNumber = c.getString(2),
                        jobType = c.getString(3),
                        paperWidthMm = c.getInt(4),
                        transport = c.getString(5),
                        contentHash = c.getString(6),
                        rawPayloadBase64 = c.getString(7),
                        status = c.getString(8),
                        statusDetail = c.getString(9),
                        createdAtIso = c.getString(10)
                    )
                )
            }
        }
        return rows
    }

    companion object {
        private const val DB_NAME = "dera_counter_local.db"
        private const val DB_VERSION = 1
        private const val TABLE_OUTBOX = "outbox_queue"
        private const val TABLE_PRINT_JOBS = "print_jobs"

        fun nowIso(): String {
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            fmt.timeZone = TimeZone.getTimeZone("UTC")
            return fmt.format(Date())
        }
    }
}
