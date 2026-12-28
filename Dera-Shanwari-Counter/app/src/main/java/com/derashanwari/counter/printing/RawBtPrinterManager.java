package com.derashanwari.counter.printing;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import com.derashanwari.counter.BuildConfig;
import com.derashanwari.counter.data.local.CounterDao;
import com.derashanwari.counter.data.local.CounterDatabase;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.OperationalSettingEntity;
import com.derashanwari.counter.data.local.PrintJobEntity;
import com.derashanwari.counter.utils.CounterPrefs;
import com.derashanwari.counter.utils.CounterStateMachine;
import com.derashanwari.counter.utils.EscPosFormatter;
import com.derashanwari.counter.utils.FormatUtils;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Genuine Local Offline-First RawBT & Thermal Printer Manager.
 *
 * Key Guarantees:
 * 1. Works 100% OFFLINE with zero internet dependency.
 * 2. Detects RawBT installation (ru.a402d.rawbtprinter) via PackageManager.
 * 3. Supports:
 *    - RawBT Bluetooth/USB Intent handoff (rawbt:base64,<ESC/POS>)
 *    - RawBT Local Wi-Fi WebSocket bridge (ws://localhost:40213/)
 *    - Direct LAN Thermal Printer TCP port 9100 (private RFC1918 IPv4 only)
 * 4. Honest status tracking:
 *    - Intent handoff marks status SUBMITTED_TO_RAWBT (NEVER falsely claims physical print completion).
 *    - Direct LAN TCP write confirms socket flush and marks COMPLETED.
 *    - Missing RawBT or error marks NEEDS_MANUAL_RETRY or FAILED while preserving the job in Room.
 * 5. Duplicate Print Prevention:
 *    - Unique duplicateKey prevents accidental double prints on sync retries or double taps.
 *    - Explicit Reprint creates a distinct job marked isReprint = true.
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
        void onPrintStatus(PrintJobEntity job, String userMessage);
    }

    private final Context appContext;
    private final CounterDao dao;
    private final CounterPrefs prefs;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final OkHttpClient wsClient = new OkHttpClient();

    public RawBtPrinterManager(Context context, CounterPrefs prefs) {
        this.appContext = context.getApplicationContext();
        this.dao = CounterDatabase.getInstance(appContext).counterDao();
        this.prefs = prefs;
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
            BluetoothManager bm = (BluetoothManager) appContext.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = bm != null ? bm.getAdapter() : BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) return "Not Supported";
            return adapter.isEnabled() ? "Bluetooth ON" : "Bluetooth OFF";
        } catch (SecurityException e) {
            return "Permission Needed";
        } catch (Exception e) {
            return "Unavailable";
        }
    }

    public void enqueueAndPrintOrder(
            Context uiContext,
            CounterOrderEntity order,
            String documentType,
            boolean isReprint,
            PrintCallback callback
    ) {
        executor.execute(() -> {
            if (order == null) {
                notifyCallback(callback, null, "Order not found for printing.");
                return;
            }
            int rev = Math.max(1, order.orderRevision);
            long now = System.currentTimeMillis();
            String dupKey = CounterStateMachine.buildPrintDuplicateKey(order.id, rev, documentType, isReprint, now);

            PrintJobEntity existing = dao.getPrintJobByDuplicateKeySync(dupKey);
            if (existing != null && !isReprint) {
                if (STATUS_SUBMITTED_TO_RAWBT.equals(existing.status) || STATUS_COMPLETED.equals(existing.status)) {
                    notifyCallback(callback, existing, "Already sent to printer for Rev " + rev + ". Use Reprint for another copy.");
                    return;
                }
                dispatchJob(uiContext, existing, callback);
                return;
            }

            EscPosFormatter.OrderSlipData slip = buildSlipData(order, isReprint);
            String paperWidth = prefs.getPaperWidth();
            EscPosFormatter.FormattedPrintPayload payload = EscPosFormatter.buildPayload(slip, documentType, paperWidth);

            PrintJobEntity job = new PrintJobEntity();
            job.printJobId = FormatUtils.newUuid();
            job.duplicateKey = dupKey;
            job.localOrderId = order.id;
            job.serverOrderId = order.serverOrderId;
            job.orderNumber = order.orderNumber;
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

            long inserted = dao.insertPrintJobIgnoreDuplicate(job);
            if (inserted == -1L) {
                PrintJobEntity dup = dao.getPrintJobByDuplicateKeySync(dupKey);
                if (dup != null) {
                    notifyCallback(callback, dup, "Duplicate print blocked automatically.");
                    return;
                }
            }

            // Update order print counters locally
            boolean isKitchen = EscPosFormatter.DOC_KITCHEN_TICKET.equals(documentType)
                    || EscPosFormatter.DOC_KITCHEN_ADDON.equals(documentType);
            if (isKitchen) {
                order.kitchenPrintCount++;
                order.lastPrintedKitchenRev = rev;
            } else {
                order.customerPrintCount++;
                order.lastPrintedCustomerRev = rev;
            }
            order.updatedAtMs = now;
            dao.upsertOrder(order);

            dispatchJob(uiContext, job, callback);
        });
    }

    public void retryPrintJob(Context uiContext, PrintJobEntity job, PrintCallback callback) {
        executor.execute(() -> {
            if (job == null) return;
            job.retryCount = job.retryCount + 1;
            job.updatedAtMs = System.currentTimeMillis();
            dao.upsertPrintJob(job);
            dispatchJob(uiContext, job, callback);
        });
    }

    private void dispatchJob(Context uiContext, PrintJobEntity job, PrintCallback callback) {
        String channel = prefs.getPrinterChannel();
        long now = System.currentTimeMillis();
        job.status = STATUS_PRINTING;
        job.channel = channel;
        job.updatedAtMs = now;
        dao.updatePrintJobStatus(job.printJobId, STATUS_PRINTING, channel, job.retryCount, null, now);

        if (CHANNEL_LAN_TCP.equals(channel)) {
            dispatchViaLanTcp(job, callback);
            return;
        }
        if (CHANNEL_RAWBT_WS.equals(channel)) {
            dispatchViaRawBtWebSocket(uiContext, job, callback);
            return;
        }
        dispatchViaRawBtIntent(uiContext, job, callback);
    }

    private void dispatchViaRawBtIntent(Context uiContext, PrintJobEntity job, PrintCallback callback) {
        long now = System.currentTimeMillis();
        if (!isRawBtInstalled()) {
            String err = "RawBT app (ru.a402d.rawbtprinter) is not installed. Job saved in Print Queue for manual retry.";
            job.status = STATUS_NEEDS_MANUAL_RETRY;
            job.lastError = err;
            job.updatedAtMs = now;
            dao.updatePrintJobStatus(job.printJobId, STATUS_NEEDS_MANUAL_RETRY, CHANNEL_RAWBT_INTENT, job.retryCount, err, now);
            notifyCallback(callback, job, err);
            return;
        }

        mainHandler.post(() -> {
            try {
                Uri uri = Uri.parse("rawbt:base64," + job.escPosBase64);
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                intent.setPackage(BuildConfig.RAWBT_PACKAGE);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                Context launchCtx = uiContext != null ? uiContext : appContext;
                launchCtx.startActivity(intent);

                // Honest status: handed off to RawBT app (Android ACTION_VIEW does not return physical paper confirmation)
                executor.execute(() -> {
                    long ts = System.currentTimeMillis();
                    job.status = STATUS_SUBMITTED_TO_RAWBT;
                    job.lastError = null;
                    job.updatedAtMs = ts;
                    dao.updatePrintJobStatus(job.printJobId, STATUS_SUBMITTED_TO_RAWBT, CHANNEL_RAWBT_INTENT, job.retryCount, null, ts);
                    notifyCallback(callback, job, "Submitted to RawBT for printing (check thermal printer output).");
                });
            } catch (Exception e) {
                executor.execute(() -> {
                    long ts = System.currentTimeMillis();
                    String err = "Could not launch RawBT: " + e.getMessage();
                    job.status = STATUS_FAILED;
                    job.lastError = err;
                    job.updatedAtMs = ts;
                    dao.updatePrintJobStatus(job.printJobId, STATUS_FAILED, CHANNEL_RAWBT_INTENT, job.retryCount, err, ts);
                    notifyCallback(callback, job, err);
                });
            }
        });
    }

    private void dispatchViaRawBtWebSocket(Context uiContext, PrintJobEntity job, PrintCallback callback) {
        try {
            Request req = new Request.Builder().url("ws://localhost:40213/").build();
            wsClient.newWebSocket(req, new WebSocketListener() {
                @Override
                public void onOpen(WebSocket webSocket, Response response) {
                    boolean sent = webSocket.send("base64," + job.escPosBase64);
                    webSocket.close(1000, "done");
                    executor.execute(() -> {
                        long ts = System.currentTimeMillis();
                        if (sent) {
                            job.status = STATUS_SUBMITTED_TO_RAWBT;
                            job.lastError = null;
                            dao.updatePrintJobStatus(job.printJobId, STATUS_SUBMITTED_TO_RAWBT, CHANNEL_RAWBT_WS, job.retryCount, null, ts);
                            notifyCallback(callback, job, "Submitted to RawBT local WebSocket service.");
                        } else {
                            job.status = STATUS_FAILED;
                            job.lastError = "RawBT WebSocket rejected print buffer.";
                            dao.updatePrintJobStatus(job.printJobId, STATUS_FAILED, CHANNEL_RAWBT_WS, job.retryCount, job.lastError, ts);
                            notifyCallback(callback, job, job.lastError);
                        }
                    });
                }

                @Override
                public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                    // Fallback gracefully to RawBT Intent if installed
                    if (isRawBtInstalled()) {
                        dispatchViaRawBtIntent(uiContext, job, callback);
                    } else {
                        executor.execute(() -> {
                            long ts = System.currentTimeMillis();
                            String err = "RawBT local Wi-Fi service (localhost:40213) not reachable: " + t.getMessage();
                            job.status = STATUS_NEEDS_MANUAL_RETRY;
                            job.lastError = err;
                            dao.updatePrintJobStatus(job.printJobId, STATUS_NEEDS_MANUAL_RETRY, CHANNEL_RAWBT_WS, job.retryCount, err, ts);
                            notifyCallback(callback, job, err);
                        });
                    }
                }
            });
        } catch (Exception e) {
            long ts = System.currentTimeMillis();
            String err = "RawBT WebSocket error: " + e.getMessage();
            job.status = STATUS_FAILED;
            job.lastError = err;
            dao.updatePrintJobStatus(job.printJobId, STATUS_FAILED, CHANNEL_RAWBT_WS, job.retryCount, err, ts);
            notifyCallback(callback, job, err);
        }
    }

    private void dispatchViaLanTcp(PrintJobEntity job, PrintCallback callback) {
        String ip = prefs.getLanPrinterIp();
        int port = prefs.getLanPrinterPort();
        long ts = System.currentTimeMillis();

        if (!FormatUtils.isPrivateLanIpv4(ip)) {
            String err = "Invalid LAN printer IP (" + ip + "). Only private LAN IPv4 addresses (192.168.x.x / 10.x.x.x) are permitted.";
            job.status = STATUS_NEEDS_MANUAL_RETRY;
            job.lastError = err;
            dao.updatePrintJobStatus(job.printJobId, STATUS_NEEDS_MANUAL_RETRY, CHANNEL_LAN_TCP, job.retryCount, err, ts);
            notifyCallback(callback, job, err);
            return;
        }

        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(ip, port), 3500);
            OutputStream os = socket.getOutputStream();
            byte[] rawBytes = android.util.Base64.decode(job.escPosBase64, android.util.Base64.DEFAULT);
            os.write(rawBytes);
            os.flush();

            job.status = STATUS_COMPLETED;
            job.lastError = null;
            dao.updatePrintJobStatus(job.printJobId, STATUS_COMPLETED, CHANNEL_LAN_TCP, job.retryCount, null, System.currentTimeMillis());
            notifyCallback(callback, job, "Printed via LAN thermal printer (" + ip + ":" + port + ").");
        } catch (Exception e) {
            String err = "LAN printer unreachable (" + ip + ":" + port + "): " + e.getMessage();
            job.status = STATUS_FAILED;
            job.lastError = err;
            dao.updatePrintJobStatus(job.printJobId, STATUS_FAILED, CHANNEL_LAN_TCP, job.retryCount, err, System.currentTimeMillis());
            notifyCallback(callback, job, err);
        }
    }

    private EscPosFormatter.OrderSlipData buildSlipData(CounterOrderEntity order, boolean isReprint) {
        EscPosFormatter.OrderSlipData slip = new EscPosFormatter.OrderSlipData();
        OperationalSettingEntity nameSetting = dao.getSettingSync("restaurantName");
        OperationalSettingEntity phoneSetting = dao.getSettingSync("restaurantPhone");
        OperationalSettingEntity addrSetting = dao.getSettingSync("restaurantAddress");
        OperationalSettingEntity footerSetting = dao.getSettingSync("receiptFooter");

        if (nameSetting != null && nameSetting.value != null && !nameSetting.value.trim().isEmpty()) {
            slip.restaurantName = nameSetting.value;
        }
        if (phoneSetting != null && phoneSetting.value != null) {
            slip.restaurantPhone = phoneSetting.value;
        }
        if (addrSetting != null && addrSetting.value != null) {
            slip.restaurantAddress = addrSetting.value;
        }
        if (footerSetting != null && footerSetting.value != null && !footerSetting.value.trim().isEmpty()) {
            slip.footerText = footerSetting.value;
        }

        slip.orderNumber = order.orderNumber != null ? order.orderNumber : order.id.substring(0, Math.min(8, order.id.length()));
        slip.orderType = order.orderType != null ? order.orderType : "takeaway";
        slip.tableLabel = order.tableLabel != null ? order.tableLabel : "";
        slip.guestCount = order.guestCount;
        slip.customerName = order.customerName != null ? order.customerName : "";
        slip.customerPhone = order.customerPhone != null ? order.customerPhone : "";
        slip.deliveryAddress = order.deliveryAddress != null ? order.deliveryAddress : "";
        slip.paymentMethod = order.paymentMethod != null ? order.paymentMethod : "cash";
        slip.paymentStatus = order.paymentStatus != null ? order.paymentStatus : "unpaid";
        slip.notes = order.notes != null ? order.notes : "";
        slip.formattedTime = FormatUtils.formatDateTime(order.createdAtMs > 0 ? order.createdAtMs : System.currentTimeMillis());
        slip.staffName = order.createdByName != null ? order.createdByName : "Counter";
        slip.orderRevision = Math.max(1, order.orderRevision);
        slip.isReprint = isReprint;

        slip.subtotalPkr = order.subtotalPkr;
        slip.discountPkr = order.discountPkr;
        slip.taxPkr = order.taxPkr;
        slip.deliveryFeePkr = order.deliveryFeePkr;
        slip.totalPkr = order.totalPkr;
        slip.paidPkr = order.paidPkr;
        slip.itemsJson = order.itemsJson != null ? order.itemsJson : "[]";
        return slip;
    }

    private void notifyCallback(PrintCallback callback, PrintJobEntity job, String msg) {
        if (callback == null) return;
        mainHandler.post(() -> callback.onPrintStatus(job, msg));
    }
}
