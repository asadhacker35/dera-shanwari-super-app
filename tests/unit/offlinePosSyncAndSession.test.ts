import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  hasCachedCounterAccess,
  mergePendingOfflineOpsIntoOrders,
  mergePendingOfflineOpsIntoTables,
  resolveOfflineStaffProfile,
} from '../../src/lib/offlinePosSession';
import {isRecordActive} from '../../src/lib/staffRoles';
import type {DiningTable, OrderRecord} from '../../src/types';
import type {OfflineQueuedOp} from '../../src/lib/offlineQueue';

const ROOT = process.cwd();

test('1. Offline Counter staff cached session is preserved with roles & release-table permission', () => {
  const restored = resolveOfflineStaffProfile({
    uid: 'uid_counter_1',
    emailVerified: true,
    isOwner: false,
    cachedSession: {
      uid: 'uid_counter_1',
      email: 'alihassan724466@gmail.com',
      name: 'Azan Ali',
      role: 'counter',
      roles: ['counter', 'waiter', 'rider'],
      canManageOffers: false,
      canReleaseTables: true,
      active: true,
      cachedAt: '2026-12-22T10:00:00.000Z',
    },
  });

  assert.ok(restored, 'Matching verified non-owner cached Counter session should hydrate offline');
  assert.equal(restored.role, 'counter');
  assert.deepEqual(restored.roles, ['counter', 'waiter', 'rider']);
  assert.equal(restored.canReleaseTables, true);
  assert.equal(hasCachedCounterAccess(restored), true);
});

test('2. Offline cached session NEVER elevates non-owner to Owner or mismatched UID', () => {
  const ownerAttempt = resolveOfflineStaffProfile({
    uid: 'uid_attacker',
    emailVerified: true,
    isOwner: false,
    cachedSession: {
      uid: 'uid_attacker',
      email: 'staff@gmail.com',
      name: 'Fake Owner',
      role: 'owner',
      roles: ['owner'],
      active: true,
      cachedAt: '2026-12-22T10:00:00.000Z',
    },
  });
  assert.equal(ownerAttempt, null, 'Owner role in cached session must never be restored via non-owner path');

  const wrongUid = resolveOfflineStaffProfile({
    uid: 'uid_other',
    emailVerified: true,
    isOwner: false,
    cachedSession: {
      uid: 'uid_counter_1',
      email: 'staff@gmail.com',
      name: 'Counter',
      role: 'counter',
      active: true,
      cachedAt: '2026-12-22T10:00:00.000Z',
    },
  });
  assert.equal(wrongUid, null, 'Mismatched UID must never hydrate cached staff session');

  const unverified = resolveOfflineStaffProfile({
    uid: 'uid_counter_1',
    emailVerified: false,
    isOwner: false,
    cachedSession: {
      uid: 'uid_counter_1',
      email: 'staff@gmail.com',
      name: 'Counter',
      role: 'counter',
      active: true,
      cachedAt: '2026-12-22T10:00:00.000Z',
    },
  });
  assert.equal(unverified, null, 'Unverified email must never hydrate cached staff session');
});

test('3. Multi-role Counter+Waiter+Rider staff keeps Counter POS access offline', () => {
  assert.equal(
    hasCachedCounterAccess({
      uid: 'uid_multi',
      email: 'kamran@gmail.com',
      name: 'Kamran',
      role: 'waiter',
      roles: ['counter', 'rider', 'waiter'],
      active: true,
    }),
    true,
  );
  assert.equal(
    hasCachedCounterAccess({
      uid: 'uid_waiter_only',
      email: 'waiter@gmail.com',
      name: 'Waiter Only',
      role: 'waiter',
      roles: ['waiter'],
      active: true,
    }),
    false,
  );
});

test('4. Pending IndexedDB offline order & table ops rehydrate cleanly on cold offline boot', () => {
  const existingOrders: OrderRecord[] = [];
  const existingTables: DiningTable[] = [
    {
      id: 'table_3',
      floorId: 'hall',
      floorName: 'Hall',
      number: '3',
      shape: 'square',
      seats: 4,
      status: 'free',
    },
  ];

  const queuedOps: OfflineQueuedOp[] = [
    {
      id: 'orders_cnt_off_1',
      idempotencyKey: 'orders:cnt_off_1:1',
      collectionName: 'orders',
      docId: 'cnt_off_1',
      action: 'set',
      createdAt: '2026-12-22T12:00:00.000Z',
      attempts: 0,
      payload: {
        id: 'cnt_off_1',
        orderNumber: 'DS-9001-OFF',
        channel: 'counter_pos',
        orderType: 'dine_in',
        status: 'preparing',
        tableId: 'table_3',
        tableLabel: 'Table 3',
        guestCount: 2,
        items: [{lineId: 'l1', menuItemId: 'm1', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1500, lineTotalPkr: 1500}],
        subtotalPkr: 1500,
        totalPkr: 1500,
        paymentMethod: 'Cash',
        paymentStatus: 'unpaid',
        createdAt: '2026-12-22T12:00:00.000Z',
        updatedAt: '2026-12-22T12:00:00.000Z',
      },
    },
    {
      id: 'orders_cnt_off_1_upd',
      idempotencyKey: 'orders:cnt_off_1:2',
      collectionName: 'orders',
      docId: 'cnt_off_1',
      action: 'update',
      createdAt: '2026-12-22T12:01:00.000Z',
      attempts: 0,
      payload: {
        totalPkr: 2100,
        subtotalPkr: 2100,
        orderRevision: 2,
      },
    },
    {
      id: 'tables_table_3_occ',
      idempotencyKey: 'tables:table_3:1',
      collectionName: 'tables',
      docId: 'table_3',
      action: 'update',
      createdAt: '2026-12-22T12:00:05.000Z',
      attempts: 0,
      payload: {
        status: 'occupied',
        activeOrderId: 'cnt_off_1',
        guestCount: 2,
      },
    },
  ];

  const mergedOrders = mergePendingOfflineOpsIntoOrders(existingOrders, queuedOps);
  assert.equal(mergedOrders.length, 1);
  assert.equal(mergedOrders[0].id, 'cnt_off_1');
  assert.equal(mergedOrders[0].orderNumber, 'DS-9001-OFF');
  assert.equal(mergedOrders[0].totalPkr, 2100);
  assert.equal(mergedOrders[0].pendingSync, true);

  const mergedTables = mergePendingOfflineOpsIntoTables(existingTables, queuedOps);
  assert.equal(mergedTables.length, 1);
  assert.equal(mergedTables[0].status, 'occupied');
  assert.equal(mergedTables[0].activeOrderId, 'cnt_off_1');
});

test('5. Legacy active staff record without explicit status remains eligible for cloud sync', () => {
  assert.equal(isRecordActive({active: true, status: undefined as unknown as 'active'}), true);
  assert.equal(isRecordActive({active: true, status: 'active'}), true);
  assert.equal(isRecordActive({active: true, status: 'revoked'}), false);
  assert.equal(isRecordActive({active: false, status: 'active'}), false);
});

test('6. All README documented manifests, docs, single SW, and Kitchen/Rider/Admin portals exist', () => {
  const requiredFiles = [
    'public/sw-notifications.js',
    'public/manifests/customer.webmanifest',
    'public/manifests/counter.webmanifest',
    'public/manifests/waiter.webmanifest',
    'public/manifests/rider.webmanifest',
    'public/manifests/admin.webmanifest',
    'docs/DEPLOYMENT_GUIDE.md',
    'docs/KNOWN_ISSUES.md',
    'docs/PRINTING_RAWBT_SETUP.md',
    'docs/ORDER_STATE_MACHINE.md',
    'docs/ROLE_PERMISSION_MATRIX.md',
    'docs/SECURITY_ARCHITECTURE.md',
    'src/components/KitchenDisplayView.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
    'src/components/AdminLayout.tsx',
  ];
  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Expected README artifact to exist: ${rel}`);
  }

  const adminCtxSrc = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(adminCtxSrc, /resolveOfflineStaffProfile/);
  assert.match(adminCtxSrc, /mergePendingOfflineOpsIntoOrders/);
  assert.match(adminCtxSrc, /patchSyncHistoryEntry\(op\.docId/);
});
