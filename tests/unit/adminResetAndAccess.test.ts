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
import type {OrderRecord, RiderAssignment, RiderRecord, WaiterRecord} from '../../src/types';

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

test('Counter PWA manifest locks orientation to portrait instead of landscape', () => {
  const manifestPath = path.resolve('public/manifests/counter.webmanifest');
  const raw = fs.readFileSync(manifestPath, 'utf8');
  const parsed = JSON.parse(raw) as {orientation?: string};
  assert.equal(parsed.orientation, 'portrait');
});
