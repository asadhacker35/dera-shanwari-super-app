import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildUnifiedHistoryBuckets,
  chunkItems,
  filterNonOwnerAccountIds,
  isLockedOwnerEmail,
  LOCKED_OWNER_EMAIL,
  matchAccountRiderIds,
  matchAccountWaiterIds,
} from '../../src/lib/adminResetHelpers';
import {
  mergePendingOfflineOpsIntoOrders,
  mergePendingOfflineOpsIntoTables,
} from '../../src/lib/offlinePosSession';
import type {DiningTable, OrderRecord, RiderAssignment, RiderRecord, WaiterRecord} from '../../src/types';

test('locks primary owner email strictly case-insensitively', () => {
  assert.equal(isLockedOwnerEmail(LOCKED_OWNER_EMAIL), true);
  assert.equal(isLockedOwnerEmail('  DeraShanwariResturantFastFood@Gmail.Com '), true);
  assert.equal(isLockedOwnerEmail('staff@gmail.com'), false);
  assert.equal(isLockedOwnerEmail(''), false);
});

test('filterNonOwnerAccountIds never includes the locked owner doc', () => {
  const docs = [
    {id: LOCKED_OWNER_EMAIL, email: LOCKED_OWNER_EMAIL},
    {id: 'custom_owner_alias', email: LOCKED_OWNER_EMAIL.toUpperCase()},
    {id: 'staff1@gmail.com', email: 'staff1@gmail.com'},
    {id: 'rider2@gmail.com', email: 'rider2@gmail.com'},
  ];
  assert.deepEqual(filterNonOwnerAccountIds(docs), ['staff1@gmail.com', 'rider2@gmail.com']);
});

test('chunkItems splits large collections into bounded Firestore batches', () => {
  const items = Array.from({length: 950}, (_, i) => i);
  const chunks = chunkItems(items, 400);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 400);
  assert.equal(chunks[1].length, 400);
  assert.equal(chunks[2].length, 150);
});

test('matches linked waiter and rider doc IDs case-insensitively', () => {
  const waiters = [
    {id: 'w1', email: 'Ali@gmail.com'},
    {id: 'w2', email: 'other@gmail.com'},
  ];
  const riders = [
    {id: 'r1', email: 'ali@gmail.com'},
    {id: 'r2', email: 'rider@gmail.com'},
  ];
  assert.deepEqual(matchAccountWaiterIds('ALI@gmail.com', waiters), ['w1']);
  assert.deepEqual(matchAccountRiderIds('  ali@gmail.com ', riders), ['r1']);
});

test('buckets orders and deliveries cleanly into Riders, Counter, and Waiters', () => {
  const riders: RiderRecord[] = [
    {id: 'r1', name: 'Usman', phone: '03001112222', status: 'approved', isOnline: true},
  ];
  const waiters: WaiterRecord[] = [
    {id: 'w1', name: 'Bilal', email: 'bilal@gmail.com', status: 'approved'},
  ];
  const assignments: RiderAssignment[] = [
    {
      id: 'a1',
      orderId: 'o3',
      orderNumber: 'DS-3',
      riderId: 'r1',
      riderName: 'Usman',
      riderPhone: '03001112222',
      customerPhone: '03009998888',
      deliveryAddress: 'Street 1',
      totalPkr: 1500,
      collectedCashPkr: 1500,
      status: 'delivered',
      assignedAt: '2026-12-22T10:00:00Z',
    },
    {
      id: 'a2',
      orderId: 'o4',
      orderNumber: 'DS-4',
      riderId: 'r1',
      riderName: 'Usman',
      riderPhone: '03001112222',
      customerPhone: '03009997777',
      deliveryAddress: 'Street 2',
      totalPkr: 800,
      status: 'failed',
      assignedAt: '2026-12-22T11:00:00Z',
    },
  ];
  const orders: OrderRecord[] = [
    {
      id: 'o1',
      orderNumber: 'DS-1',
      channel: 'counter_app',
      orderType: 'takeaway',
      status: 'completed',
      items: [],
      subtotalPkr: 1200,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 0,
      extraChargesPkr: 0,
      totalPkr: 1200,
      paidPkr: 1200,
      paymentMethod: 'Cash',
      paymentStatus: 'paid',
      createdAt: '2026-12-22T10:00:00Z',
      updatedAt: '2026-12-22T10:00:00Z',
    },
    {
      id: 'o2',
      orderNumber: 'DS-2',
      channel: 'waiter_app',
      orderType: 'dine_in',
      serverName: 'Bilal',
      status: 'completed',
      items: [],
      subtotalPkr: 2000,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 0,
      extraChargesPkr: 0,
      totalPkr: 2000,
      paidPkr: 2000,
      paymentMethod: 'Cash',
      paymentStatus: 'paid',
      createdAt: '2026-12-22T10:05:00Z',
      updatedAt: '2026-12-22T10:05:00Z',
    },
  ];

  const buckets = buildUnifiedHistoryBuckets({orders, riders, waiters, riderAssignments: assignments});
  assert.equal(buckets.counterOrders.length, 1);
  assert.equal(buckets.counterTotalSalesPkr, 1200);
  assert.equal(buckets.waiterOrders.length, 1);
  assert.equal(buckets.waiterTotalSalesPkr, 2000);
  assert.equal(buckets.riderSummaries[0].totalAssigned, 2);
  assert.equal(buckets.riderSummaries[0].delivered, 1);
  assert.equal(buckets.riderSummaries[0].failedOrDeclined, 1);
  assert.equal(buckets.riderSummaries[0].codCollectedPkr, 1500);
  assert.equal(buckets.riderSummaries[0].codPendingPkr, 0);
});

test('Counter and root PWA manifests lock orientation to portrait instead of landscape', () => {
  const counterManifest = JSON.parse(
    fs.readFileSync(path.resolve('public/manifests/counter.webmanifest'), 'utf8'),
  ) as {orientation?: string; id?: string};
  const rootManifest = JSON.parse(
    fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'),
  ) as {orientation?: string};
  assert.equal(counterManifest.orientation, 'portrait');
  assert.equal(counterManifest.id, '/?mode=counter');
  assert.equal(rootManifest.orientation, 'portrait');
});

test('offline payment_collect replay keeps settled orders completed and cleared tables free', () => {
  const initialOrders: OrderRecord[] = [
    {
      id: 'ord_t3',
      orderNumber: 'DS-301',
      channel: 'counter_app',
      orderType: 'dine_in',
      tableId: 'tbl_3',
      status: 'preparing',
      items: [],
      subtotalPkr: 1500,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 0,
      extraChargesPkr: 0,
      totalPkr: 1500,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      createdAt: '2026-12-23T08:00:00Z',
      updatedAt: '2026-12-23T08:00:00Z',
    },
  ];
  const initialTables: DiningTable[] = [
    {
      id: 'tbl_3',
      number: '3',
      label: 'Table 3',
      floorId: 'main',
      seats: 4,
      shape: 'square',
      status: 'occupied',
      activeOrderId: 'ord_t3',
      guestCount: 3,
      occupiedSince: '2026-12-23T08:00:00Z',
    },
  ];
  const queuedOps = [
    {
      id: 'op_pay_1',
      idempotencyKey: 'paycollect:ord_t3:1',
      collectionName: 'orders' as const,
      docId: 'ord_t3',
      action: 'payment_collect' as const,
      payload: {
        orderDocId: 'ord_t3',
        completeOrderAfter: true,
        tableId: 'tbl_3',
        discountPkr: 100,
        nowIso: '2026-12-23T08:05:00Z',
      },
      createdAt: '2026-12-23T08:05:00Z',
      attempts: 0,
    },
  ];

  const mergedOrders = mergePendingOfflineOpsIntoOrders(initialOrders, queuedOps);
  const mergedTables = mergePendingOfflineOpsIntoTables(initialTables, queuedOps);

  assert.equal(mergedOrders[0].status, 'completed');
  assert.equal(mergedOrders[0].operationalState, 'COMPLETED');
  assert.equal(mergedOrders[0].paymentStatus, 'paid');
  assert.equal(mergedOrders[0].discountPkr, 100);
  assert.equal(mergedTables[0].status, 'free');
  assert.equal(mergedTables[0].activeOrderId, '');
  assert.equal(mergedTables[0].guestCount, 0);
});
