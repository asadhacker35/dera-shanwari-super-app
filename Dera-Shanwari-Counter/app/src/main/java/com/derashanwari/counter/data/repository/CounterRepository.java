package com.derashanwari.counter.data.repository;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import androidx.lifecycle.LiveData;

import com.derashanwari.counter.cache.ImageDiskCache;
import com.derashanwari.counter.data.local.CounterDao;
import com.derashanwari.counter.data.local.CounterDatabase;
import com.derashanwari.counter.data.local.CounterNotificationEntity;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.CounterSessionEntity;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.data.local.MenuCategoryEntity;
import com.derashanwari.counter.data.local.MenuItemEntity;
import com.derashanwari.counter.data.local.OperationalSettingEntity;
import com.derashanwari.counter.data.local.PendingOperationEntity;
import com.derashanwari.counter.data.local.PrintJobEntity;
import com.derashanwari.counter.data.local.RiderSummaryEntity;
import com.derashanwari.counter.data.local.SyncHistoryEntity;
import com.derashanwari.counter.network.ApiClient;
import com.derashanwari.counter.network.NetworkMonitor;
import com.derashanwari.counter.printing.RawBtPrinterManager;
import com.derashanwari.counter.sync.SyncScheduler;
import com.derashanwari.counter.utils.CounterPrefs;
import com.derashanwari.counter.utils.CounterStateMachine;
import com.derashanwari.counter.utils.FormatUtils;
import com.derashanwari.counter.utils.TableStateResolver;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.QuerySnapshot;
import com.google.firebase.firestore.SetOptions;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Offline-First Single Source of Truth for Dera Shanwari Counter App.
 *
 * Guarantees:
 * - Every screen reads directly from Room LiveData (instant open offline).
 * - Every POS order, Dine-In table update, WhatsApp import, Rider assignment, or status change
 *   is committed to Room FIRST, enqueued in PendingOperationEntity with unique idempotencyKey,
 *   and synced to Supabase (/api/sql/orders/:id) + Firestore (tables/{id}) automatically via WorkManager.
 * - Never wipes local Room cache on network error or HTML interstitial.
 * - Detects multi-device offline table conflicts and preserves both records for Counter review.
 */
public class CounterRepository {

    public interface OrderActionCallback {
        void onComplete(boolean success, CounterOrderEntity order, String message);
    }

    public interface SyncResultCallback {
        void onComplete(boolean ok, String summary);
    }

    private final Context appContext;
    private final CounterDao dao;
    private final FirebaseFirestore firestore;
    private final CounterPrefs prefs;
    private final NetworkMonitor networkMonitor;
    private final ApiClient apiClient;
    private final RawBtPrinterManager printerManager;
    private final ImageDiskCache imageCache;
    private final ExecutorService ioExecutor = Executors.newFixedThreadPool(3);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public CounterRepository(
            Context context,
            CounterDatabase db,
            FirebaseFirestore firestore,
            CounterPrefs prefs,
            NetworkMonitor networkMonitor
    ) {
        this.appContext = context.getApplicationContext();
        this.dao = db.counterDao();
        this.firestore = firestore;
        this.prefs = prefs;
        this.networkMonitor = networkMonitor;
        this.apiClient = new ApiClient();
        this.printerManager = new RawBtPrinterManager(appContext, prefs);
        this.imageCache = ImageDiskCache.getInstance(appContext);
    }

    // --- LiveData Observers (100% Local Room) ---
    public LiveData<CounterSessionEntity> observeSession() { return dao.observeSession(); }
    public LiveData<List<MenuCategoryEntity>> observeCategories() { return dao.observeCategories(); }
    public LiveData<List<MenuItemEntity>> observeMenuItems() { return dao.observeAllMenuItems(); }
    public LiveData<List<DiningTableEntity>> observeTables() { return dao.observeTables(); }
    public LiveData<DiningTableEntity> observeTableById(String tableId) { return dao.observeTableById(tableId); }
    public LiveData<List<CounterOrderEntity>> observeOrders() { return dao.observeOrders(); }
    public LiveData<CounterOrderEntity> observeOrderById(String orderId) { return dao.observeOrderById(orderId); }
    public LiveData<List<RiderSummaryEntity>> observeActiveRiders() { return dao.observeActiveRiders(); }
    public LiveData<List<PendingOperationEntity>> observePendingOperations() { return dao.observePendingOperations(); }
    public LiveData<Integer> observePendingOpsCount() { return dao.observePendingOpsCount(); }
    public LiveData<Integer> observeConflictCount() { return dao.observeConflictCount(); }
    public LiveData<List<PrintJobEntity>> observePrintJobs() { return dao.observePrintJobs(); }
    public LiveData<Integer> observePendingPrintCount() { return dao.observePendingPrintCount(); }
    public LiveData<List<SyncHistoryEntity>> observeSyncHistory() { return dao.observeSyncHistory(); }
    public LiveData<List<CounterNotificationEntity>> observeNotifications() { return dao.observeNotifications(); }

    public RawBtPrinterManager getPrinterManager() { return printerManager; }
    public NetworkMonitor getNetworkMonitor() { return networkMonitor; }
    public CounterPrefs getPrefs() { return prefs; }
    public CounterDao getDao() { return dao; }
    public ApiClient getApiClient() { return apiClient; }

    // --- Offline-First Order Creation (POS / Dine-In / WhatsApp) ---
    public void createOrderOfflineFirst(
            String orderType,
            String channel,
            String tableId,
            String tableLabel,
            int guestCount,
            String customerName,
            String customerPhone,
            String deliveryAddress,
            String mapUrl,
            Double lat,
            Double lng,
            String paymentMethod,
            String paymentStatus,
            double subtotalPkr,
            double discountPkr,
            double deliveryFeePkr,
            double paidPkr,
            String itemsJson,
            String notes,
            String whatsappFingerprint,
            OrderActionCallback callback
    ) {
        ioExecutor.execute(() -> {
            try {
                long now = System.currentTimeMillis();
                if (whatsappFingerprint != null && !whatsappFingerprint.trim().isEmpty()) {
                    CounterOrderEntity existingWa = dao.getOrderByWhatsappFingerprintSync(whatsappFingerprint.trim());
                    if (existingWa != null) {
                        postOrderCallback(callback, false, existingWa,
                                "Duplicate WhatsApp order prevented (already imported as " + existingWa.orderNumber + ").");
                        return;
                    }
                }

                CounterSessionEntity session = dao.getSessionSync();
                String localUuid = FormatUtils.newUuid();
                double total = Math.max(0, subtotalPkr - Math.max(0, discountPkr) + Math.max(0, deliveryFeePkr));

                CounterOrderEntity order = new CounterOrderEntity();
                order.id = localUuid;
                order.serverOrderId = localUuid;
                order.idempotencyKey = CounterStateMachine.buildOrderIdempotencyKey(localUuid);
                order.orderNumber = FormatUtils.generateLocalOrderNumber(now);
                order.orderType = orderType != null ? orderType : "takeaway";
                order.channel = channel != null ? channel : "counter_pos";
                order.tableId = tableId;
                order.tableLabel = tableLabel;
                order.guestCount = Math.max(0, guestCount);

                order.customerName = customerName != null ? customerName.trim() : "";
                order.customerPhone = customerPhone != null ? customerPhone.trim() : "";
                order.deliveryAddress = deliveryAddress != null ? deliveryAddress.trim() : "";
                order.mapUrl = mapUrl != null ? mapUrl.trim() : "";
                order.customerLat = lat;
                order.customerLng = lng;

                order.status = CounterStateMachine.resolveCounterCreatedOrderStatus(order.orderType);
                order.kitchenStage = CounterStateMachine.resolvePipelineStage(order.status, paymentMethod, paymentStatus);
                order.paymentMethod = paymentMethod != null ? paymentMethod : "cash";
                order.paymentStatus = paymentStatus != null ? paymentStatus : ("dine_in".equals(order.orderType) ? "unpaid" : "paid");

                order.subtotalPkr = subtotalPkr;
                order.discountPkr = Math.max(0, discountPkr);
                order.taxPkr = 0;
                order.deliveryFeePkr = Math.max(0, deliveryFeePkr);
                order.totalPkr = total;
                order.paidPkr = Math.max(0, paidPkr);
                order.itemsJson = itemsJson != null ? itemsJson : "[]";
                order.orderRevision = 1;
                order.notes = notes != null ? notes.trim() : "";
                order.whatsappFingerprint = whatsappFingerprint;

                order.createdByEmail = session != null ? session.email : "counter@local";
                order.createdByName = session != null ? session.displayName : "Counter Staff";
                order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.createdAtMs = now;
                order.updatedAtMs = now;

                dao.upsertOrder(order);

                // If Dine-In table order, immediately occupy table locally in Room
                if (tableId != null && !tableId.trim().isEmpty()) {
                    DiningTableEntity table = dao.getTableByIdSync(tableId);
                    if (table != null) {
                        table.status = TableStateResolver.TABLE_OCCUPIED;
                        table.activeOrderId = order.id;
                        table.guestCount = Math.max(1, guestCount);
                        table.occupiedSinceMs = now;
                        table.serverName = order.createdByName;
                        table.hasLocalPendingChange = true;
                        table.localUpdatedAtMs = now;
                        dao.upsertTable(table);
                    }
                }

                // Enqueue idempotent sync operation
                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = CounterStateMachine.buildOperationIdempotencyKey("CREATE_ORDER", order.id, 1);
                op.opType = "CREATE_ORDER";
                op.localOrderId = order.id;
                op.tableId = tableId;
                op.summaryLabel = "New " + order.orderType.toUpperCase(Locale.US) + " " + order.orderNumber
                        + " (" + FormatUtils.formatPkr(order.totalPkr) + ")";
                op.payloadJson = buildOrderSyncPayload(order).toString();
                op.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                op.retryCount = 0;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                recordSyncHistory("CREATE_ORDER", op.summaryLabel, "INFO",
                        networkMonitor.isOnline() ? "Queued for immediate sync to Admin/Supabase" : "Saved offline on device; will sync automatically when internet returns");

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }

                postOrderCallback(callback, true, order, "Order " + order.orderNumber + " saved locally.");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Could not save order: " + e.getMessage());
            }
        });
    }

    /**
     * Adds or edits items on an active Dine-In Table order offline-first, bumping orderRevision
     * so Add-On KOT and Updated Bill can print without duplicate blocking.
     */
    public void updateOrderItemsOfflineFirst(
            String orderId,
            String updatedItemsJson,
            double newSubtotalPkr,
            double newDiscountPkr,
            String notes,
            OrderActionCallback callback
    ) {
        ioExecutor.execute(() -> {
            try {
                CounterOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null) {
                    postOrderCallback(callback, false, null, "Order not found locally.");
                    return;
                }
                long now = System.currentTimeMillis();
                order.itemsJson = updatedItemsJson != null ? updatedItemsJson : "[]";
                order.subtotalPkr = newSubtotalPkr;
                order.discountPkr = Math.max(0, newDiscountPkr);
                order.totalPkr = Math.max(0, newSubtotalPkr - order.discountPkr + order.deliveryFeePkr + order.taxPkr);
                if (notes != null) order.notes = notes.trim();
                order.orderRevision = Math.max(1, order.orderRevision) + 1;
                order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = CounterStateMachine.buildOperationIdempotencyKey("UPDATE_ORDER", order.id, order.orderRevision);
                op.opType = "UPDATE_ORDER";
                op.localOrderId = order.id;
                op.tableId = order.tableId;
                op.summaryLabel = "Update items " + order.orderNumber + " (Rev " + order.orderRevision + ")";
                op.payloadJson = buildOrderSyncPayload(order).toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, "Order updated (Rev " + order.orderRevision + ").");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Update failed: " + e.getMessage());
            }
        });
    }

    /**
     * Advances order status monotonically (Accept, Preparing, Ready, On Way, Delivered, Completed, Cancelled).
     */
    public void updateOrderStatusOfflineFirst(
            String orderId,
            String targetStatus,
            String paymentStatusOverride,
            OrderActionCallback callback
    ) {
        ioExecutor.execute(() -> {
            try {
                CounterOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null) {
                    postOrderCallback(callback, false, null, "Order not found.");
                    return;
                }
                String normalizedTarget = CounterStateMachine.normalizeStatus(targetStatus);
                if (!CounterStateMachine.isValidTransition(order.status, normalizedTarget)) {
                    postOrderCallback(callback, false, order,
                            "Cannot move order backwards from " + order.status + " to " + normalizedTarget + ".");
                    return;
                }

                long now = System.currentTimeMillis();
                order.status = normalizedTarget;
                if (paymentStatusOverride != null && !paymentStatusOverride.trim().isEmpty()) {
                    order.paymentStatus = paymentStatusOverride.trim().toLowerCase(Locale.US);
                }
                order.kitchenStage = CounterStateMachine.resolvePipelineStage(order.status, order.paymentMethod, order.paymentStatus);
                order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                JSONObject patch = new JSONObject();
                patch.put("id", order.serverOrderId != null ? order.serverOrderId : order.id);
                patch.put("status", order.status);
                patch.put("paymentStatus", order.paymentStatus);
                patch.put("updatedAt", now);

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "status-" + order.id + "-" + order.status + "-" + now;
                op.opType = "UPDATE_STATUS";
                op.localOrderId = order.id;
                op.tableId = order.tableId;
                op.summaryLabel = order.orderNumber + " -> " + FormatUtils.humanizeStatus(order.status);
                op.payloadJson = patch.toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, "Order marked " + FormatUtils.humanizeStatus(order.status) + ".");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Status update failed: " + e.getMessage());
            }
        });
    }

    /**
     * Assigns an approved Rider to a delivery order offline-first and queues SQL + Firestore sync.
     */
    public void assignRiderOfflineFirst(String orderId, RiderSummaryEntity rider, OrderActionCallback callback) {
        ioExecutor.execute(() -> {
            try {
                CounterOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null || rider == null) {
                    postOrderCallback(callback, false, null, "Order or Rider missing.");
                    return;
                }
                long now = System.currentTimeMillis();
                order.riderId = rider.id;
                order.riderName = rider.name;
                order.riderPhone = rider.phone;
                if ("pending".equals(order.status) || "accepted".equals(order.status) || "preparing".equals(order.status) || "ready".equals(order.status)) {
                    order.status = "on_the_way";
                }
                order.kitchenStage = CounterStateMachine.resolvePipelineStage(order.status, order.paymentMethod, order.paymentStatus);
                order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                String serverOrderId = (order.serverOrderId != null && !order.serverOrderId.trim().isEmpty())
                        ? order.serverOrderId.trim() : order.id;
                String assignId = "assign_" + serverOrderId;
                String riderEmailLower = rider.email != null ? rider.email.trim().toLowerCase(Locale.US) : "";
                String nowIso = FormatUtils.nowIso();

                String itemsSummary = "";
                try {
                    if (order.itemsJson != null && !order.itemsJson.trim().isEmpty()) {
                        JSONArray arr = new JSONArray(order.itemsJson);
                        StringBuilder sb = new StringBuilder();
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item == null) continue;
                            int qty = item.optInt("quantity", item.optInt("qty", 1));
                            String nm = item.optString("name", "");
                            if (nm.isEmpty()) continue;
                            if (sb.length() > 0) sb.append(", ");
                            sb.append(qty).append("x ").append(nm);
                        }
                        itemsSummary = sb.toString();
                    }
                } catch (Exception ignored) {
                }

                JSONObject payload = new JSONObject();
                payload.put("id", assignId);
                payload.put("orderId", serverOrderId);
                payload.put("orderNumber", order.orderNumber != null ? order.orderNumber : serverOrderId);
                payload.put("riderId", rider.id);
                payload.put("riderDocId", rider.id);
                payload.put("riderName", rider.name != null ? rider.name : "");
                payload.put("riderPhone", rider.phone != null ? rider.phone : "");
                if (!riderEmailLower.isEmpty()) {
                    payload.put("riderEmail", riderEmailLower);
                }
                payload.put("customerName", order.customerName != null ? order.customerName : "");
                payload.put("customerPhone", order.customerPhone != null ? order.customerPhone : "");
                payload.put("deliveryAddress", order.deliveryAddress != null ? order.deliveryAddress : "");
                if (order.deliveryInstructions != null && !order.deliveryInstructions.trim().isEmpty()) {
                    payload.put("deliveryInstructions", order.deliveryInstructions.trim());
                }
                if (!itemsSummary.isEmpty()) {
                    payload.put("itemsSummary", itemsSummary);
                }
                payload.put("status", "assigned");
                payload.put("assignedAt", nowIso);
                payload.put("updatedAt", nowIso);

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "rider-" + order.id + "-" + rider.id + "-" + now;
                op.opType = "ASSIGN_RIDER";
                op.localOrderId = order.id;
                op.summaryLabel = "Assign Rider " + rider.name + " to " + order.orderNumber;
                op.payloadJson = payload.toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, "Assigned " + rider.name + " to " + order.orderNumber + ".");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Rider assignment failed: " + e.getMessage());
            }
        });
    }

    /**
     * Settles an active Dine-In table bill and frees the table (gated by Counter session releaseTables permission).
     */
    public void settleAndReleaseTableOfflineFirst(
            String tableId,
            String paymentMethod,
            double paidPkr,
            OrderActionCallback callback
    ) {
        ioExecutor.execute(() -> {
            try {
                CounterSessionEntity session = dao.getSessionSync();
                if (session != null && !session.canReleaseTables) {
                    postOrderCallback(callback, false, null,
                            "Permission denied: your account cannot release tables. Ask a Manager or authorized Cashier.");
                    return;
                }

                DiningTableEntity table = dao.getTableByIdSync(tableId);
                if (table == null) {
                    postOrderCallback(callback, false, null, "Table not found.");
                    return;
                }

                long now = System.currentTimeMillis();
                CounterOrderEntity order = table.activeOrderId != null ? dao.getOrderByIdSync(table.activeOrderId) : null;
                if (order != null) {
                    order.paymentMethod = paymentMethod != null ? paymentMethod : "cash";
                    order.paymentStatus = "paid";
                    order.paidPkr = Math.max(order.totalPkr, paidPkr);
                    order.status = "completed";
                    order.kitchenStage = CounterStateMachine.STAGE_COMPLETED;
                    order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                    order.updatedAtMs = now;
                    dao.upsertOrder(order);
                }

                table.status = TableStateResolver.TABLE_AVAILABLE;
                table.activeOrderId = null;
                table.guestCount = 0;
                table.occupiedSinceMs = 0;
                table.hasLocalPendingChange = true;
                table.hasConflict = false;
                table.conflictMessage = null;
                table.localUpdatedAtMs = now;
                dao.upsertTable(table);

                JSONObject payload = new JSONObject();
                payload.put("tableId", table.id);
                payload.put("status", TableStateResolver.TABLE_AVAILABLE);
                payload.put("activeOrderId", JSONObject.NULL);
                if (order != null) {
                    payload.put("orderPayload", buildOrderSyncPayload(order));
                }

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "settle-" + table.id + "-" + now;
                op.opType = "SETTLE_TABLE";
                op.localOrderId = order != null ? order.id : null;
                op.tableId = table.id;
                op.summaryLabel = "Settle & Free " + TableStateResolver.formatTableDisplayLabel(table.tableNumber, table.label);
                op.payloadJson = payload.toString();
                op.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, TableStateResolver.formatTableDisplayLabel(table.tableNumber, table.label) + " settled & freed.");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Table settlement failed: " + e.getMessage());
            }
        });
    }

    /**
     * Resolves a flagged table conflict by accepting either the local Counter order or server table state.
     */
    public void clearTableConflictFlag(String tableId, Runnable onDone) {
        ioExecutor.execute(() -> {
            DiningTableEntity t = dao.getTableByIdSync(tableId);
            if (t != null) {
                t.hasConflict = false;
                t.conflictMessage = null;
                t.hasLocalPendingChange = false;
                dao.upsertTable(t);
            }
            if (onDone != null) mainHandler.post(onDone);
        });
    }

    /**
     * Settles an active Dine-In table with an optional Counter discount before freeing the table.
     */
    public void settleAndReleaseTableWithDiscountOfflineFirst(
            String tableId,
            String paymentMethod,
            double discountPkr,
            OrderActionCallback callback
    ) {
        ioExecutor.execute(() -> {
            try {
                CounterSessionEntity session = dao.getSessionSync();
                if (session != null && !session.canReleaseTables) {
                    postOrderCallback(callback, false, null,
                            "Permission denied: your account cannot release tables. Ask a Manager or authorized Cashier.");
                    return;
                }
                double safeDiscount = Math.max(0, discountPkr);
                if (safeDiscount > 0 && session != null && !session.canApplyDiscount) {
                    postOrderCallback(callback, false, null,
                            "Permission denied: your account cannot apply discounts.");
                    return;
                }
                DiningTableEntity table = dao.getTableByIdSync(tableId);
                if (table == null) {
                    postOrderCallback(callback, false, null, "Table not found.");
                    return;
                }
                CounterOrderEntity order = table.activeOrderId != null ? dao.getOrderByIdSync(table.activeOrderId) : null;
                double finalPaid = 0;
                if (order != null) {
                    order.discountPkr = safeDiscount;
                    order.totalPkr = Math.max(0, order.subtotalPkr - safeDiscount + order.deliveryFeePkr + order.taxPkr);
                    finalPaid = order.totalPkr;
                    dao.upsertOrder(order);
                }
                settleAndReleaseTableOfflineFirst(tableId, paymentMethod, finalPaid, callback);
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Settlement failed: " + e.getMessage());
            }
        });
    }

    /**
     * Marks an order bumped/priority for kitchen attention and syncs the note/flag.
     */
    public void bumpOrderOfflineFirst(String orderId, String reason, OrderActionCallback callback) {
        ioExecutor.execute(() -> {
            try {
                CounterOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null) {
                    postOrderCallback(callback, false, null, "Order not found.");
                    return;
                }
                long now = System.currentTimeMillis();
                String cleanReason = (reason != null && !reason.trim().isEmpty()) ? reason.trim() : "Priority bump";
                String tag = "[BUMP: " + cleanReason + "]";
                order.notes = (order.notes == null || order.notes.trim().isEmpty()) ? tag : (order.notes.trim() + " " + tag);
                order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                JSONObject patch = new JSONObject();
                patch.put("id", order.serverOrderId != null ? order.serverOrderId : order.id);
                patch.put("notes", order.notes);
                patch.put("bumped", true);
                patch.put("bumpReason", cleanReason);
                patch.put("updatedAt", now);

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "bump-" + order.id + "-" + now;
                op.opType = "UPDATE_STATUS";
                op.localOrderId = order.id;
                op.tableId = order.tableId;
                op.summaryLabel = "Bump " + order.orderNumber + " (" + cleanReason + ")";
                op.payloadJson = patch.toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, "Bumped " + order.orderNumber + " (" + cleanReason + ").");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Bump failed: " + e.getMessage());
            }
        });
    }

    /**
     * Collects COD / Counter payment on an order and marks paymentStatus=paid offline-first.
     */
    public void collectOrderPaymentOfflineFirst(
            String orderId,
            String paymentMethod,
            double paidAmountPkr,
            OrderActionCallback callback
    ) {
        ioExecutor.execute(() -> {
            try {
                CounterOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null) {
                    postOrderCallback(callback, false, null, "Order not found.");
                    return;
                }
                long now = System.currentTimeMillis();
                order.paymentMethod = (paymentMethod != null && !paymentMethod.trim().isEmpty())
                        ? paymentMethod.trim().toLowerCase(Locale.US) : "cash";
                order.paymentStatus = "paid";
                order.paidPkr = Math.max(order.totalPkr, paidAmountPkr);
                if ("delivered".equalsIgnoreCase(order.status)) {
                    order.status = "completed";
                }
                order.kitchenStage = CounterStateMachine.resolvePipelineStage(order.status, order.paymentMethod, order.paymentStatus);
                order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                JSONObject patch = new JSONObject();
                patch.put("id", order.serverOrderId != null ? order.serverOrderId : order.id);
                patch.put("status", order.status);
                patch.put("paymentMethod", order.paymentMethod);
                patch.put("paymentStatus", "paid");
                patch.put("paidPkr", order.paidPkr);
                patch.put("updatedAt", now);

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "pay-" + order.id + "-" + now;
                op.opType = "UPDATE_STATUS";
                op.localOrderId = order.id;
                op.tableId = order.tableId;
                op.summaryLabel = "Payment " + order.orderNumber + " (" + order.paymentMethod.toUpperCase(Locale.US) + ")";
                op.payloadJson = patch.toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, "Payment collected via " + order.paymentMethod.toUpperCase(Locale.US) + ".");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Payment update failed: " + e.getMessage());
            }
        });
    }

    /**
     * Transfers an active dine-in order from one dining table to an available target table.
     */
    public void transferTableOfflineFirst(String fromTableId, String toTableId, OrderActionCallback callback) {
        ioExecutor.execute(() -> {
            try {
                if (fromTableId == null || toTableId == null || fromTableId.equals(toTableId)) {
                    postOrderCallback(callback, false, null, "Select a different target table.");
                    return;
                }
                DiningTableEntity source = dao.getTableByIdSync(fromTableId);
                DiningTableEntity target = dao.getTableByIdSync(toTableId);
                if (source == null || target == null) {
                    postOrderCallback(callback, false, null, "Table not found.");
                    return;
                }
                if (TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(target.status) || target.activeOrderId != null) {
                    postOrderCallback(callback, false, null, "Target table is already occupied.");
                    return;
                }
                CounterOrderEntity order = source.activeOrderId != null ? dao.getOrderByIdSync(source.activeOrderId) : null;
                long now = System.currentTimeMillis();
                String targetLabel = TableStateResolver.formatTableDisplayLabel(target.tableNumber, target.label);

                if (order != null) {
                    order.tableId = target.id;
                    order.tableLabel = targetLabel;
                    order.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                    order.updatedAtMs = now;
                    dao.upsertOrder(order);
                }

                target.status = TableStateResolver.TABLE_OCCUPIED;
                target.activeOrderId = order != null ? order.id : source.activeOrderId;
                target.guestCount = Math.max(1, source.guestCount);
                target.serverName = source.serverName;
                target.occupiedSinceMs = source.occupiedSinceMs > 0 ? source.occupiedSinceMs : now;
                target.hasLocalPendingChange = true;
                target.localUpdatedAtMs = now;
                dao.upsertTable(target);

                source.status = TableStateResolver.TABLE_AVAILABLE;
                source.activeOrderId = null;
                source.guestCount = 0;
                source.occupiedSinceMs = 0;
                source.hasLocalPendingChange = true;
                source.localUpdatedAtMs = now;
                dao.upsertTable(source);

                JSONObject payload = new JSONObject();
                payload.put("fromTableId", source.id);
                payload.put("toTableId", target.id);
                if (order != null) {
                    payload.put("orderPayload", buildOrderSyncPayload(order));
                }

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "transfer-" + source.id + "-" + target.id + "-" + now;
                op.opType = "TRANSFER_TABLE";
                op.localOrderId = order != null ? order.id : null;
                op.tableId = target.id;
                op.summaryLabel = "Transfer " + source.label + " -> " + targetLabel;
                op.payloadJson = payload.toString();
                op.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, order, "Transferred order to " + targetLabel + ".");
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Table transfer failed: " + e.getMessage());
            }
        });
    }

    /**
     * Marks a free dining table as Reserved or returns a Reserved table to Available.
     */
    public void toggleReserveTableOfflineFirst(String tableId, boolean reserve, OrderActionCallback callback) {
        ioExecutor.execute(() -> {
            try {
                DiningTableEntity table = dao.getTableByIdSync(tableId);
                if (table == null) {
                    postOrderCallback(callback, false, null, "Table not found.");
                    return;
                }
                if (reserve && (TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(table.status) || table.activeOrderId != null)) {
                    postOrderCallback(callback, false, null, "Occupied tables cannot be reserved.");
                    return;
                }
                long now = System.currentTimeMillis();
                table.status = reserve ? TableStateResolver.TABLE_RESERVED : TableStateResolver.TABLE_AVAILABLE;
                table.hasLocalPendingChange = true;
                table.localUpdatedAtMs = now;
                dao.upsertTable(table);

                JSONObject payload = new JSONObject();
                payload.put("tableId", table.id);
                payload.put("status", table.status);

                PendingOperationEntity op = new PendingOperationEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = "reserve-" + table.id + "-" + table.status + "-" + now;
                op.opType = "RESERVE_TABLE";
                op.tableId = table.id;
                op.summaryLabel = (reserve ? "Reserve " : "Unreserve ") + TableStateResolver.formatTableDisplayLabel(table.tableNumber, table.label);
                op.payloadJson = payload.toString();
                op.syncState = networkMonitor.isOnline() ? "WAITING_SYNC" : "SAVED_LOCAL";
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                if (networkMonitor.isOnline()) {
                    SyncScheduler.enqueueImmediateSync(appContext);
                }
                postOrderCallback(callback, true, null,
                        TableStateResolver.formatTableDisplayLabel(table.tableNumber, table.label)
                                + (reserve ? " marked Reserved." : " marked Available."));
            } catch (Exception e) {
                postOrderCallback(callback, false, null, "Reservation update failed: " + e.getMessage());
            }
        });
    }

    // --- WorkManager Sync Processor (Uploads all Pending Operations) ---
    public boolean processPendingOperationsBlocking() {
        if (!networkMonitor.isOnline()) {
            return false;
        }
        List<PendingOperationEntity> ops = dao.getSyncableOperationsSync();
        if (ops == null || ops.isEmpty()) {
            publishDeviceSyncHeartbeatBlocking(0);
            return true;
        }

        boolean allSucceeded = true;
        for (PendingOperationEntity op : ops) {
            long now = System.currentTimeMillis();
            if (op.nextRetryAtMs > now && "FAILED".equals(op.syncState)) {
                continue;
            }
            dao.updatePendingOperationStatus(op.operationId, "SYNCING", null, op.retryCount, 0L, now);
            try {
                boolean synced = executeSingleSyncOperationBlocking(op);
                long doneTs = System.currentTimeMillis();
                if (synced) {
                    dao.updatePendingOperationStatus(op.operationId, "SYNCED", null, op.retryCount, 0L, doneTs);
                    if (op.localOrderId != null) {
                        CounterOrderEntity order = dao.getOrderByIdSync(op.localOrderId);
                        if (order != null) {
                            order.syncState = "SYNCED";
                            order.lastSyncError = null;
                            order.updatedAtMs = doneTs;
                            dao.upsertOrder(order);
                        }
                    }
                    if (op.tableId != null) {
                        DiningTableEntity t = dao.getTableByIdSync(op.tableId);
                        if (t != null) {
                            t.hasLocalPendingChange = false;
                            t.serverUpdatedAtMs = doneTs;
                            dao.upsertTable(t);
                        }
                    }
                    recordSyncHistory(op.opType, op.summaryLabel, "SYNCED", "Synced to backend cleanly.");
                } else {
                    allSucceeded = false;
                }
            } catch (Exception e) {
                allSucceeded = false;
                int nextRetry = op.retryCount + 1;
                long backoffMs = Math.min(300_000L, (long) Math.pow(2, Math.min(nextRetry, 6)) * 5_000L);
                long ts = System.currentTimeMillis();
                String err = e.getMessage() != null ? e.getMessage() : "Sync error";
                dao.updatePendingOperationStatus(op.operationId, "FAILED", err, nextRetry, ts + backoffMs, ts);
                if (op.localOrderId != null) {
                    CounterOrderEntity order = dao.getOrderByIdSync(op.localOrderId);
                    if (order != null) {
                        order.syncState = "FAILED";
                        order.lastSyncError = err;
                        dao.upsertOrder(order);
                    }
                }
                recordSyncHistory(op.opType, op.summaryLabel, "FAILED", err);
            }
        }

        int remaining = dao.getPendingOpsCountSync();
        publishDeviceSyncHeartbeatBlocking(remaining);
        dao.pruneOldSyncedOperations(System.currentTimeMillis() - TimeUnit.DAYS.toMillis(7));
        prefs.setLastSyncAtMs(System.currentTimeMillis());
        return allSucceeded;
    }

    private boolean executeSingleSyncOperationBlocking(PendingOperationEntity op) throws Exception {
        JSONObject payload = new JSONObject(op.payloadJson != null ? op.payloadJson : "{}");
        switch (op.opType) {
            case "CREATE_ORDER":
            case "UPDATE_ORDER": {
                String orderId = payload.optString("id", op.localOrderId);
                ApiClient.ApiResult res = apiClient.upsertOrder(orderId, payload);
                if (!res.ok) {
                    throw new IllegalStateException(res.errorMessage != null ? res.errorMessage : "SQL order upsert failed");
                }
                if (op.tableId != null && !op.tableId.trim().isEmpty()) {
                    syncTableToFirestoreBlocking(op.tableId);
                }
                return true;
            }
            case "UPDATE_STATUS": {
                String orderId = payload.optString("id", op.localOrderId);
                ApiClient.ApiResult res = apiClient.patchOrder(orderId, payload);
                if (!res.ok) {
                    throw new IllegalStateException(res.errorMessage != null ? res.errorMessage : "SQL status update failed");
                }
                return true;
            }
            case "ASSIGN_RIDER": {
                String orderId = payload.optString("orderId", op.localOrderId);
                String assignId = payload.optString("id", "assign_" + orderId);
                String riderId = payload.optString("riderId", "");
                String riderEmail = payload.optString("riderEmail", "").trim().toLowerCase(Locale.US);
                String riderName = payload.optString("riderName", "");
                String riderPhone = payload.optString("riderPhone", "");
                String orderNumber = payload.optString("orderNumber", orderId);
                String nowIso = FormatUtils.nowIso();

                ApiClient.ApiResult assignRes = apiClient.upsertRiderAssignment(assignId, payload);
                JSONObject orderPatch = new JSONObject();
                orderPatch.put("status", "on_the_way");
                orderPatch.put("operationalState", "ASSIGNED_TO_RIDER");
                orderPatch.put("riderId", riderId);
                orderPatch.put("riderName", riderName);
                orderPatch.put("riderPhone", riderPhone);
                orderPatch.put("updatedAt", nowIso);
                ApiClient.ApiResult patchRes = apiClient.patchOrder(orderId, orderPatch);

                boolean firestoreOk = false;
                if (firestore != null) {
                    try {
                        Map<String, Object> fsAssign = new HashMap<>();
                        fsAssign.put("id", assignId);
                        fsAssign.put("orderId", orderId);
                        fsAssign.put("orderNumber", orderNumber);
                        fsAssign.put("riderId", riderId);
                        fsAssign.put("riderDocId", payload.optString("riderDocId", riderId));
                        if (!riderEmail.isEmpty()) fsAssign.put("riderEmail", riderEmail);
                        fsAssign.put("riderName", riderName);
                        fsAssign.put("riderPhone", riderPhone);
                        fsAssign.put("customerName", payload.optString("customerName", ""));
                        fsAssign.put("customerPhone", payload.optString("customerPhone", ""));
                        fsAssign.put("deliveryAddress", payload.optString("deliveryAddress", ""));
                        if (payload.has("deliveryInstructions")) {
                            fsAssign.put("deliveryInstructions", payload.optString("deliveryInstructions", ""));
                        }
                        if (payload.has("itemsSummary")) {
                            fsAssign.put("itemsSummary", payload.optString("itemsSummary", ""));
                        }
                        fsAssign.put("status", "assigned");
                        fsAssign.put("assignedAt", payload.optString("assignedAt", nowIso));
                        fsAssign.put("updatedAt", nowIso);
                        Tasks.await(firestore.collection("riderAssignments").document(assignId).set(fsAssign, SetOptions.merge()), 10, TimeUnit.SECONDS);

                        Map<String, Object> fsOrderPatch = new HashMap<>();
                        fsOrderPatch.put("status", "on_the_way");
                        fsOrderPatch.put("operationalState", "ASSIGNED_TO_RIDER");
                        fsOrderPatch.put("riderId", riderId);
                        fsOrderPatch.put("riderName", riderName);
                        fsOrderPatch.put("riderPhone", riderPhone);
                        fsOrderPatch.put("updatedAt", nowIso);
                        Tasks.await(firestore.collection("orders").document(orderId).set(fsOrderPatch, SetOptions.merge()), 10, TimeUnit.SECONDS);

                        String notifId = "push_" + orderId + "_" + riderId;
                        Map<String, Object> notif = new HashMap<>();
                        notif.put("id", notifId);
                        notif.put("type", "order_assigned");
                        notif.put("title", "New Delivery Assigned");
                        notif.put("message", "Order " + orderNumber + " assigned to " + riderName);
                        notif.put("channel", "rider_app");
                        notif.put("orderId", orderId);
                        notif.put("riderId", riderId);
                        if (!riderEmail.isEmpty()) notif.put("riderEmail", riderEmail);
                        notif.put("recipientPhone", riderPhone);
                        notif.put("targetAudience", "riders");
                        notif.put("status", "sent");
                        notif.put("deliveryMode", "realtime_fallback");
                        notif.put("read", false);
                        notif.put("createdAt", nowIso);
                        notif.put("updatedAt", nowIso);
                        Tasks.await(firestore.collection("notifications").document(notifId).set(notif, SetOptions.merge()), 10, TimeUnit.SECONDS);
                        firestoreOk = true;
                    } catch (Exception ignored) {
                    }
                }

                if (!assignRes.ok && !patchRes.ok && !firestoreOk) {
                    throw new IllegalStateException("Rider assignment sync failed: " + assignRes.errorMessage);
                }
                return true;
            }
            case "SETTLE_TABLE": {
                if (payload.has("orderPayload")) {
                    JSONObject orderPayload = payload.optJSONObject("orderPayload");
                    if (orderPayload != null) {
                        String oid = orderPayload.optString("id", op.localOrderId);
                        ApiClient.ApiResult res = apiClient.upsertOrder(oid, orderPayload);
                        if (!res.ok) {
                            throw new IllegalStateException("Settled order sync failed: " + res.errorMessage);
                        }
                    }
                }
                if (op.tableId != null) {
                    syncTableToFirestoreBlocking(op.tableId);
                }
                return true;
            }
            case "TRANSFER_TABLE": {
                if (payload.has("orderPayload")) {
                    JSONObject orderPayload = payload.optJSONObject("orderPayload");
                    if (orderPayload != null) {
                        String oid = orderPayload.optString("id", op.localOrderId);
                        apiClient.upsertOrder(oid, orderPayload);
                    }
                }
                String fromId = payload.optString("fromTableId", "");
                String toId = payload.optString("toTableId", "");
                if (!fromId.isEmpty()) syncTableToFirestoreBlocking(fromId);
                if (!toId.isEmpty()) syncTableToFirestoreBlocking(toId);
                return true;
            }
            case "RESERVE_TABLE": {
                String tid = payload.optString("tableId", op.tableId);
                if (tid != null && !tid.isEmpty()) {
                    syncTableToFirestoreBlocking(tid);
                }
                return true;
            }
            default:
                return true;
        }
    }

    private void syncTableToFirestoreBlocking(String tableId) throws Exception {
        if (firestore == null) return;
        DiningTableEntity table = dao.getTableByIdSync(tableId);
        if (table == null) return;
        Map<String, Object> map = new HashMap<>();
        map.put("status", table.status);
        map.put("activeOrderId", table.activeOrderId);
        map.put("guestCount", table.guestCount);
        map.put("serverName", table.serverName);
        map.put("occupiedSince", table.occupiedSinceMs);
        map.put("updatedAt", System.currentTimeMillis());
        Tasks.await(firestore.collection("tables").document(tableId).set(map, SetOptions.merge()), 10, TimeUnit.SECONDS);
    }

    private void publishDeviceSyncHeartbeatBlocking(int pendingCount) {
        if (firestore == null) return;
        try {
            CounterSessionEntity session = dao.getSessionSync();
            Map<String, Object> hb = new HashMap<>();
            hb.put("deviceId", prefs.getDeviceId());
            hb.put("portal", "counter");
            hb.put("platform", "android_native");
            hb.put("staffEmail", session != null ? session.email : "unknown");
            hb.put("pendingCount", pendingCount);
            hb.put("lastSyncAt", System.currentTimeMillis());
            Tasks.await(firestore.collection("deviceSyncState").document(prefs.getDeviceId())
                    .set(hb, SetOptions.merge()), 6, TimeUnit.SECONDS);
        } catch (Exception ignored) {
            // Non-blocking heartbeat
        }
    }

    // --- Incremental Cloud Refresh (Menu + Images + Tables + Riders + Orders + Settings) ---
    public void refreshAllFromServerAsync(SyncResultCallback callback) {
        ioExecutor.execute(() -> {
            if (!networkMonitor.isOnline()) {
                postSyncCallback(callback, false, "Offline — working from local device cache.");
                return;
            }
            try {
                // 1. Upload pending offline changes first
                processPendingOperationsBlocking();

                // 2. Pull Firestore operational collections (incremental / non-destructive)
                syncMenuCategoriesAndItemsBlocking();
                syncTablesWithConflictCheckBlocking();
                syncRidersBlocking();
                syncOperationalSettingsBlocking();

                // 3. Pull live orders from Supabase SQL API (with resilient parser + never wiping unsynced local orders)
                syncOrdersFromSqlApiBlocking();

                prefs.setLastSyncAtMs(System.currentTimeMillis());
                postSyncCallback(callback, true, "Synced menu, tables, riders & orders.");
            } catch (Exception e) {
                postSyncCallback(callback, false, "Partial sync: " + e.getMessage());
            }
        });
    }

    @SuppressWarnings("unchecked")
    private void syncMenuCategoriesAndItemsBlocking() {
        if (firestore == null) return;
        Map<String, String> catNameMap = new HashMap<>();
        try {
            QuerySnapshot catSnap = Tasks.await(firestore.collection("menuCategories").get(), 12, TimeUnit.SECONDS);
            List<MenuCategoryEntity> cats = new ArrayList<>();
            for (DocumentSnapshot doc : catSnap.getDocuments()) {
                MenuCategoryEntity c = new MenuCategoryEntity();
                c.id = doc.getId();
                c.name = doc.getString("name") != null ? doc.getString("name") : doc.getId();
                c.description = doc.getString("description");
                c.sortOrder = readSafeInt(doc, "sortOrder", 0);
                c.active = !Boolean.FALSE.equals(doc.getBoolean("active"));
                c.updatedAtMs = System.currentTimeMillis();
                cats.add(c);
                catNameMap.put(c.id, c.name);
            }
            if (!cats.isEmpty()) {
                dao.upsertCategories(cats);
            }
        } catch (Exception ignored) {
            // Preserve existing Room categories cache and continue syncing menuItems
        }

        try {
            QuerySnapshot itemSnap = Tasks.await(firestore.collection("menuItems").get(), 15, TimeUnit.SECONDS);
            List<MenuItemEntity> items = new ArrayList<>();
            for (DocumentSnapshot doc : itemSnap.getDocuments()) {
                MenuItemEntity existing = dao.getMenuItemByIdSync(doc.getId());
                MenuItemEntity m = new MenuItemEntity();
                m.id = doc.getId();
                String catId = doc.getString("categoryId");
                String catName = doc.getString("categoryName");
                if (catName == null || catName.trim().isEmpty()) catName = doc.getString("category");
                m.categoryId = (catId != null && !catId.trim().isEmpty()) ? catId : (catName != null ? catName : "");
                m.categoryName = (catName != null && !catName.trim().isEmpty())
                        ? catName.trim()
                        : (catNameMap.containsKey(m.categoryId) ? catNameMap.get(m.categoryId) : "Menu");
                m.name = doc.getString("name") != null ? doc.getString("name") : "Menu Item";
                m.description = doc.getString("description");
                double price = readSafeDouble(doc, "pricePkr", -1);
                if (price < 0) price = readSafeDouble(doc, "price", 0.0);
                m.pricePkr = Math.max(0.0, price);
                m.department = doc.getString("department") != null ? doc.getString("department") : "kitchen";
                m.imageUrl = doc.getString("imageUrl") != null ? doc.getString("imageUrl") : doc.getString("image");
                m.localImagePath = existing != null ? existing.localImagePath : null;
                m.available = !Boolean.FALSE.equals(doc.getBoolean("available"));
                m.sortOrder = readSafeInt(doc, "sortOrder", 0);
                m.variantsJson = extractVariantsJson(doc, m.pricePkr);
                m.updatedAtMs = System.currentTimeMillis();
                items.add(m);
            }
            if (!items.isEmpty()) {
                dao.upsertMenuItems(items);
                prefs.setLastMenuSyncAtMs(System.currentTimeMillis());
                // Background prefetch product images to persistent local storage for offline POS
                prefetchMenuImagesAsync(items);
            }
        } catch (Exception ignored) {
            // Preserve existing Room menu cache
        }
    }

    @SuppressWarnings("unchecked")
    private String extractVariantsJson(DocumentSnapshot doc, double basePricePkr) {
        JSONArray arr = new JSONArray();
        try {
            Object variantsObj = doc.get("variants");
            if (variantsObj == null) variantsObj = doc.get("options");
            if (variantsObj == null) variantsObj = doc.get("modifiers");
            if (variantsObj instanceof List<?>) {
                for (Object v : (List<?>) variantsObj) {
                    if (v instanceof Map<?, ?>) {
                        Map<String, Object> vm = (Map<String, Object>) v;
                        String lbl = vm.get("label") != null ? vm.get("label").toString()
                                : (vm.get("name") != null ? vm.get("name").toString() : "Regular");
                        JSONObject jo = new JSONObject();
                        jo.put("id", vm.get("id") != null ? vm.get("id").toString() : lbl);
                        jo.put("label", lbl);
                        Object p = vm.get("pricePkr") != null ? vm.get("pricePkr") : vm.get("price");
                        double pv = parseSafeDoubleObj(p, -1);
                        if (pv < 0) {
                            pv = Math.max(0, basePricePkr + parseSafeDoubleObj(vm.get("priceDeltaPkr"), 0));
                        }
                        jo.put("pricePkr", pv);
                        arr.put(jo);
                    }
                }
            } else if (variantsObj instanceof Map<?, ?>) {
                for (Map.Entry<?, ?> entry : ((Map<?, ?>) variantsObj).entrySet()) {
                    if (entry.getKey() == null) continue;
                    double pv = parseSafeDoubleObj(entry.getValue(), -1);
                    if (pv >= 0) {
                        String lbl = String.valueOf(entry.getKey()).trim();
                        JSONObject jo = new JSONObject();
                        jo.put("id", lbl.toLowerCase(java.util.Locale.US));
                        jo.put("label", lbl);
                        jo.put("pricePkr", pv);
                        arr.put(jo);
                    }
                }
            }
            if (arr.length() == 0) {
                double half = readSafeDouble(doc, "halfPrice", 0);
                double full = readSafeDouble(doc, "fullPrice", 0);
                if (half > 0) {
                    JSONObject h = new JSONObject();
                    h.put("id", "half");
                    h.put("label", "Half");
                    h.put("pricePkr", half);
                    arr.put(h);
                }
                if (full > 0) {
                    JSONObject f = new JSONObject();
                    f.put("id", "full");
                    f.put("label", "Full");
                    f.put("pricePkr", full);
                    arr.put(f);
                }
            }
        } catch (Exception ignored) {}
        return arr.toString();
    }

    private void prefetchMenuImagesAsync(List<MenuItemEntity> items) {
        ioExecutor.execute(() -> {
            for (MenuItemEntity item : items) {
                if (item.imageUrl != null && item.imageUrl.startsWith("https://")) {
                    String path = imageCache.prefetchBlocking(item.imageUrl);
                    if (path != null && !path.equals(item.localImagePath)) {
                        dao.updateMenuItemLocalImagePath(item.id, path);
                    }
                }
            }
        });
    }

    private void syncTablesWithConflictCheckBlocking() {
        if (firestore == null) return;
        try {
            QuerySnapshot snap = Tasks.await(firestore.collection("tables").get(), 12, TimeUnit.SECONDS);
            List<DiningTableEntity> merged = new ArrayList<>();
            for (DocumentSnapshot doc : snap.getDocuments()) {
                DiningTableEntity local = dao.getTableByIdSync(doc.getId());
                String remoteStatus = doc.getString("status");
                String remoteActiveOrderId = doc.getString("activeOrderId");
                long remoteTs = readSafeMillis(doc, "updatedAt", System.currentTimeMillis());

                DiningTableEntity t = local != null ? local : new DiningTableEntity();
                t.id = doc.getId();
                int numVal = readSafeInt(doc, "number", -1);
                if (numVal < 0) numVal = readSafeInt(doc, "tableNumber", -1);
                if (numVal <= 0) {
                    String digits = doc.getId().replaceAll("[^0-9]", "");
                    if (!digits.isEmpty()) {
                        try { numVal = Integer.parseInt(digits); } catch (Exception ignored) {}
                    }
                }
                t.tableNumber = numVal > 0 ? numVal : (local != null ? local.tableNumber : 0);
                t.label = doc.getString("label") != null ? doc.getString("label")
                        : (doc.getString("name") != null ? doc.getString("name") : "Table " + t.tableNumber);
                t.floorId = doc.getString("floorId") != null ? doc.getString("floorId") : "main";
                t.floorName = doc.getString("floorName") != null ? doc.getString("floorName") : "Main Hall";
                int seatsVal = readSafeInt(doc, "seats", -1);
                if (seatsVal <= 0) seatsVal = readSafeInt(doc, "capacity", 4);
                t.seats = seatsVal > 0 ? seatsVal : 4;

                if (local != null && local.hasLocalPendingChange) {
                    TableStateResolver.ConflictCheckResult conflict = TableStateResolver.detectTableConflict(
                            local.activeOrderId,
                            true,
                            local.localUpdatedAtMs,
                            remoteActiveOrderId,
                            remoteTs
                    );
                    if (conflict.hasConflict) {
                        t.hasConflict = true;
                        t.conflictMessage = conflict.reason;
                        recordSyncHistory("TABLE_CONFLICT", t.label, "CONFLICT", conflict.reason);
                    }
                } else {
                    t.status = remoteStatus != null ? remoteStatus : TableStateResolver.TABLE_AVAILABLE;
                    t.activeOrderId = remoteActiveOrderId;
                    t.guestCount = Math.max(0, readSafeInt(doc, "guestCount", 0));
                    t.serverName = doc.getString("serverName");
                    t.occupiedSinceMs = readSafeMillis(doc, "occupiedSince", 0L);
                    t.serverUpdatedAtMs = remoteTs;
                }
                merged.add(t);
            }
            if (!merged.isEmpty()) {
                dao.upsertTables(merged);
            }
        } catch (Exception ignored) {
            // Preserve local tables
        }
    }

    private void syncRidersBlocking() {
        if (firestore == null) return;
        try {
            QuerySnapshot snap = Tasks.await(firestore.collection("riders").get(), 10, TimeUnit.SECONDS);
            List<RiderSummaryEntity> riders = new ArrayList<>();
            for (DocumentSnapshot doc : snap.getDocuments()) {
                RiderSummaryEntity r = new RiderSummaryEntity();
                r.id = doc.getId();
                r.name = doc.getString("name") != null ? doc.getString("name") : "Rider";
                r.email = doc.getString("email");
                r.phone = doc.getString("phone");
                r.vehicleType = doc.getString("vehicleType");
                r.active = !Boolean.FALSE.equals(doc.getBoolean("active"));
                r.online = Boolean.TRUE.equals(doc.getBoolean("online")) || Boolean.TRUE.equals(doc.getBoolean("available"));
                r.activeDeliveryCount = Math.max(0, readSafeInt(doc, "activeDeliveryCount", 0));
                r.updatedAtMs = System.currentTimeMillis();
                riders.add(r);
            }
            if (!riders.isEmpty()) {
                dao.upsertRiders(riders);
            }
        } catch (Exception ignored) {}
    }

    private void syncOperationalSettingsBlocking() {
        if (firestore == null) return;
        try {
            DocumentSnapshot doc = Tasks.await(firestore.collection("publicSettings").document("default").get(), 8, TimeUnit.SECONDS);
            if (doc == null || !doc.exists()) {
                doc = Tasks.await(firestore.collection("publicSettings").document("restaurant").get(), 8, TimeUnit.SECONDS);
            }
            if (doc != null && doc.exists()) {
                saveSetting("restaurantName", doc.getString("name"));
                saveSetting("restaurantPhone", doc.getString("phone"));
                saveSetting("restaurantAddress", doc.getString("address"));
                saveSetting("receiptFooter", doc.getString("receiptFooter"));
                double fee = readSafeDouble(doc, "defaultDeliveryFeePkr", -1);
                if (fee < 0) fee = readSafeDouble(doc, "deliveryFee", -1);
                if (fee >= 0) prefs.setDefaultDeliveryFeePkr(fee);
            }
        } catch (Exception ignored) {}
    }

    private static int readSafeInt(DocumentSnapshot doc, String field, int fallback) {
        Object val = doc.get(field);
        if (val instanceof Number) return ((Number) val).intValue();
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (!s.isEmpty()) {
                try {
                    return (int) Math.round(Double.parseDouble(s));
                } catch (Exception ignored) {
                    String digits = s.replaceAll("[^0-9]", "");
                    if (!digits.isEmpty()) {
                        try { return Integer.parseInt(digits); } catch (Exception ignored2) {}
                    }
                }
            }
        }
        return fallback;
    }

    private static double readSafeDouble(DocumentSnapshot doc, String field, double fallback) {
        return parseSafeDoubleObj(doc.get(field), fallback);
    }

    private static double parseSafeDoubleObj(Object val, double fallback) {
        if (val instanceof Number) return ((Number) val).doubleValue();
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (!s.isEmpty()) {
                try { return Double.parseDouble(s); } catch (Exception ignored) {}
            }
        }
        return fallback;
    }

    private static long readSafeMillis(DocumentSnapshot doc, String field, long fallback) {
        Object val = doc.get(field);
        if (val instanceof Number) return ((Number) val).longValue();
        if (val instanceof com.google.firebase.Timestamp) {
            return ((com.google.firebase.Timestamp) val).toDate().getTime();
        }
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (s.isEmpty()) return fallback;
            try { return Long.parseLong(s); } catch (Exception ignored) {}
            String[] patterns = {
                    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                    "yyyy-MM-dd'T'HH:mm:ss'Z'",
                    "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
                    "yyyy-MM-dd'T'HH:mm:ssXXX"
            };
            for (String p : patterns) {
                try {
                    java.text.SimpleDateFormat sdf = new java.text.SimpleDateFormat(p, java.util.Locale.US);
                    sdf.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                    java.util.Date parsed = sdf.parse(s);
                    if (parsed != null) return parsed.getTime();
                } catch (Exception ignored) {}
            }
        }
        return fallback;
    }

    private void saveSetting(String key, String value) {
        if (value == null || value.trim().isEmpty()) return;
        OperationalSettingEntity s = new OperationalSettingEntity();
        s.key = key;
        s.value = value.trim();
        s.updatedAtMs = System.currentTimeMillis();
        dao.upsertSetting(s);
    }

    private void syncOrdersFromSqlApiBlocking() {
        ApiClient.ApiResult res = apiClient.getOrders(150);
        if (!res.ok || res.jsonArray == null) {
            // Never wipe Room cache on network error or HTML interstitial!
            return;
        }
        List<CounterOrderEntity> remoteOrders = new ArrayList<>();
        for (int i = 0; i < res.jsonArray.length(); i++) {
            JSONObject obj = res.jsonArray.optJSONObject(i);
            if (obj == null) continue;
            String id = obj.optString("id", obj.optString("external_id", ""));
            if (id.isEmpty()) continue;

            CounterOrderEntity existing = dao.getOrderByIdSync(id);
            // Never overwrite an unsynced local order modification!
            if (existing != null && ("SAVED_LOCAL".equals(existing.syncState)
                    || "WAITING_SYNC".equals(existing.syncState)
                    || "FAILED".equals(existing.syncState))) {
                continue;
            }

            CounterOrderEntity o = existing != null ? existing : new CounterOrderEntity();
            o.id = id;
            o.serverOrderId = id;
            o.idempotencyKey = obj.optString("idempotencyKey", CounterStateMachine.buildOrderIdempotencyKey(id));
            o.orderNumber = obj.optString("orderNumber", obj.optString("order_number", id.substring(0, Math.min(8, id.length()))));
            o.orderType = obj.optString("orderType", obj.optString("order_type", "delivery"));
            o.channel = obj.optString("channel", obj.optString("source", "online"));
            o.tableId = obj.isNull("tableId") ? null : obj.optString("tableId", null);
            o.tableLabel = obj.isNull("tableLabel") ? null : obj.optString("tableLabel", null);
            o.guestCount = obj.optInt("guestCount", 0);

            o.customerName = obj.optString("customerName", obj.optString("customer_name", ""));
            o.customerPhone = obj.optString("customerPhone", obj.optString("customer_phone", ""));
            o.deliveryAddress = obj.optString("deliveryAddress", obj.optString("address", ""));
            o.notes = obj.optString("notes", "");

            o.status = CounterStateMachine.normalizeStatus(obj.optString("status", "pending"));
            o.paymentMethod = obj.optString("paymentMethod", obj.optString("payment_method", "cod"));
            o.paymentStatus = obj.optString("paymentStatus", obj.optString("payment_status", "unpaid"));
            o.kitchenStage = CounterStateMachine.resolvePipelineStage(o.status, o.paymentMethod, o.paymentStatus);

            o.subtotalPkr = obj.optDouble("subtotal", obj.optDouble("subtotalPkr", 0));
            o.discountPkr = obj.optDouble("discount", obj.optDouble("discountPkr", 0));
            o.deliveryFeePkr = obj.optDouble("deliveryFee", obj.optDouble("deliveryFeePkr", 0));
            o.totalPkr = obj.optDouble("total", obj.optDouble("totalPkr", o.subtotalPkr));
            o.paidPkr = obj.optDouble("paidPkr", 0);

            JSONArray itemsArr = obj.optJSONArray("items");
            if (itemsArr != null) {
                o.itemsJson = itemsArr.toString();
            } else if (o.itemsJson == null) {
                o.itemsJson = "[]";
            }
            o.orderRevision = Math.max(1, obj.optInt("orderRevision", 1));
            o.riderId = obj.isNull("riderId") ? null : obj.optString("riderId", null);
            o.riderName = obj.isNull("riderName") ? null : obj.optString("riderName", null);
            o.riderPhone = obj.isNull("riderPhone") ? null : obj.optString("riderPhone", null);

            o.syncState = "SYNCED";
            o.createdAtMs = obj.optLong("createdAt", System.currentTimeMillis());
            o.updatedAtMs = obj.optLong("updatedAt", System.currentTimeMillis());
            remoteOrders.add(o);
        }
        if (!remoteOrders.isEmpty()) {
            dao.upsertOrders(remoteOrders);
        }
    }

    private JSONObject buildOrderSyncPayload(CounterOrderEntity order) throws Exception {
        JSONObject obj = new JSONObject();
        obj.put("id", order.id);
        obj.put("idempotencyKey", order.idempotencyKey);
        obj.put("orderNumber", order.orderNumber);
        obj.put("orderType", order.orderType);
        obj.put("channel", order.channel);
        obj.put("source", "counter_android");
        if (order.tableId != null) obj.put("tableId", order.tableId);
        if (order.tableLabel != null) obj.put("tableLabel", order.tableLabel);
        obj.put("guestCount", order.guestCount);
        obj.put("customerName", order.customerName);
        obj.put("customerPhone", order.customerPhone);
        obj.put("deliveryAddress", order.deliveryAddress);
        if (order.mapUrl != null && !order.mapUrl.isEmpty()) obj.put("mapUrl", order.mapUrl);
        if (order.customerLat != null && order.customerLng != null) {
            obj.put("customerLat", order.customerLat);
            obj.put("customerLng", order.customerLng);
        }
        obj.put("status", order.status);
        obj.put("paymentMethod", order.paymentMethod);
        obj.put("paymentStatus", order.paymentStatus);
        obj.put("subtotal", order.subtotalPkr);
        obj.put("discount", order.discountPkr);
        obj.put("deliveryFee", order.deliveryFeePkr);
        obj.put("total", order.totalPkr);
        obj.put("paidPkr", order.paidPkr);
        obj.put("items", new JSONArray(order.itemsJson != null ? order.itemsJson : "[]"));
        obj.put("orderRevision", order.orderRevision);
        obj.put("notes", order.notes);
        obj.put("createdByEmail", order.createdByEmail);
        obj.put("createdByName", order.createdByName);
        obj.put("createdAt", order.createdAtMs);
        obj.put("updatedAt", order.updatedAtMs);
        return obj;
    }

    public void recordSyncHistory(String opType, String summary, String status, String detail) {
        SyncHistoryEntity h = new SyncHistoryEntity();
        h.id = FormatUtils.newUuid();
        h.operationType = opType;
        h.summary = summary;
        h.status = status;
        h.detail = detail;
        h.timestampMs = System.currentTimeMillis();
        dao.insertSyncHistory(h);
        dao.trimSyncHistory();
    }

    public void registerFcmTokenAsync(String token) {
        if (token == null || token.trim().isEmpty()) return;
        ioExecutor.execute(() -> apiClient.registerPushToken(token.trim(), prefs.getDeviceId()));
    }

    private void postOrderCallback(OrderActionCallback cb, boolean ok, CounterOrderEntity order, String msg) {
        if (cb == null) return;
        mainHandler.post(() -> cb.onComplete(ok, order, msg));
    }

    private void postSyncCallback(SyncResultCallback cb, boolean ok, String msg) {
        if (cb == null) return;
        mainHandler.post(() -> cb.onComplete(ok, msg));
    }
}
