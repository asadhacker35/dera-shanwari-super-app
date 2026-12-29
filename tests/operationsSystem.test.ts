import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSafeRiderAssignmentPushPayload,
  canCounterCompleteOrderDirectly,
  canRoleConfirmCodHandover,
  canRoleDeleteOrder,
  canRoleFreeTable,
  canRoleResolveBumpException,
  canRoleViewAccounting,
  evaluateCodHandover,
  getLocationFreshness,
  isAwaitingCodCashHandover,
  isCodOrder,
  isOrderReadOnlyForStaff,
  isOrderVisibleInCounterActiveBoard,
  isRiderAuthorizedForCustomerDetails,
  isValidCounterTransition,
  isValidStaffEmailFormat,
  isVerifiedOnlinePaid,
  normalizeAuthorizedEmailKey,
  resolveCounterBoardStage,
  resolveCounterSixQueue,
  resolveOperationalState,
  resolveOrderDisplayStatusLabel,
  resolvePaymentLifecycleState,
} from '../src/lib/orderStateMachine';
import {
  buildEscPosBase64,
  checkRawBtAvailability,
  dispatchRawBtPrint,
  dispatchRawBtTestPrint,
  formatCustomerKhataStatementText,
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
  getPrintSignature,
} from '../src/lib/rawbtPrint';
import {buildLegacyOrderMigrationPlan} from '../src/lib/legacyMigration';
import {
  computeBackoffDelayMs,
  generateIdempotentOrderId,
} from '../src/lib/offlineOutbox';
import {
  attachFirestoreDocIdentity,
  buildOrderStageTransitionPatch,
  resolveOrderDocId,
  validateOrderStatusTransition,
} from '../src/lib/orderDocumentRef';
import type {CustomerRecord, KhataTransaction, OrderRecord, RestaurantSettings, RiderAssignment} from '../src/types';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_test_1',
    orderNumber: 'DS-1001',
    channel: 'counter_app',
    orderType: 'delivery',
    status: 'preparing',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    items: [
      {
        lineId: 'l1',
        itemId: 'm1',
        name: 'Chicken Karahi Full',
        quantity: 1,
        unitPricePkr: 2400,
        lineTotalPkr: 2400,
      },
    ],
    subtotalPkr: 2400,
    taxPkr: 0,
    deliveryFeePkr: 150,
    discountPkr: 0,
    extraChargesPkr: 0,
    totalPkr: 2550,
    paidPkr: 0,
    customerName: 'Ali Khan',
    customerPhone: '03001234567',
    deliveryAddress: 'House 42, Street 7, F-10/3 Islamabad',
    createdAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
  };
}

const sampleSettings = {
  id: 'default',
  name: 'Dera Shanwari Restaurant & Fast Food',
  phone: '0300-0000000',
  address: 'Main Boulevard, Rawalpindi',
  prepTargetMinutes: 20,
  alarmSoundEnabled: true,
  printerPaperWidth: '80mm',
  autoPrintCustomerReceipt: false,
  autoPrintKitchenTicket: true,
  officialWhatsApp: '923000000000',
  riderCanAcceptDecline: true,
  receiptFooter: 'Thank you for dining with Dera Shanwari!',
} as unknown as RestaurantSettings;

// 1. Order State Machine & Counter Active Board Visibility
test('Counter active board hides completed orders and shows preparing orders', () => {
  const prepOrder = makeOrder({status: 'preparing', operationalState: 'PREPARING'});
  assert.equal(isOrderVisibleInCounterActiveBoard(prepOrder), true);

  const completedOrder = makeOrder({
    status: 'completed',
    operationalState: 'COMPLETED',
    paymentStatus: 'paid',
    paymentState: 'PAID_COMPLETE',
  });
  assert.equal(isOrderVisibleInCounterActiveBoard(completedOrder), false);
});

test('COD delivered order stays visible in Counter COD handover until Counter confirms cash', () => {
  const codDelivered = makeOrder({
    orderType: 'delivery',
    status: 'delivered',
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    codCollectionStatus: 'collected_by_rider',
    operationalState: 'DELIVERED_PENDING_HANDOVER',
  });
  assert.equal(isCodOrder(codDelivered), true);
  assert.equal(isAwaitingCodCashHandover(codDelivered), true);
  assert.equal(isOrderVisibleInCounterActiveBoard(codDelivered), true);
  assert.equal(resolvePaymentLifecycleState(codDelivered), 'COD_COLLECTED_BY_RIDER');

  const codSettled = makeOrder({
    ...codDelivered,
    status: 'completed',
    paymentStatus: 'paid',
    codCollectionStatus: 'received_at_counter',
    operationalState: 'COMPLETED',
    paymentState: 'COD_HANDED_TO_COUNTER',
  });
  assert.equal(isAwaitingCodCashHandover(codSettled), false);
  assert.equal(isOrderVisibleInCounterActiveBoard(codSettled), false);
});

test('BUMP / INCOMPLETE order disappears from Counter Active Board and stays flagged for Admin', () => {
  const bumped = makeOrder({
    status: 'preparing',
    bumpedIncomplete: true,
    bumpedAt: '2026-12-14T10:05:00.000Z',
    incompleteReason: 'customer_walked_out',
    operationalState: 'BUMPED_INCOMPLETE',
  });
  assert.equal(resolveOperationalState(bumped), 'BUMPED_INCOMPLETE');
  assert.equal(isOrderVisibleInCounterActiveBoard(bumped), false);
  assert.equal(isValidCounterTransition('PREPARING', 'BUMPED_INCOMPLETE'), true);
  assert.equal(isValidCounterTransition('COMPLETED', 'BUMPED_INCOMPLETE'), false);
});

// 2. Online Paid vs COD & Rider Privacy Gate
test('Online-paid verified order is never treated as COD and skips cash collection', () => {
  const onlineOrder = makeOrder({
    orderType: 'delivery',
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'paid',
    paymentVerificationStatus: 'verified',
    status: 'delivered',
  });
  assert.equal(isVerifiedOnlinePaid(onlineOrder), true);
  assert.equal(isCodOrder(onlineOrder), false);
  assert.equal(isAwaitingCodCashHandover(onlineOrder), false);
  assert.equal(resolvePaymentLifecycleState(onlineOrder), 'ONLINE_PAID_VERIFIED');
  assert.equal(resolveOperationalState(onlineOrder), 'COMPLETED');
});

test('Rider cannot see customer phone/address until assignment is accepted', () => {
  assert.equal(isRiderAuthorizedForCustomerDetails('assigned'), false);
  assert.equal(isRiderAuthorizedForCustomerDetails('declined'), false);
  assert.equal(isRiderAuthorizedForCustomerDetails('failed'), false);
  assert.equal(isRiderAuthorizedForCustomerDetails('accepted'), true);
  assert.equal(isRiderAuthorizedForCustomerDetails('arrived_restaurant'), true);
  assert.equal(isRiderAuthorizedForCustomerDetails('picked_up'), true);
  assert.equal(isRiderAuthorizedForCustomerDetails('arrived_customer'), true);
  assert.equal(isRiderAuthorizedForCustomerDetails('delivered'), true);
});

// 3. COD Cash Handover Reconciliation
test('evaluateCodHandover distinguishes exact match from shortage discrepancy', () => {
  const exact = evaluateCodHandover({expectedPkr: 2550, counterReceivedPkr: 2550});
  assert.equal(exact.hasDiscrepancy, false);
  assert.equal(exact.discrepancyPkr, 0);
  assert.equal(exact.shortagePkr, 0);
  assert.equal(exact.cashHandoverStatus, 'received_at_counter');
  assert.equal(exact.operationalState, 'COMPLETED');
  assert.equal(exact.paymentState, 'COD_HANDED_TO_COUNTER');

  const short = evaluateCodHandover({expectedPkr: 2550, counterReceivedPkr: 2000});
  assert.equal(short.hasDiscrepancy, true);
  assert.equal(short.discrepancyPkr, 550);
  assert.equal(short.cashHandoverStatus, 'disputed');
  assert.equal(short.paymentState, 'PAYMENT_ISSUE');
  assert.equal(short.legacyPaymentStatus, 'partial');
});

// 4. Role Capability Guards + Static firestore.rules Security Audit
test('Role capability matrix strictly separates Owner, Counter, Waiter, Rider, and Customer', () => {
  // Table release: Counter + Admin yes, Waiter/Rider/Customer NO
  assert.equal(canRoleFreeTable('owner'), true);
  assert.equal(canRoleFreeTable('counter'), true);
  assert.equal(canRoleFreeTable('waiter'), false);
  assert.equal(canRoleFreeTable('rider'), false);
  assert.equal(canRoleFreeTable('customer'), false);

  // Accounting & Delete: Admin/Owner ONLY — strictly blocked for Counter & Waiter
  assert.equal(canRoleViewAccounting('owner'), true);
  assert.equal(canRoleViewAccounting('counter'), false);
  assert.equal(canRoleViewAccounting('waiter'), false);
  assert.equal(canRoleDeleteOrder('owner'), true);
  assert.equal(canRoleDeleteOrder('counter'), false);
  assert.equal(canRoleDeleteOrder('waiter'), false);

  // COD handover: Counter + Admin yes, Waiter/Rider NO
  assert.equal(canRoleConfirmCodHandover('counter'), true);
  assert.equal(canRoleConfirmCodHandover('rider'), false);
  assert.equal(canRoleConfirmCodHandover('waiter'), false);

  // BUMP exception resolution: Owner/Manager ONLY
  assert.equal(canRoleResolveBumpException('owner'), true);
  assert.equal(canRoleResolveBumpException('counter'), false);
});

test('Deployed firestore.rules enforces server-side Waiter, Counter, and Rider restrictions', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /function isCounter\(\)/);
  assert.match(rules, /match \/orders\/\{orderId\}[\s\S]*?allow delete:\s*if isOwner\(\);/);
  assert.match(rules, /match \/tables\/\{tableId\}[\s\S]*?isWaiter\(\)[\s\S]*?canReleaseTables\(\)/);
  assert.match(rules, /match \/orders\/\{orderId\}[\s\S]*?isRider\(\)[\s\S]*?codCollectedPkr/);
  assert.match(rules, /match \/expenses\/\{expenseId\}[\s\S]*?allow get, list:\s*if isAdmin\(\);/);
  assert.match(rules, /match \/cashSessions\/\{sessionId\}[\s\S]*?allow get, list:\s*if isAdmin\(\);/);
  assert.match(rules, /match \/inventoryItems\/\{itemId\}[\s\S]*?allow get, list:\s*if isAdmin\(\);/);
  assert.match(rules, /match \/staff\/\{staffId\}[\s\S]*?allow get, list:\s*if isAdmin\(\);/);
  assert.match(rules, /match \/deviceSyncState\/\{deviceId\}/);
});

// 5. RawBT Thermal Printing: PII Omission, ESC/POS Encoding & Revision Signatures
test('RawBT kitchen ticket omits customer phone and street address PII while customer receipt keeps them', () => {
  const order = makeOrder({
    customerPhone: '03009998888',
    deliveryAddress: 'Secret House 99, Sector G-11',
  });
  const kotText = formatThermalKitchenTicket(order, '80mm', {isReprint: false});
  assert.equal(kotText.includes('03009998888'), false);
  assert.equal(kotText.includes('Secret House 99'), false);
  assert.equal(kotText.includes('Chicken Karahi Full'), true);

  const receiptText = formatThermalCustomerReceipt(order, sampleSettings, {isReprint: false});
  assert.equal(receiptText.includes('03009998888'), true);
  assert.equal(receiptText.includes('Secret House 99'), true);
  assert.equal(receiptText.includes('2,550'), true);
});

test('RawBT ESC/POS base64 packet starts with ESC @ (0x1B 0x40) and revision print signatures are deterministic', () => {
  const b64 = buildEscPosBase64('DERA SHANWARI KOT\n');
  const decoded = Buffer.from(b64, 'base64');
  assert.equal(decoded[0], 0x1b); // ESC
  assert.equal(decoded[1], 0x40); // @ init

  const sig1 = getPrintSignature('ord_1', 1, 'kitchen_ticket');
  const sig2 = getPrintSignature('ord_1', 2, 'kitchen_ticket');
  assert.equal(sig1, 'ord_1:rev1:kitchen_ticket');
  assert.notEqual(sig1, sig2);
});

// 6. Offline Outbox Backoff & Idempotent Order IDs
test('Offline outbox backoff grows exponentially with 60s cap and idempotent IDs are unique', () => {
  const d0 = computeBackoffDelayMs(0);
  const d1 = computeBackoffDelayMs(1);
  const d6 = computeBackoffDelayMs(6);
  assert.ok(d1 > d0);
  assert.equal(d6, 60_000);

  const id1 = generateIdempotentOrderId('ctr');
  const id2 = generateIdempotentOrderId('ctr');
  assert.ok(id1.startsWith('ord_ctr_'));
  assert.notEqual(id1, id2);
});

// 7. Honest GPS Freshness SLA (<= 2 minutes = live, > 2 minutes = stale, missing = offline)
test('GPS location freshness enforces 2-minute live SLA and never marks stale coordinates as live', () => {
  const now = Date.parse('2026-12-14T12:00:00.000Z');
  const fresh = getLocationFreshness('2026-12-14T11:59:10.000Z', now);
  assert.equal(fresh.status, 'live');

  const stale = getLocationFreshness('2026-12-14T11:55:00.000Z', now);
  assert.equal(stale.status, 'stale');

  const missing = getLocationFreshness(undefined, now);
  assert.equal(missing.status, 'offline');
});

// 8. 5-Stage Counter Board Mapping & Direct Completion Guard (Takeaway, Dine-in, Delivery COD vs Online)
test('Counter 5-stage board resolves NEW, PREPARING, READY, DELIVERY, and COMPLETED accurately', () => {
  assert.equal(resolveCounterBoardStage(makeOrder({status: 'pending'})), 'new');
  assert.equal(resolveCounterBoardStage(makeOrder({status: 'preparing'})), 'preparing');
  assert.equal(resolveCounterBoardStage(makeOrder({status: 'ready', riderId: ''})), 'ready');
  assert.equal(
    resolveCounterBoardStage(makeOrder({orderType: 'delivery', status: 'ready', riderId: 'rider_1'})),
    'delivery',
  );
  assert.equal(
    resolveCounterBoardStage(makeOrder({orderType: 'delivery', status: 'dispatched', riderId: 'rider_1'})),
    'delivery',
  );
  assert.equal(
    resolveCounterBoardStage(
      makeOrder({
        orderType: 'delivery',
        status: 'delivered',
        paymentMethod: 'Cash',
        paymentStatus: 'unpaid',
        codCollectionStatus: 'collected_by_rider',
      }),
    ),
    'delivery',
  );
  assert.equal(
    resolveCounterBoardStage(makeOrder({orderType: 'takeaway', status: 'completed', paymentStatus: 'paid'})),
    'completed',
  );

  // Direct completion allowed for takeaway/dine-in, blocked for unpaid COD delivery
  assert.equal(canCounterCompleteOrderDirectly(makeOrder({orderType: 'takeaway', status: 'ready'})).allowed, true);
  assert.equal(canCounterCompleteOrderDirectly(makeOrder({orderType: 'dine_in', status: 'ready'})).allowed, true);
  assert.equal(
    canCounterCompleteOrderDirectly(makeOrder({orderType: 'delivery', status: 'ready', paymentMethod: 'Cash', paymentStatus: 'unpaid'})).allowed,
    false,
  );
});

// 9. Gmail RBAC Normalization, Pre-Accept Push Privacy, and Static Architecture Security Checks
test('Gmail RBAC email normalization, validation, and firestore.rules authorizedEmails enforcement', () => {
  assert.equal(normalizeAuthorizedEmailKey('  Counter.Staff@GMAIL.COM '), 'counter.staff@gmail.com');
  assert.equal(isValidStaffEmailFormat('counter.staff@gmail.com'), true);
  assert.equal(isValidStaffEmailFormat('not-an-email'), false);

  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /match \/authorizedEmails\/\{emailId\}/);
  assert.match(rules, /match \/permissionAuditLogs\/\{logId\}/);
  assert.match(rules, /match \/riderDevices\/\{deviceId\}/);
  assert.match(rules, /function staffHasRole\(roleName\)/);
  assert.match(rules, /(?:data\.status|get\('status',\s*''\)) == 'active'/);
  assert.match(rules, /allow update, delete:\s*if false;/); // immutable permissionAuditLogs
});

test('Rider assignment push payload includes approved summary and strictly strips customer phone & GPS', () => {
  const order = makeOrder({
    orderNumber: 'DS-9991',
    customerName: 'Usman',
    customerPhone: '03007776666',
    deliveryAddress: 'Block C, Model Town, DGK',
    deliveryLat: 30.0561,
    deliveryLng: 70.6348,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    totalPkr: 3200,
  });
  const push = buildSafeRiderAssignmentPushPayload({
    order,
    assignmentId: 'assign_1',
    riderId: 'rider_1',
    eventId: 'evt_push_1',
  });
  const serialized = JSON.stringify(push);
  assert.equal(serialized.includes('03007776666'), false);
  assert.equal(serialized.includes('30.0561'), false);
  assert.equal(serialized.includes('70.6348'), false);
  assert.equal(serialized.includes('Usman'), true);
  assert.equal(serialized.includes('Block C, Model Town, DGK'), true);
  assert.equal(serialized.includes('COD Rs 3,200'), true);
  assert.equal(push.eventId, 'evt_push_1');
  assert.equal(push.orderId, order.id);

  const paidOrder = makeOrder({
    orderNumber: 'DS-9992',
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'paid',
    paymentVerificationStatus: 'verified',
  });
  const paidPush = buildSafeRiderAssignmentPushPayload({
    order: paidOrder,
    assignmentId: 'assign_2',
    riderId: 'rider_1',
    eventId: 'evt_push_2',
  });
  assert.equal(JSON.stringify(paidPush).includes('ONLINE PAID — do not collect cash'), true);
});

test('Firebase client enforces experimentalForceLongPolling and persistent auth; Admin disables auto-print', () => {
  const firebaseSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase.ts'), 'utf8');
  assert.match(firebaseSrc, /experimentalForceLongPolling:\s*true/);
  assert.match(firebaseSrc, /memoryLocalCache\(\)/);
  assert.match(firebaseSrc, /indexedDBLocalPersistence/);

  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const adminShellSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdminPortalShell.tsx'), 'utf8');
  assert.match(appSrc, /<AdminDataProvider disableAutoPrint portal="admin">\s*<AdminAppShell/);
  assert.match(adminShellSrc, /case 'counter_monitor':/);
  assert.match(adminShellSrc, /case 'access_control':/);
});

// 10. Counter App "Order no longer exists" Root-Cause Fix & Mark Ready Verification
test('Firestore document ID (doc.id) stays strictly separate from display orderNumber (DS-2004-578)', () => {
  const rawOrder = makeOrder({
    id: 'stale_client_id_ignored',
    orderNumber: 'DS-2004-578',
    orderType: 'dine_in',
    tableId: 'table_2',
    tableLabel: 'Table 2',
    status: 'preparing',
    operationalState: 'PREPARING',
    totalPkr: 600,
    subtotalPkr: 600,
    items: [
      {
        lineId: 'kheer_med_1',
        itemId: 'kheer_special',
        name: 'Kheer Special (Medium)',
        unitPricePkr: 600,
        quantity: 1,
        lineTotalPkr: 600,
      },
    ],
  });

  const normalized = attachFirestoreDocIdentity('ord_ctr_m9abc_123456', rawOrder);
  assert.equal(normalized.id, 'ord_ctr_m9abc_123456');
  assert.equal(normalized.firestoreDocId, 'ord_ctr_m9abc_123456');
  assert.equal(normalized.orderNumber, 'DS-2004-578');
  assert.equal(resolveOrderDocId(normalized), 'ord_ctr_m9abc_123456');
  assert.notEqual(resolveOrderDocId(normalized), normalized.orderNumber);
});

test('Mark Ready for Pickup / Dispatch validates transition, records readyAt/readyBy/updatedBy/updatedAt, and stays visible in READY stage', () => {
  const order = attachFirestoreDocIdentity(
    'ord_ctr_kheer_578',
    makeOrder({
      orderNumber: 'DS-2004-578',
      orderType: 'dine_in',
      tableId: 'table_2',
      tableLabel: 'Table 2',
      status: 'preparing',
      operationalState: 'PREPARING',
      orderRevision: 1,
      totalPkr: 600,
      items: [
        {
          lineId: 'kheer_med_1',
          itemId: 'kheer_special',
          name: 'Kheer Special (Medium)',
          unitPricePkr: 600,
          quantity: 1,
          lineTotalPkr: 600,
        },
      ],
    }),
  );

  const check = validateOrderStatusTransition(order, 'READY');
  assert.equal(check.allowed, true);
  assert.equal(check.currentState, 'PREPARING');

  const nowIso = '2026-12-14T20:10:00.000Z';
  const built = buildOrderStageTransitionPatch({
    liveOrder: order,
    targetStage: 'READY',
    actor: 'counter@gmail.com',
    nowIso,
  });

  assert.equal(built.nextLegacyStatus, 'ready');
  assert.equal(built.nextOperationalState, 'READY');
  assert.equal(built.nextRevision, 2);
  assert.equal(built.orderPatch.status, 'ready');
  assert.equal(built.orderPatch.operationalState, 'READY');
  assert.equal(built.orderPatch.readyAt, nowIso);
  assert.equal(built.orderPatch.readyBy, 'counter@gmail.com');
  assert.equal(built.orderPatch.updatedBy, 'counter@gmail.com');
  assert.equal(built.orderPatch.updatedAt, nowIso);
  assert.equal(built.deterministicEventId, 'evt_ready_ord_ctr_kheer_578_r2');
  assert.equal(built.deterministicNotificationId, 'notif_ready_ord_ctr_kheer_578_r2');

  // After applying patch (and simulating refresh), order remains visible in READY for both Counter and Admin
  const updatedOrder: OrderRecord = {...order, ...(built.orderPatch as Partial<OrderRecord>)};
  assert.equal(resolveOperationalState(updatedOrder), 'READY');
  assert.equal(resolveCounterBoardStage(updatedOrder), 'ready');
  assert.equal(isOrderVisibleInCounterActiveBoard(updatedOrder), true);

  // Duplicate Mark Ready click is strictly blocked (no duplicate transition or duplicate notification)
  const duplicateCheck = validateOrderStatusTransition(updatedOrder, 'READY');
  assert.equal(duplicateCheck.allowed, false);
  assert.equal(duplicateCheck.alreadyAtOrBeyondTarget, true);

  // Dine-in READY order completes directly without forcing delivery-only statuses
  const completeCheck = validateOrderStatusTransition(updatedOrder, 'COMPLETED');
  assert.equal(completeCheck.allowed, true);
});

test('Delivery READY order requires Rider dispatch while Takeaway READY completes directly', () => {
  const deliveryReady = attachFirestoreDocIdentity(
    'ord_ctr_del_101',
    makeOrder({
      orderNumber: 'DS-2010-101',
      orderType: 'delivery',
      status: 'ready',
      operationalState: 'READY',
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
    }),
  );
  const delCompleteCheck = validateOrderStatusTransition(deliveryReady, 'COMPLETED');
  assert.equal(delCompleteCheck.allowed, false);

  const takeawayReady = attachFirestoreDocIdentity(
    'ord_ctr_tk_102',
    makeOrder({
      orderNumber: 'DS-2010-102',
      orderType: 'takeaway',
      status: 'ready',
      operationalState: 'READY',
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
    }),
  );
  const tkCompleteCheck = validateOrderStatusTransition(takeawayReady, 'COMPLETED');
  assert.equal(tkCompleteCheck.allowed, true);
});

test('CounterApp and AdminDataContext coordinate order creation, authoritative doc lookup, and deleted-order refresh', () => {
  const ctxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(ctxSrc, /inFlightOrderWritesRef/);
  assert.match(ctxSrc, /queuedDocKeysRef/);
  assert.match(ctxSrc, /sqlGetOrder\(primaryDocId\)/);
  assert.match(ctxSrc, /void refreshOrdersNow\(\)/);
  assert.match(ctxSrc, /k !== 'pendingSync' && k !== 'firestoreDocId'/);

  const counterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CounterApp.tsx'), 'utf8');
  assert.match(counterSrc, /awaitCloud:\s*(true|false)/);
  assert.match(counterSrc, /transitionOrderStage\(order, targetStage\)/);
  assert.doesNotMatch(counterSrc, /throw new Error\('Order no longer exists\.'\)/);
});

// 11. RawBT Native Capacitor Bridge (`isAvailable` + `printBase64`) & 58mm/80mm Formatting Tests
test('RawBT native Capacitor bridge invokes isAvailable and printBase64 with valid ESC/POS Base64 and blocks duplicate prints unless explicitReprint', async () => {
  const storage = new Map<string, string>();
  const printedCalls: Array<{base64: string; printJobId?: string}> = [];

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;

  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storage.set(k, v);
    },
    removeItem: (k: string) => {
      storage.delete(k);
    },
  };

  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        RawBtPrint: {
          isAvailable: async () => ({available: true, packageName: 'ru.a402d.rawbtprinter'}),
          printBase64: async (opts: {base64: string; printJobId?: string}) => {
            printedCalls.push(opts);
            return {status: 'sent_to_rawbt' as const, printJobId: opts.printJobId};
          },
        },
      },
    },
  };

  try {
    const avail = await checkRawBtAvailability();
    assert.equal(avail.hasNativePlugin, true);
    assert.equal(avail.rawbtInstalled, true);
    assert.equal(avail.packageName, 'ru.a402d.rawbtprinter');

    const testRes = await dispatchRawBtTestPrint({
      paperWidth: '58mm',
      settings: sampleSettings,
      appLabel: 'Counter App',
    });
    assert.equal(testRes.ok, true);
    assert.equal(testRes.honestStatus, 'sent_to_rawbt');
    assert.equal(testRes.channel, 'rawbt');
    assert.equal(printedCalls.length, 1);

    const decodedTest = Buffer.from(printedCalls[0].base64, 'base64');
    assert.equal(decodedTest[0], 0x1b);
    assert.equal(decodedTest[1], 0x40);
    assert.ok(decodedTest.toString('utf8').includes('RAWBT THERMAL TEST PRINT'));
    assert.ok(decodedTest.toString('utf8').includes('58mm'));

    const ord = makeOrder({id: 'ord_rawbt_1', orderNumber: 'DS-5001', orderRevision: 1});
    const firstPrint = await dispatchRawBtPrint({
      order: ord,
      settings: sampleSettings,
      jobType: 'kitchen_ticket',
      paperWidth: '80mm',
      requestedByRole: 'counter',
    });
    assert.equal(firstPrint.ok, true);
    assert.equal(firstPrint.honestStatus, 'sent_to_rawbt');
    assert.equal(printedCalls.length, 2);

    // Duplicate print of same revision is blocked unless explicitReprint is true
    const dupBlocked = await dispatchRawBtPrint({
      order: ord,
      settings: sampleSettings,
      jobType: 'kitchen_ticket',
      paperWidth: '80mm',
      requestedByRole: 'counter',
    });
    assert.equal(dupBlocked.ok, false);
    assert.equal(dupBlocked.duplicateBlocked, true);
    assert.equal(printedCalls.length, 2);

    const explicitReprint = await dispatchRawBtPrint({
      order: ord,
      settings: sampleSettings,
      jobType: 'kitchen_ticket',
      paperWidth: '80mm',
      requestedByRole: 'counter',
      explicitReprint: true,
    });
    assert.equal(explicitReprint.ok, true);
    assert.equal(explicitReprint.job.isReprint, true);
    assert.equal(printedCalls.length, 3);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test('58mm Kitchen Add-on ticket omits PII and Customer Khata Statement formats transactions with date range', () => {
  const order = makeOrder({
    orderNumber: 'DS-7700',
    orderType: 'dine_in',
    tableLabel: 'Table 5',
    guestCount: 4,
    customerPhone: '03110009999',
    deliveryAddress: 'Private Street 12',
    lastAddOnItems: [
      {
        lineId: 'add_1',
        itemId: 'naan_1',
        name: 'Roghni Naan',
        quantity: 4,
        unitPricePkr: 60,
        lineTotalPkr: 240,
        isAddOn: true,
      },
    ],
  });
  const addonKot = formatThermalKitchenTicket(order, '58mm', {isAddOnOnly: true});
  assert.ok(addonKot.includes('ADD-ON KITCHEN TICKET'));
  assert.ok(addonKot.includes('+ 4x Roghni Naan'));
  assert.equal(addonKot.includes('03110009999'), false);
  assert.equal(addonKot.includes('Private Street 12'), false);
  for (const line of addonKot.split('\n')) {
    assert.ok(line.length <= 48, `58mm KOT line unexpectedly wide: ${line}`);
  }

  const cust: CustomerRecord = {
    id: 'cust_1',
    name: 'Tariq Mehmood',
    phone: '03005551234',
    address: 'Sector F-8',
    totalOrders: 5,
    khataBalancePkr: 1800,
    creditLimitPkr: 5000,
    totalCreditGivenPkr: 3800,
    totalRepaidPkr: 2000,
    creditStatus: 'good',
  };
  const txs: KhataTransaction[] = [
    {
      id: 'ktx_1',
      customerId: 'cust_1',
      customerName: 'Tariq Mehmood',
      customerPhone: '03005551234',
      orderNumber: 'DS-7700',
      type: 'credit_charge',
      amountPkr: 1800,
      signedDeltaPkr: 1800,
      balanceBeforePkr: 0,
      balanceAfterPkr: 1800,
      dateKey: '2026-12-14',
      monthKey: '2026-12',
      createdBy: 'counter@gmail.com',
      createdByRole: 'counter',
      deviceId: 'test_dev',
      idempotencyKey: 'ktx_1',
      createdAt: '2026-12-14T11:00:00.000Z',
    },
  ];
  const khataText = formatCustomerKhataStatementText({
    customer: cust,
    transactions: txs,
    settings: sampleSettings,
    paperWidth: '80mm',
    fromDate: '2026-12-01',
    toDate: '2026-12-15',
  });
  assert.ok(khataText.includes('CUSTOMER KHATA / UDHAAR STATEMENT'));
  assert.ok(khataText.includes('Tariq Mehmood'));
  assert.ok(khataText.includes('2026-12-01 to 2026-12-15'));
  assert.ok(khataText.includes('1,800'));
  assert.ok(khataText.includes('#DS-7700'));
});

// 12. Counter Six-Queue Mapping, Completed — Udhaar Due Labels & Read-Only Completed Lock
test('Counter six-queue mapper, read-only terminal lock, and Completed — Udhaar Due display labels work accurately', () => {
  const readyDelivery = makeOrder({orderType: 'delivery', status: 'ready', riderId: ''});
  assert.equal(resolveCounterSixQueue(readyDelivery), 'dispatch');

  const readyDineIn = makeOrder({orderType: 'dine_in', status: 'ready', riderId: ''});
  assert.equal(resolveCounterSixQueue(readyDineIn), 'ready');

  const codWithRider = makeOrder({
    orderType: 'delivery',
    status: 'delivered',
    operationalState: 'DELIVERED_PENDING_HANDOVER',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    codCollectionStatus: 'collected_by_rider',
  });
  assert.equal(resolveCounterSixQueue(codWithRider), 'cash_due');
  assert.equal(resolveOrderDisplayStatusLabel(codWithRider), 'Delivered — Cash Due at Counter');

  const completedUdhaar = makeOrder({
    orderType: 'dine_in',
    status: 'completed',
    operationalState: 'COMPLETED',
    paymentMethod: 'Khata',
    paymentStatus: 'unpaid',
    creditTransferredPkr: 1500,
    remainingBalancePkr: 0,
  });
  assert.equal(resolveOrderDisplayStatusLabel(completedUdhaar), 'Completed — Udhaar Due');
  assert.equal(isOrderReadOnlyForStaff(completedUdhaar), true);
  assert.equal(isOrderReadOnlyForStaff(readyDineIn), false);

  const codDisputed = makeOrder({
    orderType: 'delivery',
    status: 'delivered',
    codCollectionStatus: 'disputed',
  });
  assert.equal(resolveOrderDisplayStatusLabel(codDisputed), 'COD Discrepancy — Admin Review');

  const deliveryFailed = makeOrder({
    orderType: 'delivery',
    status: 'ready',
    incompleteReason: 'delivery_failed',
  });
  assert.equal(resolveOrderDisplayStatusLabel(deliveryFailed), 'Delivery Failed — Action Required');
});

// 13. Legacy Order Migration Idempotency & Uncertain COD Admin Review Flagging
test('buildLegacyOrderMigrationPlan is strictly idempotent and flags uncertain legacy COD orders without auto-marking paid', () => {
  const legacyUncertainCod = makeOrder({
    id: 'ord_legacy_cod',
    orderNumber: 'DS-OLD-1',
    orderType: 'delivery',
    status: 'delivered',
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    operationalState: undefined,
    paymentState: undefined,
    codCollectionStatus: undefined,
    orderRevision: undefined,
  });

  const legacySettledOnline = makeOrder({
    id: 'ord_legacy_online',
    orderNumber: 'DS-OLD-2',
    orderType: 'delivery',
    status: 'completed',
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'paid',
    paymentVerificationStatus: 'verified',
    paidPkr: 2550,
    operationalState: undefined,
    paymentState: undefined,
    orderRevision: undefined,
  });

  const assignments: RiderAssignment[] = [];
  const plan1 = buildLegacyOrderMigrationPlan(
    [legacyUncertainCod, legacySettledOnline],
    assignments,
    '2026-12-15T00:00:00.000Z',
  );
  assert.equal(plan1.length, 2);

  const codPatch = plan1.find((p) => p.orderId === 'ord_legacy_cod')!;
  assert.equal(codPatch.flaggedForAdminReview, true);
  assert.equal(codPatch.patch.needsAdminReview, true);
  assert.equal(codPatch.patch.operationalState, 'DELIVERED_PENDING_HANDOVER');
  assert.notEqual(codPatch.patch.codCollectionStatus, 'received_at_counter');

  const onlinePatch = plan1.find((p) => p.orderId === 'ord_legacy_online')!;
  assert.equal(onlinePatch.flaggedForAdminReview, false);
  assert.equal(onlinePatch.patch.operationalState, 'COMPLETED');
  assert.equal(onlinePatch.patch.paymentState, 'ONLINE_PAID_VERIFIED');

  // Re-running migration on already migrated records MUST be a zero-op (strictly idempotent)
  const migratedOrders: OrderRecord[] = [
    {...legacyUncertainCod, ...codPatch.patch},
    {...legacySettledOnline, ...onlinePatch.patch},
  ];
  const plan2 = buildLegacyOrderMigrationPlan(migratedOrders, assignments, '2026-12-15T01:00:00.000Z');
  assert.equal(plan2.length, 0);
});

// 14. Cross-App Role Isolation, Waiter Round Add-on Non-Regression, Rider Failed Escalation & Zero Printing Isolation
test('Waiter, Rider, Customer, and Admin apps enforce strict operational invariants and zero printing leakage', () => {
  const waiterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/WaiterApp.tsx'), 'utf8');
  const printerPanelSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PrinterSetupPanel.tsx'), 'utf8');
  assert.match(waiterSrc, /isAddOn:\s*true/);
  assert.match(waiterSrc, /markDineInOrderServed/);
  // Team A fix 27 Dec: test print ab WaiterApp ke andar seedha nahi, PrinterSetupPanel
  // component mein hai jo WaiterApp render karta hai. Wahi bandish panel par check karo,
  // aur Waiter sirf kitchen ticket print kare, customer/table bill kabhi nahi
  // (bill print aik dafa, sirf Counter/Admin, ORDERING-TRUTH.md).
  assert.match(waiterSrc, /<PrinterSetupPanel/);
  const printerPanelSrc2 = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PrinterSetupPanel.tsx'),
    'utf8',
  );
  assert.match(printerPanelSrc2, /dispatchRawBtTestPrint/);
  assert.match(waiterSrc, /jobType:\s*'kitchen_ticket'/);
  assert.doesNotMatch(waiterSrc, /customer_bill|table_bill|customer_receipt/);
  assert.match(waiterSrc, /computeOrderPaymentSummary/);
  assert.doesNotMatch(waiterSrc, /deleteOrderWithCleanup/);
  assert.doesNotMatch(waiterSrc, /freeTable/);

  const riderSrc = `${fs.readFileSync(path.resolve(process.cwd(), 'src/components/RiderApp.tsx'), 'utf8')}\n${fs.readFileSync(path.resolve(process.cwd(), 'src/lib/riderDeliveryFlow.ts'), 'utf8')}`;
  assert.match(riderSrc, /incompleteReason\s*=\s*'delivery_failed'|incompleteReason:\s*'delivery_failed'/);
  assert.match(riderSrc, /activeOrderId:\s*''/);
  assert.match(riderSrc, /cashHandoverStatus\s*=\s*'with_rider'|cashHandoverStatus:\s*'with_rider'/);
  assert.doesNotMatch(riderSrc, /rawbtPrint|triggerSystemPrintWindow|window\.print/);

  const customerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CustomerApp.tsx'), 'utf8');
  assert.doesNotMatch(customerSrc, /rawbtPrint|triggerSystemPrintWindow|window\.print/);

  const ordersViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/OrdersView.tsx'), 'utf8');
  assert.match(ordersViewSrc, /runLegacyOrdersMigration/);
  assert.match(ordersViewSrc, /needsAdminReview/);
  assert.match(ordersViewSrc, /resolveOrderDisplayStatusLabel/);

  const monitorSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/OperationsMonitoringView.tsx'), 'utf8');
  assert.match(monitorSrc, /perRiderCashDue/);
  assert.match(monitorSrc, /udhaarDuePkr/);

  const customersViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CustomersView.tsx'), 'utf8');
  assert.match(customersViewSrc, /formatCustomerKhataStatementText/);
  assert.match(customersViewSrc, /dispatchRawBtTextPrint/);
});



