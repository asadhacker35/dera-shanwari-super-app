import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type {AddressInfo} from 'node:net';

/**
 * Team A 9.5 round, localhost poora drill (29 Dec 2026).
 * Zahid hukum: asal phone/printer/live nahi, APK compile nahi,
 * secret/env push nahi, live deploy/migration nahi.
 * Server import-only test mode mein asal HTTP requests se drill:
 * Customer order -> Counter -> Kitchen -> Rider -> COD -> Admin sale,
 * offline sync simulation, pending approval flow.
 * Har file jo istemal hui, 2 bar parhi gayi (Zahid hukum).
 */

process.env.DERA_SERVER_IMPORT_ONLY = '1';
const serverModPromise = import('../../server.ts');

import {
  buildServerOrderCreatePayload,
  submitCustomerOrderToServer,
} from '../../src/lib/customerOrderClient.ts';
import {
  canRoleConfirmCodHandover,
  canRoleViewAccounting,
  evaluateCodHandover,
  isAwaitingCodCashHandover,
  isOrderVisibleInCounterActiveBoard,
  isValidCounterTransition,
  resolveCounterBoardStage,
} from '../../src/lib/orderStateMachine.ts';
import {buildRiderTransitionPatches, getRiderPaymentDisplay} from '../../src/lib/riderDeliveryFlow.ts';
import {computeCategorySalesReport, computeStationLiveQueues} from '../../src/lib/reports.ts';
import {planOfflineFlush, pruneSyncHistoryEntries} from '../../src/lib/offlineSyncEngine.ts';
import {
  createOutboxRecord,
  mergeOutboxItems,
  sortOutboxByPriority,
} from '../../src/lib/offlineOutbox.ts';
import type {OfflineQueuedOp} from '../../src/lib/offlineQueue.ts';
import {
  buildPendingStaffRecord,
  buildStaffApprovalNotification,
  resolveStaffApprovalState,
  staffApprovalAllowsPortalData,
  staffApprovalNotificationId,
  STAFF_APPROVAL_PORTALS,
} from '../../src/lib/staffApproval.ts';
import type {OrderRecord} from '../../src/types.ts';

async function withLiveServer(fn: (baseUrl: string) => Promise<void>) {
  const {app} = await serverModPromise;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const {port} = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeFixture() {
  const orders = new Map<string, Record<string, unknown>>();
  const tracking = new Map<string, Record<string, unknown>>();
  let seq = 0;
  return {
    orders,
    tracking,
    getSequenceCount: () => seq,
    store: {
      getCatalog: async () => ({
        menuItems: [
          {
            id: 'item_karahi',
            name: 'Chicken Karahi Full',
            pricePkr: 2400,
            available: true,
            categoryName: 'Karahi',
          },
          {
            id: 'item_naan',
            name: 'Roghni Naan',
            pricePkr: 80,
            available: true,
            categoryName: 'Tandoor',
          },
        ],
        dailyOffers: [],
        settings: {
          defaultDeliveryFeePkr: 150,
          taxPercent: 0,
          minDeliveryOrderPkr: 300,
          pauseOnlineOrders: false,
          blockedPhones: [] as string[],
        },
      }),
      getExistingOrder: async (orderId: string) => orders.get(orderId) || null,
      nextDailyOrderSequence: async () => {
        seq += 1;
        return seq;
      },
      saveOrder: async (
        orderId: string,
        orderDoc: Record<string, unknown>,
        trackingDoc: Record<string, unknown>,
      ) => {
        orders.set(orderId, orderDoc);
        tracking.set(orderId, trackingDoc);
      },
      updateOrder: async (orderId: string, patch: Record<string, unknown>) => {
        const prev = orders.get(orderId);
        if (!prev) throw new Error('Order not found');
        orders.set(orderId, {...prev, ...patch});
      },
    },
  };
}

const STAFF_DOCS: Record<string, Record<string, unknown>> = {
  'waiter.drill@example.test': {
    email: 'waiter.drill@example.test',
    name: 'Drill Waiter',
    role: 'waiter',
    roles: ['waiter'],
    status: 'active',
    active: true,
  },
  'counter.drill@example.test': {
    email: 'counter.drill@example.test',
    name: 'Drill Counter',
    role: 'counter',
    roles: ['counter'],
    status: 'active',
    active: true,
  },
  'rider.drill@example.test': {
    email: 'rider.drill@example.test',
    name: 'Drill Rider',
    role: 'rider',
    roles: ['rider'],
    status: 'active',
    active: true,
  },
  'pending.drill@example.test': {
    email: 'pending.drill@example.test',
    name: 'Pending Drill',
    role: 'counter',
    roles: ['counter'],
    status: 'pending',
    active: false,
    requestedPortal: 'counter',
  },
};

function installHooks(fixture: ReturnType<typeof makeFixture>) {
  return serverModPromise.then(({__setServerAuthTestHooks, SUPER_ADMIN_EMAIL}) => {
    __setServerAuthTestHooks({
      orderStore: fixture.store,
      verifyToken: async (token: string) => {
        if (token === 'waiter-token')
          return {uid: 'uid_waiter_drill', email: 'waiter.drill@example.test', email_verified: true};
        if (token === 'counter-token')
          return {uid: 'uid_counter_drill', email: 'counter.drill@example.test', email_verified: true};
        if (token === 'rider-token')
          return {uid: 'uid_rider_drill', email: 'rider.drill@example.test', email_verified: true};
        if (token === 'pending-token')
          return {uid: 'uid_pending_drill', email: 'pending.drill@example.test', email_verified: true};
        if (token === 'owner-token')
          return {uid: 'uid_owner_drill', email: SUPER_ADMIN_EMAIL, email_verified: true};
        return null;
      },
      lookupDoc: async (collection: string, id: string) => {
        if (collection === 'authorizedEmails') return STAFF_DOCS[id.toLowerCase()] || null;
        return null;
      },
    });
  });
}

test('drill 1-9: Customer COD order -> Counter -> Kitchen -> Rider -> COD -> Admin sale (asal HTTP)', async () => {
  const {__resetServerAuthTestHooks, filterOrdersForRole, sanitizeOrderForRole} =
    await serverModPromise;
  __resetServerAuthTestHooks();
  const fixture = makeFixture();
  await installHooks(fixture);
  try {
    await withLiveServer(async (baseUrl) => {
      // Step 1: localhost server zinda, health mein andar ki pehchan nahi
      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200, 'step1 health 200');
      const healthBody = (await health.json()) as Record<string, unknown>;
      assert.equal(healthBody.ok, true);
      assert.deepEqual(Object.keys(healthBody).sort(), ['ok', 'status']);

      // Step 2: Customer COD delivery order, client price Rs 1 tamper,
      // server catalog price lagayega: 2400 + 2x80 = 2560 + 150 delivery = 2710
      const payload = buildServerOrderCreatePayload({
        clientOrderId: 'ord_drill_team_a_1',
        orderType: 'delivery',
        customerName: 'Drill Customer',
        customerPhone: '0300-1234567',
        deliveryAddress: 'Drill Mohalla, Mandi Bahauddin',
        paymentMethod: 'Cash',
        cartLines: [
          {
            lineId: 'line_1',
            itemId: 'item_karahi',
            name: 'Chicken Karahi Full',
            unitPricePkr: 1,
            quantity: 1,
            lineTotalPkr: 1,
          },
          {
            lineId: 'line_2',
            itemId: 'item_naan',
            name: 'Roghni Naan',
            unitPricePkr: 1,
            quantity: 2,
            lineTotalPkr: 2,
          },
        ],
      });
      const created = await submitCustomerOrderToServer(payload, {
        endpointUrl: `${baseUrl}/api/orders/create`,
      });
      if (!created.ok) assert.fail(`step2 order fail: ${created.error}`);
      assert.equal(created.subtotalPkr, 2560, 'step2 subtotal catalog se');
      assert.equal(created.deliveryFeePkr, 150);
      assert.equal(created.totalPkr, 2710, 'step2 total 2710');
      assert.equal(created.duplicate, false);
      const stored = fixture.orders.get('ord_drill_team_a_1');
      assert.ok(stored, 'step2 order store mein');
      assert.equal(stored.totalPkr, 2710);
      const trackingDoc = fixture.tracking.get('ord_drill_team_a_1');
      assert.ok(trackingDoc, 'step2 tracking doc');
      assert.equal('customerPhone' in trackingDoc, false, 'step2 tracking mein phone nahi');
      assert.equal('deliveryAddress' in trackingDoc, false, 'step2 tracking mein pata nahi');

      // Step 3: offline retry, wahi clientOrderId dobara, duplicate, sequence aik hi
      const retry = await submitCustomerOrderToServer(payload, {
        endpointUrl: `${baseUrl}/api/orders/create`,
      });
      if (!retry.ok) assert.fail(`step3 retry fail: ${retry.error}`);
      assert.equal(retry.duplicate, true, 'step3 duplicate pehchana');
      assert.equal(retry.orderNumber, created.orderNumber);
      assert.equal(fixture.getSequenceCount(), 1, 'step3 sequence dohra nahi');

      // Step 4: Counter board par naya order nazar, stage aur transition bandish
      const order = {...stored, id: 'ord_drill_team_a_1'} as unknown as OrderRecord;
      assert.equal(isOrderVisibleInCounterActiveBoard(order), true, 'step4 counter board par hai');
      assert.equal(isValidCounterTransition('NEW', 'CONFIRMED'), true);
      assert.equal(isValidCounterTransition('CONFIRMED', 'PREPARING'), true);
      assert.equal(isValidCounterTransition('PREPARING', 'READY'), true);
      assert.equal(isValidCounterTransition('NEW', 'COMPLETED'), false, 'step4 seedha complete band');
      assert.equal(isValidCounterTransition('COMPLETED', 'PREPARING'), false, 'step4 complete wapas nahi');

      // Step 5: Kitchen queue, Counter accept ke baad preparing ticket station par
      const preparing = {
        ...order,
        status: 'preparing',
        operationalState: 'PREPARING',
      } as unknown as OrderRecord;
      const queues = computeStationLiveQueues([preparing], []);
      const allTickets = Object.values(queues).flat();
      assert.ok(
        allTickets.some((t) => t.orderId === 'ord_drill_team_a_1'),
        'step5 kitchen ticket queue mein',
      );
      const ready = {...preparing, status: 'ready', operationalState: 'READY'} as unknown as OrderRecord;
      assert.equal(resolveCounterBoardStage(ready), 'ready', 'step5 counter ready stage');

      // Step 6: Rider assign, COD sirf baqi paisa, picked_up -> dispatched
      const assignment = {
        id: 'asg_drill_1',
        orderId: 'ord_drill_team_a_1',
        orderNumber: created.orderNumber,
        paymentStatus: 'unpaid',
        paymentMethod: 'Cash',
        totalPkr: 2710,
        codDuePkr: 2710,
        remainingBalancePkr: 2710,
        paidPkr: 0,
      } as Parameters<typeof buildRiderTransitionPatches>[0]['assignment'];
      const display = getRiderPaymentDisplay(assignment);
      assert.equal(display.isCod, true);
      assert.equal(display.codAmountPkr, 2710, 'step6 rider COD baqi 2710');
      const picked = buildRiderTransitionPatches({
        assignment,
        nextStatus: 'picked_up',
        nowIso: '2026-12-29T14:00:00.000Z',
        riderActor: 'rider.drill@example.test',
        eventId: 'evt_drill_pick',
      });
      assert.equal(picked.orderPatch?.status, 'dispatched', 'step6 on way');
      assert.equal(picked.trackingPatch?.status, 'dispatched');

      // Step 7: Rider delivered COD, paisa rider ke paas, order complete nahi
      const delivered = buildRiderTransitionPatches({
        assignment,
        nextStatus: 'delivered',
        nowIso: '2026-12-29T14:30:00.000Z',
        riderActor: 'rider.drill@example.test',
        eventId: 'evt_drill_delivered',
      });
      assert.equal(delivered.codAmountPkr, 2710);
      assert.equal(delivered.orderPatch?.status, 'delivered');
      assert.equal(delivered.orderPatch?.operationalState, 'DELIVERED_PENDING_HANDOVER');
      assert.equal(delivered.assignmentPatch.cashHandoverStatus, 'with_rider');
      const deliveredOrder = {
        ...ready,
        status: 'delivered',
        operationalState: 'DELIVERED_PENDING_HANDOVER',
        codCollectionStatus: 'collected_by_rider',
        codCollectedPkr: 2710,
      } as unknown as OrderRecord;
      assert.equal(isAwaitingCodCashHandover(deliveredOrder), true, 'step7 counter COD pending');
      assert.equal(isOrderVisibleInCounterActiveBoard(deliveredOrder), true);

      // Step 8: COD handover, kam paisa disputed aur complete nahi, poora paisa complete
      assert.equal(canRoleConfirmCodHandover('counter'), true);
      assert.equal(canRoleConfirmCodHandover('rider'), false, 'step8 rider khud handover confirm nahi');
      const short = evaluateCodHandover({
        expectedPkr: 2710,
        riderCollectedPkr: 2710,
        counterReceivedPkr: 2500,
      });
      assert.equal(short.hasDiscrepancy, true);
      assert.equal(short.shortagePkr, 210);
      assert.equal(short.legacyOrderStatus, 'delivered', 'step8 kam paisa complete nahi');
      const full = evaluateCodHandover({
        expectedPkr: 2710,
        riderCollectedPkr: 2710,
        counterReceivedPkr: 2710,
      });
      assert.equal(full.hasDiscrepancy, false);
      assert.equal(full.legacyOrderStatus, 'completed');
      assert.equal(full.legacyPaymentStatus, 'paid');
      assert.equal(full.codCollectionStatus, 'received_at_counter');

      // Step 9: Admin sale, completed order category report mein, ghair-Admin ko history nahi
      const completed = {
        ...deliveredOrder,
        status: 'completed',
        operationalState: 'COMPLETED',
        paymentStatus: 'paid',
        paidPkr: 2710,
        codCollectionStatus: 'received_at_counter',
      } as unknown as OrderRecord;
      assert.equal(isOrderVisibleInCounterActiveBoard(completed), false, 'step9 complete counter se ghayab');
      const report = computeCategorySalesReport([completed], []);
      assert.equal(report.grandTotalPkr, 2560, 'step9 admin item sale 2560, delivery fee alag');
      assert.equal(report.grandTotalQty, 3);
      assert.equal(canRoleViewAccounting('owner'), true);
      assert.equal(canRoleViewAccounting('counter'), false, 'step9 counter accounting nahi');
      const completedRow = {...(completed as unknown as Record<string, unknown>)};
      const counterAccess = {
        uid: 'uid_counter_drill',
        email: 'counter.drill@example.test',
        isSuperAdmin: false,
        isAdminOrManager: false,
        isOperationalStaff: true,
        isWaiterOnly: false,
        isRiderOnly: false,
        isCustomerOnly: false,
        roles: ['counter'],
        waiterName: '',
      } as Parameters<typeof sanitizeOrderForRole>[0];
      assert.equal(
        sanitizeOrderForRole(counterAccess, completedRow),
        null,
        'step9 completed order counter ko nahi',
      );
      const ownerAccess = {...counterAccess, isSuperAdmin: true, roles: ['owner']} as typeof counterAccess;
      assert.ok(sanitizeOrderForRole(ownerAccess, completedRow), 'step9 owner ko poora record');
      assert.equal(filterOrdersForRole(counterAccess, [completedRow]).length, 0);
      assert.equal(filterOrdersForRole(ownerAccess, [completedRow]).length, 1);
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('drill offline sync simulation: flush plan, outbox tartib, tombstone, ledger dedupe', async () => {
  const {mergePaymentLedgerIdempotent} = await serverModPromise;
  const nowMs = Date.parse('2026-12-29T15:00:00.000Z');
  const baseOp = {
    collectionName: 'orders',
    docId: 'ord_x',
    action: 'update',
    payload: {},
    attempts: 0,
    createdAt: '2026-12-29T14:00:00.000Z',
  } as unknown as OfflineQueuedOp;
  const ops = [
    {...baseOp, id: 'op_ready', ownerUid: 'uid_a', status: 'pending'},
    {
      ...baseOp,
      id: 'op_backoff',
      ownerUid: 'uid_a',
      status: 'pending',
      nextRetryAt: '2026-12-29T15:05:00.000Z',
    },
    {...baseOp, id: 'op_other', ownerUid: 'uid_b', status: 'pending'},
    {...baseOp, id: 'op_dead', ownerUid: 'uid_a', status: 'dead_letter'},
    {...baseOp, id: 'op_no_owner', ownerUid: undefined, status: 'pending'},
  ] as unknown as OfflineQueuedOp[];
  const plan = planOfflineFlush(ops, 'uid_a', nowMs);
  assert.deepEqual(plan.ready.map((o) => o.id), ['op_ready'], 'offline sirf apni ready op');
  assert.deepEqual(plan.waitingBackoff.map((o) => o.id), ['op_backoff']);
  assert.deepEqual(plan.otherOwner.map((o) => o.id).sort(), ['op_no_owner', 'op_other']);
  assert.deepEqual(plan.deadLetter.map((o) => o.id), ['op_dead']);

  // Outbox tartib: order pehle, payment doosra, rider teesra, table chautha
  const outbox = [
    createOutboxRecord({entityId: 'tbl1', collectionName: 'tables', type: 'update', payload: {}, sourcePortal: 'counter'}),
    createOutboxRecord({entityId: 'asg1', collectionName: 'riderAssignments', type: 'update', payload: {}, sourcePortal: 'rider'}),
    createOutboxRecord({entityId: 'pay1', collectionName: 'payments', type: 'set', payload: {}, sourcePortal: 'counter'}),
    createOutboxRecord({entityId: 'ord1', collectionName: 'orders', type: 'set', payload: {}, sourcePortal: 'counter'}),
  ];
  assert.deepEqual(
    sortOutboxByPriority(outbox).map((o) => o.collectionName),
    ['orders', 'payments', 'riderAssignments', 'tables'],
    'offline outbox tartib',
  );

  // Purana naya ko nahi harata, tombstone wali op zinda nahi hoti
  const oldItem = {...outbox[3], version: 1, updatedAt: '2026-12-29T14:00:00.000Z', payload: {status: 'new'}};
  const newItem = {...outbox[3], version: 2, updatedAt: '2026-12-29T14:10:00.000Z', payload: {status: 'ready'}};
  const merged = mergeOutboxItems([newItem], [oldItem]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].payload.status, 'ready', 'offline purana naya ko nahi harata');
  const tombstoned = mergeOutboxItems(
    [oldItem],
    [],
    new Map([[oldItem.operationId, Date.parse('2026-12-29T14:05:00.000Z')]]),
  );
  assert.equal(tombstoned.length, 0, 'offline tombstone op wapas nahi');

  // Payment ledger dedupe: wahi offline op dobara sync, paisa do dafa nahi
  const entry = {id: 'led_1', idempotencyKey: 'pay:ord1:2710', amountPkr: 2710};
  const once = mergePaymentLedgerIdempotent([], [entry]);
  const twice = mergePaymentLedgerIdempotent(once.merged, [entry]);
  assert.equal(once.added.length, 1);
  assert.equal(twice.added.length, 0, 'offline ledger duplicate nahi');
  assert.equal(twice.merged.length, 1);

  // Sync history had par waiting entry khamoshi se nahi girti
  const history = [
    {eventId: 'h_wait', syncStatus: 'waiting_for_internet', createdAt: '2026-12-29T14:00:00.000Z'},
    {eventId: 'h_sync1', syncStatus: 'synced_to_admin', createdAt: '2026-12-29T14:01:00.000Z'},
    {eventId: 'h_sync2', syncStatus: 'synced_to_admin', createdAt: '2026-12-29T14:02:00.000Z'},
  ] as unknown as Parameters<typeof pruneSyncHistoryEntries>[0];
  const pruned = pruneSyncHistoryEntries(history, 2);
  assert.ok(pruned.some((e) => e.eventId === 'h_wait'), 'offline waiting history mehfooz');
});

test('drill waiter offline bump sync-batch HTTP: applied, duplicate, conflict, bandish', async () => {
  const {__resetServerAuthTestHooks} = await serverModPromise;
  __resetServerAuthTestHooks();
  const fixture = makeFixture();
  fixture.orders.set('ord_bump_drill_1', {
    id: 'ord_bump_drill_1',
    orderNumber: 'DS-DRILL-1',
    status: 'preparing',
    operationalState: 'PREPARING',
    orderType: 'dine_in',
    tableId: 'tbl_3',
    totalPkr: 1600,
    orderRevision: 3,
    createdAt: '2026-12-29T13:00:00.000Z',
  });
  fixture.orders.set('ord_bump_drill_done', {
    id: 'ord_bump_drill_done',
    orderNumber: 'DS-DRILL-2',
    status: 'completed',
    operationalState: 'COMPLETED',
    orderType: 'dine_in',
    totalPkr: 900,
    orderRevision: 5,
    createdAt: '2026-12-29T12:00:00.000Z',
  });
  await installHooks(fixture);
  try {
    await withLiveServer(async (baseUrl) => {
      const bumpOp = {
        eventId: 'bump_ord_bump_drill_1_1',
        idempotencyKey: 'bump_ord_bump_drill_1_3',
        operationType: 'bump_order',
        orderId: 'ord_bump_drill_1',
        expectedRevision: 3,
        clientUpdatedAt: '2026-12-29T14:00:00.000Z',
        payload: {orderId: 'ord_bump_drill_1', tableId: 'tbl_3', note: 'Bumped by Waiter App'},
      };
      const post = (token: string | null, operations: unknown[]) =>
        fetch(`${baseUrl}/api/ops/sync-batch`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? {Authorization: `Bearer ${token}`} : {}),
          },
          body: JSON.stringify({deviceId: 'dev_drill', portal: 'waiter', operations}),
        });

      // Bina login 401, pending staff 403, rider 403
      assert.equal((await post(null, [bumpOp])).status, 401, 'bump bina login band');
      assert.equal((await post('pending-token', [bumpOp])).status, 403, 'bump pending band');
      assert.equal((await post('rider-token', [bumpOp])).status, 403, 'bump rider band');
      assert.equal(fixture.orders.get('ord_bump_drill_1')?.bumpedIncomplete, undefined);

      // Waiter bump applied, Admin exception queue wala patch
      const appliedRes = await post('waiter-token', [bumpOp]);
      assert.equal(appliedRes.status, 200, 'bump endpoint maujood aur 200');
      const applied = (await appliedRes.json()) as {results: Array<Record<string, unknown>>};
      assert.equal(applied.results[0].status, 'applied');
      const bumped = fixture.orders.get('ord_bump_drill_1');
      assert.equal(bumped?.bumpedIncomplete, true);
      assert.equal(bumped?.operationalState, 'BUMPED_INCOMPLETE');
      assert.equal(bumped?.bumpedBy, 'waiter.drill@example.test');
      assert.equal(bumped?.status, 'preparing', 'bump status nahi badalta, history mehfooz');

      // Wahi op dobara, duplicate_skipped, dohra bump nahi
      const dupRes = await post('waiter-token', [bumpOp]);
      const dup = (await dupRes.json()) as {results: Array<Record<string, unknown>>};
      assert.equal(dup.results[0].status, 'duplicate_skipped', 'bump duplicate pehchana');

      // Purani revision wala naya bump conflict, order nahi chheda
      fixture.orders.set('ord_bump_drill_1', {
        ...fixture.orders.get('ord_bump_drill_1'),
        bumpedIncomplete: false,
        operationalState: 'PREPARING',
        orderRevision: 7,
      });
      const staleRes = await post('waiter-token', [
        {...bumpOp, eventId: 'bump_stale', idempotencyKey: 'bump_ord_bump_drill_1_3b', expectedRevision: 3},
      ]);
      const stale = (await staleRes.json()) as {results: Array<Record<string, unknown>>};
      assert.equal(stale.results[0].status, 'conflict', 'bump stale revision conflict');
      assert.equal(fixture.orders.get('ord_bump_drill_1')?.bumpedIncomplete, false);

      // Completed order bump conflict, unsupported op failed saaf
      const mixedRes = await post('waiter-token', [
        {
          eventId: 'bump_done',
          idempotencyKey: 'bump_done_5',
          operationType: 'bump_order',
          orderId: 'ord_bump_drill_done',
          expectedRevision: 5,
          payload: {},
        },
        {
          eventId: 'op_unknown',
          idempotencyKey: 'op_unknown_1',
          operationType: 'rider_status',
          orderId: 'ord_bump_drill_1',
          payload: {},
        },
        {
          eventId: 'bump_missing',
          idempotencyKey: 'bump_missing_1',
          operationType: 'bump_order',
          orderId: 'ord_missing_drill',
          expectedRevision: 1,
          payload: {},
        },
      ]);
      const mixed = (await mixedRes.json()) as {results: Array<Record<string, unknown>>};
      assert.equal(mixed.results[0].status, 'conflict', 'completed bump conflict');
      assert.equal(mixed.results[1].status, 'failed', 'unsupported op jhoota applied nahi');
      assert.equal(mixed.results[2].status, 'failed', 'ghayab order failed');
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('drill pending approval flow: record, notification, HTTP bandish, approve/reject', async () => {
  const {__resetServerAuthTestHooks} = await serverModPromise;
  __resetServerAuthTestHooks();
  const fixture = makeFixture();
  await installHooks(fixture);
  try {
    // Har portal pending record: permissions sab false, data access band
    for (const portal of STAFF_APPROVAL_PORTALS) {
      const record = buildPendingStaffRecord({
        uid: 'uid_pending_drill',
        email: 'Pending.Drill@Example.Test',
        name: 'Pending Drill',
        portal,
        nowIso: '2026-12-29T14:00:00.000Z',
      });
      assert.equal(record.status, 'pending', `${portal} pending`);
      assert.equal(record.active, false);
      assert.equal(record.email, 'pending.drill@example.test');
      assert.ok(
        Object.values(record.permissions || {}).every((v) => v === false),
        `${portal} permissions sab band`,
      );
      assert.equal(resolveStaffApprovalState(record), 'pending');
      assert.equal(staffApprovalAllowsPortalData(record), false, `${portal} data band`);
      if (portal === 'admin') assert.equal(record.role, 'manager', 'admin darkhwast manager, owner nahi');
    }

    // Notification deterministic id, dobara sign-in par dohra nahi
    const notif1 = buildStaffApprovalNotification({
      uid: 'uid_pending_drill',
      email: 'pending.drill@example.test',
      portal: 'counter',
    });
    const notif2 = buildStaffApprovalNotification({
      uid: 'uid_pending_drill',
      email: 'pending.drill@example.test',
      portal: 'counter',
    });
    assert.equal(notif1.id, staffApprovalNotificationId('uid_pending_drill', 'counter'));
    assert.equal(notif1.id, notif2.id);
    assert.equal(notif1.targetAudience, 'admin');

    // Approve par access, reject par band
    const pending = buildPendingStaffRecord({
      uid: 'uid_pending_drill',
      email: 'pending.drill@example.test',
      portal: 'counter',
    });
    assert.equal(
      resolveStaffApprovalState({...pending, status: 'active', active: true}),
      'approved',
    );
    assert.equal(
      staffApprovalAllowsPortalData({...pending, status: 'active', active: true}),
      true,
    );
    assert.equal(
      resolveStaffApprovalState({...pending, status: 'revoked', active: false}),
      'rejected',
    );
    assert.equal(
      staffApprovalAllowsPortalData({...pending, status: 'revoked', active: false}),
      false,
    );

    await withLiveServer(async (baseUrl) => {
      const notify = (token: string | null) =>
        fetch(`${baseUrl}/api/notifications/staff-approval-request`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? {Authorization: `Bearer ${token}`} : {}),
          },
          body: JSON.stringify({portal: 'counter'}),
        });
      assert.equal((await notify(null)).status, 401, 'pending notify bina login band');
      const pendingRes = await notify('pending-token');
      assert.equal(pendingRes.status, 200, 'asal pending Admin ko notify kar sakta hai');
      const pendingBody = (await pendingRes.json()) as Record<string, unknown>;
      assert.equal(pendingBody.ok, true);
      assert.equal(pendingBody.pending, true);
      assert.equal((await notify('counter-token')).status, 403, 'approved staff pending notify nahi');
      assert.equal((await notify('owner-token')).status, 400, 'owner ko approval nahi chahiye');

      // Pending token staff API par 403, portal data band
      const ack = await fetch(`${baseUrl}/api/push/ack-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer pending-token'},
        body: JSON.stringify({orderId: 'ord_drill_team_a_1'}),
      });
      assert.equal(ack.status, 403, 'pending staff API band');
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});
