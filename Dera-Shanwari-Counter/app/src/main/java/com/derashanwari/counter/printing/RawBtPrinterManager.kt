package com.derashanwari.counter.printing

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import com.derashanwari.counter.BuildConfig
import com.derashanwari.counter.data.local.CounterLocalDb
import com.derashanwari.counter.data.model.CounterOrder
import com.derashanwari.counter.data.model.PrintJobRecord
import com.derashanwari.counter.data.model.PrinterPreferences
import com.derashanwari.counter.data.model.PublicSettings
import com.derashanwari.counter.network.ApiClient
import java.util.UUID

data class PrintOutcome(
    val status: String, // sent_to_rawbt, sent_tcp, skipped_duplicate, failed
    val message: String,
    val job: PrintJobRecord
)

/**
 * Manages thermal printing via RawBT (ru.a402d.rawbtprinter using rawbt:base64,)
 * and optional backend LAN TCP relay (/api/print/tcp).
 *
 * Uses honest status reporting ("sent_to_rawbt" instead of claiming physical paper printed)
 * and a SQLite content-hash duplicate-print guard.
 */
class RawBtPrinterManager(
    private val context: Context,
    private val localDb: CounterLocalDb,
    private val apiClient: ApiClient
) {
    companion object {
        const val RAWBT_PACKAGE = "ru.a402d.rawbtprinter"
        const val RAWBT_SCHEME_PREFIX = "rawbt:base64,"
    }

    fun isRawBtInstalled(): Boolean {
        return try {
            context.packageManager.getPackageInfo(RAWBT_PACKAGE, PackageManager.MATCH_ACTIVITIES)
            true
        } catch (_: PackageManager.NameNotFoundException) {
            try {
                context.packageManager.getPackageInfo(RAWBT_PACKAGE, 0)
                true
            } catch (_: PackageManager.NameNotFoundException) {
                false
            }
        }
    }

    suspend fun printKot(
        order: CounterOrder,
        prefs: PrinterPreferences,
        allowDuplicate: Boolean = false,
        idToken: String? = null
    ): PrintOutcome {
        val bytes = EscPosFormatter.buildKotBytes(order, prefs.paperWidthMm)
        return dispatch(order, "KOT", bytes, prefs, allowDuplicate, idToken)
    }

    suspend fun printReceipt(
        order: CounterOrder,
        settings: PublicSettings,
        prefs: PrinterPreferences,
        allowDuplicate: Boolean = false,
        idToken: String? = null
    ): PrintOutcome {
        val bytes = EscPosFormatter.buildReceiptBytes(order, settings, prefs.paperWidthMm)
        return dispatch(order, "RECEIPT", bytes, prefs, allowDuplicate, idToken)
    }

    fun reprintJob(job: PrintJobRecord): PrintOutcome {
        return sendBase64ToRawBt(
            job = job.copy(
                id = UUID.randomUUID().toString(),
                createdAtIso = CounterLocalDb.nowIso()
            )
        )
    }

    private suspend fun dispatch(
        order: CounterOrder,
        jobType: String,
        bytes: ByteArray,
        prefs: PrinterPreferences,
        allowDuplicate: Boolean,
        idToken: String?
    ): PrintOutcome {
        val contentHash = EscPosFormatter.sha256(bytes)
        val base64 = EscPosFormatter.toBase64(bytes)

        if (!allowDuplicate && localDb.hasPrintedContentHash(order.id, jobType, contentHash)) {
            val skipped = PrintJobRecord(
                id = UUID.randomUUID().toString(),
                orderId = order.id,
                orderNumber = order.orderNumber,
                jobType = jobType,
                paperWidthMm = prefs.paperWidthMm,
                transport = prefs.transport,
                contentHash = contentHash,
                rawPayloadBase64 = base64,
                status = "skipped_duplicate",
                statusDetail = "Duplicate-print guard prevented identical $jobType.",
                createdAtIso = CounterLocalDb.nowIso()
            )
            localDb.recordPrintJob(skipped)
            return PrintOutcome("skipped_duplicate", skipped.statusDetail, skipped)
        }

        val job = PrintJobRecord(
            id = UUID.randomUUID().toString(),
            orderId = order.id,
            orderNumber = order.orderNumber,
            jobType = jobType,
            paperWidthMm = prefs.paperWidthMm,
            transport = prefs.transport,
            contentHash = contentHash,
            rawPayloadBase64 = base64,
            status = "pending",
            createdAtIso = CounterLocalDb.nowIso()
        )

        return if (prefs.transport == "tcp" && prefs.tcpHost.isNotBlank()) {
            val res = apiClient.printViaTcpRelay(
                host = prefs.tcpHost.trim(),
                port = prefs.tcpPort,
                payloadBase64 = base64,
                orderNumber = order.orderNumber,
                jobType = jobType,
                idToken = idToken
            )
            val updated = if (res.ok) {
                job.copy(
                    status = "sent_tcp",
                    statusDetail = "Sent to TCP relay ${prefs.tcpHost}:${prefs.tcpPort}"
                )
            } else {
                job.copy(
                    status = "failed",
                    statusDetail = res.error.ifBlank { "TCP relay failed" }
                )
            }
            localDb.recordPrintJob(updated)
            PrintOutcome(updated.status, updated.statusDetail, updated)
        } else {
            sendBase64ToRawBt(job)
        }
    }

    private fun sendBase64ToRawBt(job: PrintJobRecord): PrintOutcome {
        return try {
            val uri = Uri.parse("$RAWBT_SCHEME_PREFIX${job.rawPayloadBase64}")
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                setPackage(RAWBT_PACKAGE.ifBlank { BuildConfig.RAWBT_PACKAGE })
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            val sent = job.copy(
                status = "sent_to_rawbt",
                statusDetail = "Dispatched to RawBT (${job.paperWidthMm}mm). Verify paper output on printer."
            )
            localDb.recordPrintJob(sent)
            PrintOutcome("sent_to_rawbt", sent.statusDetail, sent)
        } catch (ex: Exception) {
            val failed = job.copy(
                status = "failed",
                statusDetail = "RawBT unavailable ($RAWBT_PACKAGE): ${ex.message ?: "Not installed"}"
            )
            localDb.recordPrintJob(failed)
            PrintOutcome("failed", failed.statusDetail, failed)
        }
    }
}
