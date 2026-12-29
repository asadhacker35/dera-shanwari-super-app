package com.derashanwari.waiter.printing;

import android.bluetooth.BluetoothAdapter;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import com.derashanwari.waiter.BuildConfig;
import com.derashanwari.waiter.data.local.PrintJobEntity;
import com.derashanwari.waiter.data.local.WaiterDao;
import com.derashanwari.waiter.utils.EscPosFormatter;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterPrefs;
import com.derashanwari.waiter.utils.WaiterTableResolver;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * 100% Local Offline Thermal Printer Manager for Dera Shanwari Waiter App.
 * Works completely offline (even in Airplane Mode with Bluetooth enabled):
 *  - Primary: RawBT Android app (`ru.a402d.rawbtprinter`) via `rawbt:base64,<ESC/POS>` intent
 *  - Optional: Local RawBT WebSocket (`ws://localhost:40213/`)
 *  - Optional: Private LAN ESC/POS TCP 9100 (guarded against public IP SSRF via FormatUtils.isPrivateLanIpv4)
 *
 * Honest statuses only: PENDING | PRINTING | SUBMITTED_TO_RAWBT | COMPLETED | FAILED | NEEDS_MANUAL_RETRY.
 */
public class RawBtPrinterManager {

    public static final String STATUS_PENDING = "PENDING";
    public static final String STATUS_PRINTING = "PRINTING";
    public static final String STATUS_SUBMITTED_TO_RAWBT = "SUBMITTED_TO_RAWBT";
    public static final String STATUS_COMPLETED = "COMPLETED";
    public static final String STATUS_FAILED = "FAILED";
    public static final String STATUS_NEEDS_MANUAL_RETRY = "NEEDS_MANUAL_RETRY";

    public static final String CHANNEL_RAWBT_INTENT = "rawbt_intent";
    public static final String CHANNEL_RAWBT_WS = "rawbt_ws";
    public static final String CHANNEL_LAN_TCP = "lan_tcp";

    public interface PrintCallback {
        void onResult(boolean dispatched, String status, String message, PrintJobEntity job);
    }

    private final Context appContext;
    private final WaiterDao dao;
    private final WaiterPrefs prefs;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final OkHttpClient wsClient;

    public RawBtPrinterManager(Context context, WaiterDao dao, WaiterPrefs prefs) {
        this.appContext = context.getApplicationContext();
        this.dao = dao;
        this.prefs = prefs;
        this.wsClient = new OkHttpClient.Builder()
                .connectTimeout(3, TimeUnit.SECONDS)
                .readTimeout(4, TimeUnit.SECONDS)
                .build();
    }

    public boolean isRawBtInstalled() {
        try {
            appContext.getPackageManager().getPackageInfo(BuildConfig.RAWBT_PACKAGE, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    public String getBluetoothStatusLabel() {
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) return "Bluetooth hardware unavailable";
            return adapter.isEnabled() ? "Bluetooth ON" : "Bluetooth OFF (turn on for RawBT printer)";
        } catch (SecurityException e) {
            return "Bluetooth permission not granted (RawBT handles pairing)";
        } catch (Exception e) {
            return "Bluetooth status unavailable";
        }
    }

    public void enqueueAndPrint(
            String localOrderId,
            String serverOrderId,
            String orderNumber,
            int orderRevision,
            String documentType,
            EscPosFormatter.WaiterSlipData slipData,
            boolean isReprint,
            PrintCallback callback
    ) {
        executor.execute(() -> {
            // Zahid hukum 29 Dec: Waiter sirf kitchen ticket, bill job banta hi nahi.
            if (!EscPosFormatter.isKitchenDocument(documentType)) {
                postCallback(callback, false, STATUS_FAILED,
                        "Waiter sirf Kitchen Ticket (KOT) print kar sakta hai. Print Bill sirf Counter/Admin ka hai.", null);
                return;
            }
            String paperWidth = prefs.getPaperWidth();
            slipData.isReprint = isReprint;
            EscPosFormatter.FormattedPayload payload = EscPosFormatter.buildPayload(slipData, documentType, paperWidth);
            long now = System.currentTimeMillis();
            String dupKey = WaiterTableResolver.buildPrintDuplicateKey(
                    localOrderId, orderRevision, documentType, isReprint, now
            );

            if (!isReprint) {
                PrintJobEntity existing = dao.getPrintJobByDuplicateKeySync(dupKey);
                if (existing != null && (STATUS_SUBMITTED_TO_RAWBT.equals(existing.status) || STATUS_COMPLETED.equals(existing.status))) {
                    postCallback(callback, true, existing.status,
                            "Ticket already dispatched (" + existing.status + "). Use Reprint to print another copy.", existing);
                    return;
                }
            }

            PrintJobEntity job = new PrintJobEntity();
            job.printJobId = FormatUtils.newUuid();
            job.duplicateKey = dupKey;
            job.localOrderId = localOrderId;
            job.serverOrderId = serverOrderId;
            job.orderNumber = orderNumber;
            job.documentType = documentType;
            job.paperWidth = paperWidth;
            job.plainText = payload.plainText;
            job.escPosBase64 = payload.escPosBase64;
            job.status = STATUS_PENDING;
            job.channel = prefs.getPrinterChannel();
            job.isReprint = isReprint;
            job.retryCount = 0;
            job.lastError = null;
            job.createdAtMs = now;
            job.updatedAtMs = now;

            dao.upsertPrintJob(job);
            dispatchJobInternal(job, payload.escPosBytes, callback);
        });
    }

    public void retryPrintJob(PrintJobEntity job, PrintCallback callback) {
        if (job == null) return;
        executor.execute(() -> {
            // Purani queue mein table_bill job reh gaya ho to woh bhi dobara nahi chalega.
            if (!EscPosFormatter.isKitchenDocument(job.documentType)) {
                markFailed(job, STATUS_FAILED,
                        "Print Bill sirf Counter/Admin ka hai, Waiter queue se bill nahi chalega.", callback);
                return;
            }
            byte[] bytes = android.util.Base64.decode(job.escPosBase64 == null ? "" : job.escPosBase64, android.util.Base64.DEFAULT);
            job.retryCount += 1;
            job.channel = prefs.getPrinterChannel();
            dispatchJobInternal(job, bytes, callback);
        });
    }

    private void dispatchJobInternal(PrintJobEntity job, byte[] rawBytes, PrintCallback callback) {
        long now = System.currentTimeMillis();
        dao.updatePrintJobStatus(job.printJobId, STATUS_PRINTING, job.channel, job.retryCount, null, now);
        job.status = STATUS_PRINTING;

        String channel = job.channel == null ? CHANNEL_RAWBT_INTENT : job.channel;

        if (CHANNEL_LAN_TCP.equals(channel)) {
            String host = prefs.getLanPrinterIp();
            int port = prefs.getLanPrinterPort();
            if (!FormatUtils.isPrivateLanIpv4(host)) {
                markFailed(job, STATUS_NEEDS_MANUAL_RETRY,
                        "LAN printer IP must be a private local IPv4 (e.g. 192.168.x.x). Order is saved safely.", callback);
                return;
            }
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(host, port), 3500);
                OutputStream os = socket.getOutputStream();
                os.write(rawBytes);
                os.flush();
                markSuccess(job, STATUS_COMPLETED, "Printed to LAN thermal printer (" + host + ":" + port + ")", callback);
            } catch (Exception e) {
                markFailed(job, STATUS_FAILED, "LAN printer unreachable: " + e.getMessage() + ". Tap Retry in Print Queue.", callback);
            }
            return;
        }

        if (CHANNEL_RAWBT_WS.equals(channel)) {
            boolean sentWs = sendViaLocalRawBtWebSocket(job.escPosBase64);
            if (sentWs) {
                markSuccess(job, STATUS_SUBMITTED_TO_RAWBT, "Submitted to RawBT local WebSocket service.", callback);
                return;
            }
            // Fall through to RawBT intent automatically if local WebSocket is inactive
        }

        if (!isRawBtInstalled()) {
            markFailed(job, STATUS_NEEDS_MANUAL_RETRY,
                    "RawBT Print Service (ru.a402d.rawbtprinter) is not installed. Order is saved locally — install RawBT and tap Reprint.",
                    callback);
            return;
        }

        try {
            String uriString = "rawbt:base64," + job.escPosBase64;
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriString));
            intent.setPackage(BuildConfig.RAWBT_PACKAGE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            appContext.startActivity(intent);
            markSuccess(job, STATUS_SUBMITTED_TO_RAWBT, "Submitted to RawBT for offline Bluetooth/USB printing.", callback);
        } catch (Exception e) {
            markFailed(job, STATUS_FAILED, "Could not launch RawBT: " + e.getMessage() + ". Order saved — tap Retry.", callback);
        }
    }

    private boolean sendViaLocalRawBtWebSocket(String base64Payload) {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean sent = new AtomicBoolean(false);
        AtomicReference<WebSocket> wsRef = new AtomicReference<>();
        try {
            Request req = new Request.Builder().url("ws://127.0.0.1:40213/").build();
            wsClient.newWebSocket(req, new WebSocketListener() {
                @Override
                public void onOpen(WebSocket webSocket, Response response) {
                    wsRef.set(webSocket);
                    boolean ok = webSocket.send(base64Payload);
                    sent.set(ok);
                    webSocket.close(1000, "done");
                    latch.countDown();
                }

                @Override
                public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                    sent.set(false);
                    latch.countDown();
                }
            });
            latch.await(2500, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            return false;
        }
        return sent.get();
    }

    private void markSuccess(PrintJobEntity job, String status, String msg, PrintCallback cb) {
        long ts = System.currentTimeMillis();
        job.status = status;
        job.lastError = null;
        job.updatedAtMs = ts;
        dao.updatePrintJobStatus(job.printJobId, status, job.channel, job.retryCount, null, ts);
        postCallback(cb, true, status, msg, job);
    }

    private void markFailed(PrintJobEntity job, String status, String err, PrintCallback cb) {
        long ts = System.currentTimeMillis();
        job.status = status;
        job.lastError = err;
        job.updatedAtMs = ts;
        dao.updatePrintJobStatus(job.printJobId, status, job.channel, job.retryCount, err, ts);
        postCallback(cb, false, status, err, job);
    }

    private void postCallback(PrintCallback cb, boolean ok, String status, String msg, PrintJobEntity job) {
        if (cb != null) {
            mainHandler.post(() -> cb.onResult(ok, status, msg, job));
        }
    }
}
