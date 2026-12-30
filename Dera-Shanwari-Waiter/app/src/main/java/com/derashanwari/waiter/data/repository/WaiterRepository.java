package com.derashanwari.waiter.data.repository;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import androidx.lifecycle.LiveData;

import com.derashanwari.waiter.cache.ImageDiskCache;
import com.derashanwari.waiter.data.local.DineInOrderEntity;
import com.derashanwari.waiter.data.local.DiningTableEntity;
import com.derashanwari.waiter.data.local.MenuCategoryEntity;
import com.derashanwari.waiter.data.local.MenuItemEntity;
import com.derashanwari.waiter.data.local.PendingWaiterOpEntity;
import com.derashanwari.waiter.data.local.PrintJobEntity;
import com.derashanwari.waiter.data.local.SyncHistoryEntity;
import com.derashanwari.waiter.data.local.WaiterDao;
import com.derashanwari.waiter.data.local.WaiterDatabase;
import com.derashanwari.waiter.data.local.WaiterSessionEntity;
import com.derashanwari.waiter.network.ApiClient;
import com.derashanwari.waiter.network.NetworkMonitor;
import com.derashanwari.waiter.printing.RawBtPrinterManager;
import com.derashanwari.waiter.sync.SyncScheduler;
import com.derashanwari.waiter.utils.EscPosFormatter;
import com.derashanwari.waiter.utils.FormatUtils;
import com.derashanwari.waiter.utils.WaiterPermissions;
import com.derashanwari.waiter.utils.WaiterPrefs;
import com.derashanwari.waiter.utils.WaiterTableResolver;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.QueryDocumentSnapshot;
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
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Offline-First Waiter Repository.
 *
 * Local-First Contract:
 * 1. Every screen reads exclusively from Room LiveData.
 * 2. Every Waiter action (create dine-in order, add round items, edit order items, mark served, bump)
 *    persists to Room FIRST, prints locally via RawBT immediately if requested, and queues an
 *    idempotent background operation for WorkManager sync.
 * 3. STRICT BUSINESS RULE: WaiterRepository NEVER frees, closes, or releases any dining table,
 *    NEVER deletes orders, and NEVER edits delivery/takeaway/completed orders.
 */
public class WaiterRepository {

    public static final String OP_CREATE_DINE_IN_ORDER = "CREATE_DINE_IN_ORDER";
    public static final String OP_ADD_ORDER_ITEMS = "ADD_ORDER_ITEMS";
    public static final String OP_UPDATE_ORDER_ITEMS = "UPDATE_ORDER_ITEMS";
    public static final String OP_MARK_SERVED = "MARK_SERVED";
    public static final String OP_BUMP_ORDER = "BUMP_ORDER";

    public interface ActionCallback<T> {
        void onComplete(boolean success, String message, T data);
    }

    private final Context appContext;
    private final WaiterDao dao;
    private final FirebaseFirestore firestore;
    private final NetworkMonitor networkMonitor;
    private final WaiterPrefs prefs;
    private final ApiClient apiClient;
    private final RawBtPrinterManager printerManager;
    private final ImageDiskCache imageCache;

    private final ExecutorService ioExecutor = Executors.newFixedThreadPool(2);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean syncInFlight = new AtomicBoolean(false);

    public WaiterRepository(
            Context context,
            WaiterDatabase database,
            FirebaseFirestore firestore,
            NetworkMonitor networkMonitor,
            WaiterPrefs prefs
    ) {
        this.appContext = context.getApplicationContext();
        this.dao = database.waiterDao();
        this.firestore = firestore;
        this.networkMonitor = networkMonitor;
        this.prefs = prefs;
        this.apiClient = new ApiClient();
        this.printerManager = new RawBtPrinterManager(appContext, dao, prefs);
        this.imageCache = ImageDiskCache.getInstance(appContext);
    }

    public RawBtPrinterManager getPrinterManager() {
        return printerManager;
    }

    public WaiterPrefs getPrefs() {
        return prefs;
    }

    public LiveData<WaiterSessionEntity> observeSession() { return dao.observeSession(); }
    public LiveData<List<MenuCategoryEntity>> observeCategories() { return dao.observeCategories(); }
    public LiveData<List<MenuItemEntity>> observeMenuItems() { return dao.observeAllMenuItems(); }
    public LiveData<List<DiningTableEntity>> observeTables() { return dao.observeTables(); }
    public LiveData<DiningTableEntity> observeTableById(String tableId) { return dao.observeTableById(tableId); }
    public LiveData<List<DineInOrderEntity>> observeDineInOrders() { return dao.observeDineInOrders(); }
    public LiveData<List<PendingWaiterOpEntity>> observePendingOperations() { return dao.observePendingOperations(); }
    public LiveData<Integer> observePendingOpsCount() { return dao.observePendingOpsCount(); }
    public LiveData<List<PrintJobEntity>> observePrintJobs() { return dao.observePrintJobs(); }
    public LiveData<Integer> observePendingPrintCount() { return dao.observePendingPrintCount(); }
    public LiveData<List<SyncHistoryEntity>> observeSyncHistory() { return dao.observeSyncHistory(); }

    public void loadTableAndOrder(String tableId, ActionCallback<TableOrderBundle> callback) {
        ioExecutor.execute(() -> {
            DiningTableEntity table = dao.getTableByIdSync(tableId);
            DineInOrderEntity order = null;
            if (table != null && table.activeOrderId != null && !table.activeOrderId.trim().isEmpty()) {
                order = dao.getOrderByIdSync(table.activeOrderId);
            }
            if (order == null) {
                order = dao.getActiveOrderForTableSync(tableId);
            }
            TableOrderBundle bundle = new TableOrderBundle(table, order, dao.getSessionSync());
            mainHandler.post(() -> callback.onComplete(table != null, table != null ? "Loaded" : "Table not found", bundle));
        });
    }

    public static final class TableOrderBundle {
        public final DiningTableEntity table;
        public final DineInOrderEntity activeOrder;
        public final WaiterSessionEntity session;

        public TableOrderBundle(DiningTableEntity table, DineInOrderEntity activeOrder, WaiterSessionEntity session) {
            this.table = table;
            this.activeOrder = activeOrder;
            this.session = session;
        }
    }

    /**
     * STRICT SECURITY GUARD: Waiter app can NEVER free, close, or release any dining table.
     */
    public void attemptTableReleaseBlocked(String tableId, ActionCallback<Void> callback) {
        ioExecutor.execute(() -> {
            recordHistory("SECURITY_GUARD", "Table release blocked for " + tableId, "INFO",
                    "Waiter role cannot free or close tables. Counter/Admin settles and releases tables.");
            if (callback != null) {
                mainHandler.post(() -> callback.onComplete(false,
                        "Waiters cannot free or close tables. Only Counter / Admin staff can release tables after settlement.", null));
            }
        });
    }

    /**
     * Save a new dine-in order or update/add-on round to an existing table order locally FIRST,
     * immediately trigger offline RawBT KOT printing if enabled, and queue background sync.
     */
    public void saveDineInTableOrderOfflineFirst(
            String tableId,
            int guestCount,
            String spiceLevel,
            String notes,
            JSONArray fullItemsArray,
            JSONArray addedRoundItemsArray,
            boolean isAddOnRound,
            boolean printKotNow,
            ActionCallback<DineInOrderEntity> callback
    ) {
        ioExecutor.execute(() -> {
            try {
                if (fullItemsArray == null || fullItemsArray.length() == 0) {
                    postCallback(callback, false, "Add at least one menu item before saving.", null);
                    return;
                }
                DiningTableEntity table = dao.getTableByIdSync(tableId);
                if (table == null) {
                    postCallback(callback, false, "Dining table not found in local cache.", null);
                    return;
                }
                WaiterSessionEntity session = dao.getSessionSync();
                String waiterName = (session != null && session.displayName != null && !session.displayName.isEmpty())
                        ? session.displayName : "Waiter";
                String waiterEmail = (session != null && session.email != null) ? session.email : "";

                double subtotal = 0;
                for (int i = 0; i < fullItemsArray.length(); i++) {
                    JSONObject it = fullItemsArray.optJSONObject(i);
                    if (it == null) continue;
                    int qty = Math.max(1, it.optInt("quantity", 1));
                    double price = Math.max(0, it.optDouble("price", it.optDouble("unitPricePkr", 0)));
                    double lineTotal = price * qty;
                    it.put("quantity", qty);
                    it.put("price", price);
                    it.put("lineTotal", lineTotal);
                    subtotal += lineTotal;
                }

                long now = System.currentTimeMillis();
                DineInOrderEntity existing = (table.activeOrderId != null && !table.activeOrderId.isEmpty())
                        ? dao.getOrderByIdSync(table.activeOrderId)
                        : dao.getActiveOrderForTableSync(tableId);

                boolean isCreate = (existing == null);
                if (!isCreate && !WaiterPermissions.canWaiterModifyOrder(existing.orderType, existing.tableId, existing.status)) {
                    postCallback(callback, false, "This order is already completed/locked or not a dine-in order.", null);
                    return;
                }

                DineInOrderEntity order = isCreate ? new DineInOrderEntity() : existing;
                if (isCreate) {
                    String localUuid = FormatUtils.newUuid();
                    order.id = "dinein-" + localUuid.substring(0, 12);
                    order.serverOrderId = null;
                    order.idempotencyKey = WaiterTableResolver.buildOrderIdempotencyKey(localUuid);
                    order.orderNumber = FormatUtils.generateWaiterOrderNumber(now);
                    order.orderType = "dine_in";
                    order.channel = "waiter_app";
                    order.tableId = table.id;
                    order.tableLabel = WaiterTableResolver.formatTableLabel(table.tableNumber, table.label);
                    order.status = "pending";
                    order.isServed = false;
                    order.orderRevision = 1;
                    order.createdAtMs = now;
                } else {
                    order.orderRevision = Math.max(1, order.orderRevision) + 1;
                }

                order.guestCount = Math.max(1, guestCount);
                order.serverName = waiterName;
                order.waiterEmail = waiterEmail;
                order.subtotalPkr = subtotal;
                order.totalPkr = subtotal;
                order.itemsJson = fullItemsArray.toString();
                order.spiceLevel = spiceLevel == null || spiceLevel.trim().isEmpty() ? "Medium" : spiceLevel.trim();
                order.notes = notes == null ? "" : notes.trim();
                order.syncState = networkMonitor.checkOnlineNow() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.lastSyncError = null;
                order.updatedAtMs = now;

                boolean hasAddOn = !isCreate && isAddOnRound && addedRoundItemsArray != null && addedRoundItemsArray.length() > 0;
                if (hasAddOn) {
                    order.lastAddOnId = "addon-" + now;
                    order.lastAddOnJson = addedRoundItemsArray.toString();
                    // New add-on round needs kitchen preparation again
                    order.isServed = false;
                }

                // STRICT RULE CHECK: Waiter can ONLY set table to "occupied" with activeOrderId — NEVER free/cleaning
                if (!WaiterPermissions.isTableUpdatePermittedForWaiter(table.status, WaiterTableResolver.TABLE_OCCUPIED, order.id)) {
                    postCallback(callback, false, "Table status update denied by Waiter permission policy.", null);
                    return;
                }

                table.status = WaiterTableResolver.TABLE_OCCUPIED;
                table.activeOrderId = order.id;
                table.guestCount = order.guestCount;
                table.serverName = waiterName;
                table.assignedWaiterEmail = waiterEmail;
                if (table.occupiedSinceMs <= 0) table.occupiedSinceMs = now;
                table.hasLocalPendingChange = true;
                table.localUpdatedAtMs = now;

                dao.upsertOrder(order);
                dao.upsertTable(table);

                String opType = isCreate ? OP_CREATE_DINE_IN_ORDER : (hasAddOn ? OP_ADD_ORDER_ITEMS : OP_UPDATE_ORDER_ITEMS);
                PendingWaiterOpEntity op = new PendingWaiterOpEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = WaiterTableResolver.buildOpIdempotencyKey(opType, order.id, order.orderRevision);
                op.opType = opType;
                op.localOrderId = order.id;
                op.tableId = table.id;
                op.summaryLabel = (isCreate ? "New Order " : (hasAddOn ? "Add-On " : "Update "))
                        + order.tableLabel + " (" + order.orderNumber + ")";

                JSONObject payload = buildOrderSyncPayload(order, table, hasAddOn ? addedRoundItemsArray : null);
                op.payloadJson = payload.toString();
                op.syncState = order.syncState;
                op.retryCount = 0;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                recordHistory(opType, op.summaryLabel, "INFO",
                        networkMonitor.checkOnlineNow() ? "Saved locally & queued for immediate sync." : "Saved offline on device (waiting for internet).");

                if (printKotNow && WaiterPermissions.canPrintKitchenTicket(session == null || session.active)) {
                    String docType = isCreate
                            ? EscPosFormatter.DOC_KITCHEN_TICKET
                            : (hasAddOn ? EscPosFormatter.DOC_KITCHEN_ADDON : EscPosFormatter.DOC_UPDATED_ORDER);
                    EscPosFormatter.WaiterSlipData slip = buildSlipData(
                            order,
                            hasAddOn ? addedRoundItemsArray.toString() : order.itemsJson
                    );
                    order.kitchenPrintCount += 1;
                    order.lastPrintedKitchenRev = order.orderRevision;
                    dao.upsertOrder(order);
                    printerManager.enqueueAndPrint(
                            order.id, order.serverOrderId, order.orderNumber, order.orderRevision,
                            docType, slip, false, null
                    );
                }

                SyncScheduler.enqueueImmediateSync(appContext);
                if (networkMonitor.checkOnlineNow()) {
                    triggerSilentSync();
                }

                postCallback(callback, true,
                        isCreate ? ("Order " + order.orderNumber + " saved for " + order.tableLabel)
                                : (hasAddOn ? "Add-on items saved for " + order.tableLabel : "Order updated for " + order.tableLabel),
                        order);
            } catch (Exception e) {
                postCallback(callback, false, "Could not save order locally: " + e.getMessage(), null);
            }
        });
    }

    /**
     * Marks an active dine-in order as Served (keeps table OCCUPIED — Counter/Admin settles & frees table).
     */
    public void markOrderServedOfflineFirst(String orderId, ActionCallback<DineInOrderEntity> callback) {
        ioExecutor.execute(() -> {
            try {
                DineInOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null) {
                    postCallback(callback, false, "Order not found.", null);
                    return;
                }
                if (!WaiterPermissions.canWaiterModifyOrder(order.orderType, order.tableId, order.status)) {
                    postCallback(callback, false, "Only active dine-in orders can be marked served.", null);
                    return;
                }
                long now = System.currentTimeMillis();
                order.isServed = true;
                order.servedAtMs = now;
                order.orderRevision = Math.max(1, order.orderRevision) + 1;
                order.syncState = networkMonitor.checkOnlineNow() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                WaiterSessionEntity session = dao.getSessionSync();
                JSONObject payload = new JSONObject();
                payload.put("orderId", order.serverOrderId != null ? order.serverOrderId : order.id);
                payload.put("localOrderId", order.id);
                payload.put("isServed", true);
                payload.put("servedAtMs", now);
                payload.put("servedBy", session != null ? session.displayName : "Waiter");
                payload.put("orderRevision", order.orderRevision);

                PendingWaiterOpEntity op = new PendingWaiterOpEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = WaiterTableResolver.buildOpIdempotencyKey(OP_MARK_SERVED, order.id, order.orderRevision);
                op.opType = OP_MARK_SERVED;
                op.localOrderId = order.id;
                op.tableId = order.tableId;
                op.summaryLabel = "Mark Served " + order.tableLabel + " (" + order.orderNumber + ")";
                op.payloadJson = payload.toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                recordHistory(OP_MARK_SERVED, op.summaryLabel, "INFO", "Marked served locally. Table remains occupied for Counter billing.");
                SyncScheduler.enqueueImmediateSync(appContext);
                if (networkMonitor.checkOnlineNow()) triggerSilentSync();
                postCallback(callback, true, order.tableLabel + " marked as Served (Counter settles & frees table).", order);
            } catch (Exception e) {
                postCallback(callback, false, "Failed to mark served: " + e.getMessage(), null);
            }
        });
    }

    public void bumpOrderToKitchenOfflineFirst(String orderId, String note, ActionCallback<DineInOrderEntity> callback) {
        ioExecutor.execute(() -> {
            try {
                DineInOrderEntity order = dao.getOrderByIdSync(orderId);
                if (order == null) {
                    postCallback(callback, false, "Order not found.", null);
                    return;
                }
                long now = System.currentTimeMillis();
                String bumpTag = "[BUMP " + FormatUtils.formatShortTime(now) + (note != null && !note.trim().isEmpty() ? ": " + note.trim() : ": Please prioritize") + "]";
                order.notes = (order.notes == null || order.notes.trim().isEmpty())
                        ? bumpTag : (order.notes.trim() + " | " + bumpTag);
                order.orderRevision = Math.max(1, order.orderRevision) + 1;
                order.syncState = networkMonitor.checkOnlineNow() ? "WAITING_SYNC" : "SAVED_LOCAL";
                order.updatedAtMs = now;
                dao.upsertOrder(order);

                JSONObject payload = new JSONObject();
                payload.put("orderId", order.serverOrderId != null ? order.serverOrderId : order.id);
                payload.put("localOrderId", order.id);
                payload.put("notes", order.notes);
                payload.put("orderRevision", order.orderRevision);

                PendingWaiterOpEntity op = new PendingWaiterOpEntity();
                op.operationId = FormatUtils.newUuid();
                op.idempotencyKey = WaiterTableResolver.buildOpIdempotencyKey(OP_BUMP_ORDER, order.id, order.orderRevision);
                op.opType = OP_BUMP_ORDER;
                op.localOrderId = order.id;
                op.tableId = order.tableId;
                op.summaryLabel = "Bump Kitchen " + order.tableLabel + " (" + order.orderNumber + ")";
                op.payloadJson = payload.toString();
                op.syncState = order.syncState;
                op.createdAtMs = now;
                op.updatedAtMs = now;
                dao.upsertPendingOperation(op);

                SyncScheduler.enqueueImmediateSync(appContext);
                if (networkMonitor.checkOnlineNow()) triggerSilentSync();
                postCallback(callback, true, "Kitchen priority bump queued for " + order.tableLabel, order);
            } catch (Exception e) {
                postCallback(callback, false, "Could not bump order: " + e.getMessage(), null);
            }
        });
    }

    public void printOrderTicketOrBill(
            DineInOrderEntity order,
            String documentType,
            boolean isReprint,
            RawBtPrinterManager.PrintCallback callback
    ) {
        ioExecutor.execute(() -> {
            WaiterSessionEntity session = dao.getSessionSync();
            boolean sessionActive = session == null || session.active;
            if (EscPosFormatter.DOC_TABLE_BILL.equals(documentType)) {
                boolean allowed = WaiterPermissions.canPrintTableBill(sessionActive, session != null && session.canPrintBills);
                if (!allowed) {
                    if (callback != null) {
                        mainHandler.post(() -> callback.onResult(false, RawBtPrinterManager.STATUS_FAILED,
                                "Table bill printing requires Counter/Bill permission. Use Kitchen Ticket (KOT) instead.", null));
                    }
                    return;
                }
                order.billPrintCount += 1;
            } else {
                order.kitchenPrintCount += 1;
                order.lastPrintedKitchenRev = order.orderRevision;
            }
            dao.upsertOrder(order);

            String itemsSource = EscPosFormatter.DOC_KITCHEN_ADDON.equals(documentType)
                    && order.lastAddOnJson != null && !order.lastAddOnJson.trim().isEmpty()
                    ? order.lastAddOnJson : order.itemsJson;
            EscPosFormatter.WaiterSlipData slip = buildSlipData(order, itemsSource);
            printerManager.enqueueAndPrint(
                    order.id, order.serverOrderId, order.orderNumber, order.orderRevision,
                    documentType, slip, isReprint, callback
            );
        });
    }

    public void triggerSilentSync() {
        ioExecutor.execute(this::runFullSyncBlocking);
    }

    public boolean runFullSyncBlocking() {
        if (!networkMonitor.checkOnlineNow()) return false;
        if (!syncInFlight.compareAndSet(false, true)) return true;
        try {
            boolean opsOk = flushPendingOperationsBlocking();
            pullCategoriesAndMenuBlocking();
            pullDiningTablesAndDetectConflictsBlocking();
            pullActiveDineInOrdersBlocking();
            writeDeviceHeartbeatBlocking();
            prefs.setLastSyncAtMs(System.currentTimeMillis());
            dao.pruneOldSyncedOperations(System.currentTimeMillis() - 7L * 24L * 3600L * 1000L);
            return opsOk;
        } finally {
            syncInFlight.set(false);
        }
    }

    private boolean flushPendingOperationsBlocking() {
        List<PendingWaiterOpEntity> ops = dao.getSyncableOperationsSync();
        boolean allOk = true;
        long now = System.currentTimeMillis();

        for (PendingWaiterOpEntity op : ops) {
            if (op.nextRetryAtMs > now && op.retryCount > 0) continue;
            dao.updatePendingOperationStatus(op.operationId, "SYNCING", null, op.retryCount, 0L, now);
            try {
                boolean synced = dispatchSingleOperationBlocking(op);
                if (synced) {
                    dao.updatePendingOperationStatus(op.operationId, "SYNCED", null, op.retryCount, 0L, System.currentTimeMillis());
                    DineInOrderEntity order = dao.getOrderByIdSync(op.localOrderId);
                    if (order != null && !"CONFLICT".equals(order.syncState)) {
                        order.syncState = "SYNCED";
                        order.lastSyncError = null;
                        dao.upsertOrder(order);
                    }
                    DiningTableEntity tbl = op.tableId != null ? dao.getTableByIdSync(op.tableId) : null;
                    if (tbl != null) {
                        tbl.hasLocalPendingChange = false;
                        dao.upsertTable(tbl);
                    }
                    recordHistory(op.opType, op.summaryLabel, "SYNCED", "Synchronized with backend.");
                } else {
                    allOk = false;
                }
            } catch (Exception e) {
                allOk = false;
                int nextRetry = op.retryCount + 1;
                long backoffMs = Math.min(300_000L, (long) Math.pow(2, Math.min(nextRetry, 6)) * 3000L);
                dao.updatePendingOperationStatus(
                        op.operationId, "FAILED", e.getMessage(), nextRetry,
                        System.currentTimeMillis() + backoffMs, System.currentTimeMillis()
                );
                recordHistory(op.opType, op.summaryLabel, "FAILED", e.getMessage());
            }
        }
        return allOk;
    }

    private boolean dispatchSingleOperationBlocking(PendingWaiterOpEntity op) throws Exception {
        JSONObject payload = new JSONObject(op.payloadJson == null ? "{}" : op.payloadJson);
        String targetOrderId = payload.optString("orderId", op.localOrderId);

        if (OP_CREATE_DINE_IN_ORDER.equals(op.opType)) {
            // Check remote table first for multi-device offline conflict before overwriting
            if (firestore != null && op.tableId != null && !op.tableId.isEmpty()) {
                DocumentSnapshot remoteTbl = Tasks.await(
                        firestore.collection("tables").document(op.tableId).get(), 10, TimeUnit.SECONDS
                );
                if (remoteTbl != null && remoteTbl.exists()) {
                    String remoteOrderId = remoteTbl.getString("activeOrderId");
                    long remoteUpdated = readMillis(remoteTbl, "updatedAt");
                    WaiterTableResolver.ConflictCheck conflict = WaiterTableResolver.detectOfflineTableConflict(
                            op.localOrderId, true, op.createdAtMs, remoteOrderId, remoteUpdated
                    );
                    if (conflict.hasConflict) {
                        // Preserve BOTH orders — upload Waiter order as separate SQL record and flag table conflict for Counter/Admin
                        DineInOrderEntity localOrder = dao.getOrderByIdSync(op.localOrderId);
                        if (localOrder != null) {
                            localOrder.hasConflict = true;
                            localOrder.syncState = "CONFLICT";
                            localOrder.conflictDetails = conflict.reason;
                            dao.upsertOrder(localOrder);
                        }
                        DiningTableEntity localTbl = dao.getTableByIdSync(op.tableId);
                        if (localTbl != null) {
                            localTbl.hasConflict = true;
                            localTbl.conflictMessage = conflict.reason;
                            dao.upsertTable(localTbl);
                        }
                        payload.put("notes", payload.optString("notes", "") + " [OFFLINE TABLE CONFLICT: " + conflict.reason + "]");
                        apiClient.post("/api/sql/orders", payload);
                        dao.updatePendingOperationStatus(op.operationId, "CONFLICT", conflict.reason, op.retryCount + 1, 0L, System.currentTimeMillis());
                        recordHistory("CONFLICT", op.summaryLabel, "CONFLICT", conflict.reason);
                        return false;
                    }
                }
            }

            ApiClient.ApiResult res = apiClient.post("/api/sql/orders", payload);
            if (!res.ok) {
                throw new Exception(res.errorMessage != null ? res.errorMessage : "SQL order create failed");
            }
            if (firestore != null && op.tableId != null && !op.tableId.isEmpty()) {
                // Strictly set table OCCUPIED — Waiter NEVER frees/closes tables
                Map<String, Object> tblPatch = new HashMap<>();
                tblPatch.put("status", WaiterTableResolver.TABLE_OCCUPIED);
                tblPatch.put("activeOrderId", targetOrderId);
                tblPatch.put("guestCount", payload.optInt("guestCount", 2));
                tblPatch.put("serverName", payload.optString("serverName", "Waiter"));
                tblPatch.put("updatedAt", System.currentTimeMillis());
                Tasks.await(firestore.collection("tables").document(op.tableId).set(tblPatch, SetOptions.merge()), 10, TimeUnit.SECONDS);
            }
            return true;
        }

        if (OP_ADD_ORDER_ITEMS.equals(op.opType) || OP_UPDATE_ORDER_ITEMS.equals(op.opType)
                || OP_MARK_SERVED.equals(op.opType) || OP_BUMP_ORDER.equals(op.opType)) {
            ApiClient.ApiResult res = apiClient.patch("/api/sql/orders/" + targetOrderId, payload);
            if (!res.ok) {
                // Fallback to upsert POST if order was not yet on SQL server
                ApiClient.ApiResult fallback = apiClient.post("/api/sql/orders", payload);
                if (!fallback.ok) {
                    throw new Exception(res.errorMessage != null ? res.errorMessage : "Order update sync failed");
                }
            }
            return true;
        }

        return true;
    }

    private void pullCategoriesAndMenuBlocking() {
        if (firestore == null) return;
        long now = System.currentTimeMillis();
        Map<String, String> catNames = new HashMap<>();

        // 1. Fetch menuCategories (matches firestore.rules /menuCategories; isolated so errors never block menuItems)
        try {
            QuerySnapshot catSnap = Tasks.await(firestore.collection("menuCategories").get(), 12, TimeUnit.SECONDS);
            List<MenuCategoryEntity> cats = new ArrayList<>();
            for (QueryDocumentSnapshot doc : catSnap) {
                MenuCategoryEntity c = new MenuCategoryEntity();
                c.id = doc.getId();
                c.name = safeString(doc.getString("name"), doc.getId());
                c.description = safeString(doc.getString("description"), "");
                c.sortOrder = readInt(doc, "sortOrder", 0);
                Boolean act = doc.getBoolean("active");
                c.active = act == null || act;
                c.updatedAtMs = now;
                cats.add(c);
                catNames.put(c.id, c.name);
            }
            if (!cats.isEmpty()) dao.upsertCategories(cats);
        } catch (Exception e) {
            recordHistory("MENU_SYNC", "Categories sync failed", "ERROR",
                    e.getMessage() != null ? e.getMessage() : "Unable to fetch menuCategories");
        }

        // 2. Fetch menuItems independently so dishes always load even if categories had a transient issue
        try {
            QuerySnapshot itemSnap = Tasks.await(firestore.collection("menuItems").get(), 15, TimeUnit.SECONDS);
            List<MenuItemEntity> items = new ArrayList<>();
            for (QueryDocumentSnapshot doc : itemSnap) {
                MenuItemEntity prev = dao.getMenuItemByIdSync(doc.getId());
                MenuItemEntity m = new MenuItemEntity();
                m.id = doc.getId();
                m.categoryId = safeString(doc.getString("categoryId"), "");
                String rawCatName = safeString(doc.getString("categoryName"),
                        safeString(doc.getString("category"),
                                safeString(doc.getString("primaryCategory"), "")));
                m.categoryName = !rawCatName.isEmpty()
                        ? rawCatName
                        : catNames.getOrDefault(m.categoryId, "Menu");
                if (m.categoryId.isEmpty() && !m.categoryName.isEmpty()) {
                    m.categoryId = m.categoryName;
                }
                m.name = safeString(doc.getString("name"), "Dish");
                m.description = safeString(doc.getString("description"), "");
                double pricePkr = readDouble(doc, "pricePkr", -1);
                if (pricePkr < 0) pricePkr = readDouble(doc, "price", 0);
                m.pricePkr = Math.max(0, pricePkr);
                m.variantsJson = extractVariantsJson(doc, m.pricePkr);
                m.department = safeString(doc.getString("department"), "kitchen");
                m.imageUrl = safeString(doc.getString("imageUrl"), safeString(doc.getString("image"), ""));
                m.localImagePath = prev != null ? prev.localImagePath : null;
                Boolean avail = doc.getBoolean("available");
                Boolean inStock = doc.getBoolean("inStock");
                m.available = (avail == null || avail) && (inStock == null || inStock);
                m.sortOrder = readInt(doc, "sortOrder", 0);
                m.updatedAtMs = now;
                items.add(m);
            }
            if (!items.isEmpty()) {
                dao.upsertMenuItems(items);
                // Cache menu images to persistent disk in background for offline dining menu
                ioExecutor.execute(() -> {
                    for (MenuItemEntity item : items) {
                        if (item.imageUrl != null && !item.imageUrl.isEmpty()) {
                            String saved = imageCache.downloadToDiskSync(item.imageUrl);
                            if (saved != null) {
                                dao.updateMenuItemLocalImagePath(item.id, saved);
                            }
                        }
                    }
                });
            }
        } catch (Exception e) {
            recordHistory("MENU_SYNC", "Menu items sync failed", "ERROR",
                    e.getMessage() != null ? e.getMessage() : "Unable to fetch menuItems");
        }
    }

    private void pullDiningTablesAndDetectConflictsBlocking() {
        if (firestore == null) return;
        try {
            QuerySnapshot snap = Tasks.await(firestore.collection("tables").get(), 12, TimeUnit.SECONDS);
            List<DiningTableEntity> merged = new ArrayList<>();
            long now = System.currentTimeMillis();
            for (QueryDocumentSnapshot doc : snap) {
                DiningTableEntity local = dao.getTableByIdSync(doc.getId());
                DiningTableEntity t = new DiningTableEntity();
                t.id = doc.getId();
                int numVal = readInt(doc, "tableNumber", -1);
                if (numVal < 0) numVal = readInt(doc, "number", -1);
                t.tableNumber = numVal > 0 ? numVal : parseLeadingInt(doc.getId());
                t.label = safeString(doc.getString("label"), safeString(doc.getString("name"), "Table " + t.tableNumber));
                t.floorId = safeString(doc.getString("floorId"), "main");
                t.floorName = safeString(doc.getString("floorName"), safeString(doc.getString("section"), "Main Hall"));
                int seatsVal = readInt(doc, "seats", -1);
                if (seatsVal <= 0) seatsVal = readInt(doc, "capacity", 4);
                t.seats = seatsVal > 0 ? seatsVal : 4;
                String remoteStatus = safeString(doc.getString("status"), WaiterTableResolver.TABLE_FREE).toLowerCase(Locale.US);
                String remoteActiveOrder = safeString(doc.getString("activeOrderId"), "");
                long remoteUpdated = readMillis(doc, "updatedAt");

                if (local != null && local.hasLocalPendingChange) {
                    WaiterTableResolver.ConflictCheck chk = WaiterTableResolver.detectOfflineTableConflict(
                            local.activeOrderId, true, local.localUpdatedAtMs, remoteActiveOrder, remoteUpdated
                    );
                    t.status = local.status;
                    t.activeOrderId = local.activeOrderId;
                    t.guestCount = local.guestCount;
                    t.serverName = local.serverName;
                    t.assignedWaiterEmail = local.assignedWaiterEmail;
                    t.occupiedSinceMs = local.occupiedSinceMs;
                    t.hasLocalPendingChange = true;
                    t.hasConflict = chk.hasConflict || local.hasConflict;
                    t.conflictMessage = chk.hasConflict ? chk.reason : local.conflictMessage;
                    t.localUpdatedAtMs = local.localUpdatedAtMs;
                    t.serverUpdatedAtMs = remoteUpdated;
                } else {
                    t.status = remoteStatus;
                    t.activeOrderId = remoteActiveOrder;
                    t.guestCount = Math.max(0, readInt(doc, "guestCount", 0));
                    t.serverName = safeString(doc.getString("serverName"), "");
                    t.assignedWaiterEmail = safeString(doc.getString("assignedWaiterEmail"), "");
                    t.occupiedSinceMs = readMillis(doc, "occupiedSince");
                    t.hasLocalPendingChange = false;
                    t.hasConflict = false;
                    t.conflictMessage = null;
                    t.serverUpdatedAtMs = remoteUpdated;
                    t.localUpdatedAtMs = now;
                }
                merged.add(t);
            }
            if (!merged.isEmpty()) dao.upsertTables(merged);
        } catch (Exception e) {
            recordHistory("TABLE_SYNC", "Tables sync failed", "ERROR",
                    e.getMessage() != null ? e.getMessage() : "Unable to fetch tables");
        }
    }

    private void pullActiveDineInOrdersBlocking() {
        try {
            ApiClient.ApiResult res = apiClient.get("/api/sql/orders?limit=100");
            if (!res.ok || res.jsonArray == null) return;
            List<DineInOrderEntity> list = new ArrayList<>();
            for (int i = 0; i < res.jsonArray.length(); i++) {
                JSONObject obj = res.jsonArray.optJSONObject(i);
                if (obj == null) continue;
                String orderType = obj.optString("orderType", obj.optString("order_type", ""));
                String tableId = obj.optString("tableId", obj.optString("table_id", ""));
                // Strictly filter ONLY dine-in orders for Waiter portal (never delivery/takeaway/online)
                if (!"dine_in".equalsIgnoreCase(orderType) && !"dine-in".equalsIgnoreCase(orderType) && tableId.isEmpty()) {
                    continue;
                }
                String id = obj.optString("id", obj.optString("orderId", ""));
                if (id.isEmpty()) continue;

                DineInOrderEntity local = dao.getOrderByIdSync(id);
                if (local != null && ("SAVED_LOCAL".equals(local.syncState) || "WAITING_SYNC".equals(local.syncState) || "CONFLICT".equals(local.syncState))) {
                    continue; // Preserve unsynced local edits
                }

                DineInOrderEntity e = local != null ? local : new DineInOrderEntity();
                e.id = id;
                e.serverOrderId = id;
                e.idempotencyKey = obj.optString("idempotencyKey", "srv-" + id);
                e.orderNumber = obj.optString("orderNumber", obj.optString("order_number", id));
                e.orderType = "dine_in";
                e.channel = obj.optString("channel", "waiter_app");
                e.tableId = tableId;
                e.tableLabel = obj.optString("tableLabel", obj.optString("table_label", tableId));
                e.guestCount = Math.max(1, obj.optInt("guestCount", 2));
                e.serverName = obj.optString("serverName", obj.optString("waiterName", "Waiter"));
                e.waiterEmail = obj.optString("waiterEmail", "");
                e.status = obj.optString("status", "pending").toLowerCase(Locale.US);
                e.isServed = obj.optBoolean("isServed", "delivered".equalsIgnoreCase(e.status) || "completed".equalsIgnoreCase(e.status));
                e.subtotalPkr = obj.optDouble("subtotalPkr", obj.optDouble("totalPkr", 0));
                e.totalPkr = obj.optDouble("totalPkr", e.subtotalPkr);
                JSONArray items = obj.optJSONArray("items");
                if (items != null) e.itemsJson = items.toString();
                else if (e.itemsJson == null) e.itemsJson = "[]";
                e.orderRevision = Math.max(1, obj.optInt("orderRevision", 1));
                e.spiceLevel = obj.optString("spiceLevel", "Medium");
                e.notes = obj.optString("notes", "");
                e.syncState = "SYNCED";
                e.createdAtMs = obj.optLong("createdAtMs", System.currentTimeMillis());
                e.updatedAtMs = obj.optLong("updatedAtMs", System.currentTimeMillis());
                list.add(e);
            }
            if (!list.isEmpty()) dao.upsertOrders(list);
        } catch (Exception ignored) {
        }
    }

    private void writeDeviceHeartbeatBlocking() {
        if (firestore == null) return;
        try {
            WaiterSessionEntity session = dao.getSessionSync();
            if (session == null || !session.active) return;
            Map<String, Object> hb = new HashMap<>();
            hb.put("deviceId", prefs.getDeviceId());
            hb.put("portal", "waiter");
            hb.put("platform", "android_native_java");
            hb.put("staffEmail", session.email);
            hb.put("staffName", session.displayName);
            hb.put("pendingOpsCount", dao.getPendingOpsCountSync());
            hb.put("lastSyncedAtMs", System.currentTimeMillis());
            Tasks.await(
                    firestore.collection("deviceSyncState").document(prefs.getDeviceId()).set(hb, SetOptions.merge()),
                    8, TimeUnit.SECONDS
            );
        } catch (Exception ignored) {
        }
    }

    private JSONObject buildOrderSyncPayload(DineInOrderEntity order, DiningTableEntity table, JSONArray addOnItems) throws Exception {
        JSONObject p = new JSONObject();
        p.put("id", order.serverOrderId != null ? order.serverOrderId : order.id);
        p.put("orderId", order.serverOrderId != null ? order.serverOrderId : order.id);
        p.put("idempotencyKey", order.idempotencyKey);
        p.put("orderNumber", order.orderNumber);
        p.put("orderType", "dine_in");
        p.put("channel", "waiter_app");
        p.put("tableId", table.id);
        p.put("tableLabel", order.tableLabel);
        p.put("guestCount", order.guestCount);
        p.put("serverName", order.serverName);
        p.put("waiterEmail", order.waiterEmail);
        p.put("status", order.status);
        p.put("isServed", order.isServed);
        p.put("subtotalPkr", order.subtotalPkr);
        p.put("totalPkr", order.totalPkr);
        p.put("paidPkr", 0);
        p.put("paymentStatus", "unpaid");
        p.put("items", new JSONArray(order.itemsJson == null ? "[]" : order.itemsJson));
        if (addOnItems != null) {
            p.put("lastAddOnId", order.lastAddOnId);
            p.put("lastAddOnItems", addOnItems);
        }
        p.put("orderRevision", order.orderRevision);
        p.put("spiceLevel", order.spiceLevel);
        p.put("notes", order.notes);
        p.put("createdAtMs", order.createdAtMs);
        p.put("updatedAtMs", order.updatedAtMs);
        return p;
    }

    private EscPosFormatter.WaiterSlipData buildSlipData(DineInOrderEntity order, String itemsJson) {
        EscPosFormatter.WaiterSlipData slip = new EscPosFormatter.WaiterSlipData();
        slip.orderNumber = order.orderNumber;
        slip.tableLabel = order.tableLabel;
        slip.guestCount = order.guestCount;
        slip.waiterName = order.serverName;
        slip.spiceLevel = order.spiceLevel;
        slip.notes = order.notes;
        slip.formattedTime = FormatUtils.formatDateTime(System.currentTimeMillis());
        slip.orderRevision = order.orderRevision;
        slip.subtotalPkr = order.subtotalPkr;
        slip.totalPkr = order.totalPkr;
        slip.itemsJson = itemsJson == null ? "[]" : itemsJson;
        return slip;
    }

    private void recordHistory(String opType, String summary, String status, String detail) {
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

    private static String extractVariantsJson(QueryDocumentSnapshot doc, double basePricePkr) {
        try {
            JSONArray arr = new JSONArray();
            Object raw = doc.get("variants");
            if (raw == null) raw = doc.get("sizes");
            if (raw == null) raw = doc.get("options");
            if (raw == null) raw = doc.get("modifiers");

            if (raw instanceof List) {
                for (Object o : (List<?>) raw) {
                    if (o instanceof Map) {
                        Map<?, ?> m = (Map<?, ?>) o;
                        Object lblObj = m.containsKey("label") ? m.get("label") : m.get("name");
                        String lbl = lblObj != null ? String.valueOf(lblObj).trim() : "";
                        if (lbl.isEmpty() || "null".equalsIgnoreCase(lbl)) continue;
                        Object idObj = m.containsKey("id") && m.get("id") != null ? m.get("id") : lbl;
                        double pVal = parseNumberObj(m.containsKey("pricePkr") ? m.get("pricePkr") : m.get("price"), -1);
                        if (pVal < 0) {
                            double delta = parseNumberObj(m.get("priceDeltaPkr"), 0);
                            pVal = Math.max(0, basePricePkr + delta);
                        }
                        JSONObject obj = new JSONObject();
                        obj.put("id", String.valueOf(idObj));
                        obj.put("label", lbl);
                        obj.put("pricePkr", pVal);
                        arr.put(obj);
                    }
                }
            } else if (raw instanceof Map) {
                // Admin Android app may persist variants as Map<String, Number> e.g. {"Half": 1200, "Full": 2200}
                for (Map.Entry<?, ?> entry : ((Map<?, ?>) raw).entrySet()) {
                    if (entry.getKey() == null) continue;
                    String lbl = String.valueOf(entry.getKey()).trim();
                    double pVal = parseNumberObj(entry.getValue(), -1);
                    if (!lbl.isEmpty() && pVal >= 0) {
                        JSONObject obj = new JSONObject();
                        obj.put("id", lbl.toLowerCase(Locale.US));
                        obj.put("label", lbl);
                        obj.put("pricePkr", pVal);
                        arr.put(obj);
                    }
                }
            }

            if (arr.length() == 0) {
                double half = readDouble(doc, "halfPrice", 0);
                double full = readDouble(doc, "fullPrice", 0);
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
            return arr.toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    private static String safeString(String v, String fallback) {
        return (v != null && !v.trim().isEmpty()) ? v.trim() : fallback;
    }

    private static int readInt(DocumentSnapshot doc, String field, int fallback) {
        Object val = doc.get(field);
        if (val instanceof Number) return ((Number) val).intValue();
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (!s.isEmpty()) {
                try {
                    return (int) Math.round(Double.parseDouble(s));
                } catch (Exception ignored) {
                    int parsed = parseLeadingInt(s);
                    if (parsed > 0) return parsed;
                }
            }
        }
        return fallback;
    }

    private static double readDouble(DocumentSnapshot doc, String field, double fallback) {
        return parseNumberObj(doc.get(field), fallback);
    }

    private static double parseNumberObj(Object val, double fallback) {
        if (val instanceof Number) return ((Number) val).doubleValue();
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (!s.isEmpty()) {
                try {
                    return Double.parseDouble(s);
                } catch (Exception ignored) {
                }
            }
        }
        return fallback;
    }

    private static long readMillis(DocumentSnapshot doc, String field) {
        Object val = doc.get(field);
        if (val instanceof Number) return ((Number) val).longValue();
        if (val instanceof com.google.firebase.Timestamp) {
            return ((com.google.firebase.Timestamp) val).toDate().getTime();
        }
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (s.isEmpty()) return 0L;
            try {
                return Long.parseLong(s);
            } catch (Exception ignored) {
            }
            String[] patterns = {
                    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                    "yyyy-MM-dd'T'HH:mm:ss'Z'",
                    "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
                    "yyyy-MM-dd'T'HH:mm:ssXXX"
            };
            for (String p : patterns) {
                try {
                    java.text.SimpleDateFormat sdf = new java.text.SimpleDateFormat(p, Locale.US);
                    sdf.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                    java.util.Date parsed = sdf.parse(s);
                    if (parsed != null) return parsed.getTime();
                } catch (Exception ignored) {
                }
            }
        }
        return 0L;
    }

    private static int parseLeadingInt(String s) {
        if (s == null) return 0;
        String digits = s.replaceAll("[^0-9]", "");
        try {
            return digits.isEmpty() ? 0 : Integer.parseInt(digits);
        } catch (Exception e) {
            return 0;
        }
    }

    private <T> void postCallback(ActionCallback<T> cb, boolean ok, String msg, T data) {
        if (cb != null) mainHandler.post(() -> cb.onComplete(ok, msg, data));
    }
}
