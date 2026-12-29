import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  enqueueOfflineOp,
  getOfflineOpSyncPriority,
  getOfflineOps,
  removeOfflineOp,
  sortOfflineOpsByDependency,
  type OfflineQueuedOp,
} from '../../src/lib/offlineQueue.ts';
import {
  mergePendingOfflineOpsIntoOrders,
  mergePendingOfflineOpsIntoTables,
} from '../../src/lib/offlinePosSession.ts';
import type {DiningTable, OrderRecord} from '../../src/types.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockLs = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLs,
    configurable: true,
    writable: true,
  });
  return mockLs;
}

test('sortOfflineOpsByDependency orders creates before updates, payments, assignments, tables, prints, and deletes', () => {
  const makeOp = (
    id: string,
    collectionName: string,
    action: OfflineQueuedOp['action'],
    createdAt: string,
  ): OfflineQueuedOp => ({
    id,
    idempotencyKey: id,
    collectionName,
    docId: id,
    action,
    createdAt,
    attempts: 0,
  });

  const unsorted: OfflineQueuedOp[] = [
    makeOp('del_1', 'orders', 'delete', '2026-12-28T10:00:00.000Z'),
    makeOp('pj_1', 'printJobs', 'set', '2026-12-28T09:59:00.000Z'),
    makeOp('evt_1', 'orders/o1/events', 'set', '2026-12-28T09:59:01.000Z'),
    makeOp('tbl_1', 'tables', 'update', '2026-12-28T09:58:00.000Z'),
    makeOp('ra_1', 'riderAssignments', 'set', '2026-12-28T09:57:00.000Z'),
    makeOp('pay_1', 'orders', 'payment_collect', '2026-12-28T09:56:00.000Z'),
    makeOp('upd_1', 'orders', 'update', '2026-12-28T09:55:00.000Z'),
    makeOp('set_2', 'orders', 'set', '2026-12-28T10:01:00.000Z'),
    makeOp('set_1', 'orders', 'set', '2026-12-28T10:00:30.000Z'),
  ];

  const sorted = sortOfflineOpsByDependency(unsorted);
  assert.deepEqual(
    sorted.map((o) => o.id),
    ['set_1', 'set_2', 'upd_1', 'pay_1', 'ra_1', 'tbl_1', 'pj_1', 'evt_1', 'del_1'],
  );
  assert.ok(getOfflineOpSyncPriority(sorted[0]) < getOfflineOpSyncPriority(sorted[2]));
});

test('enqueueOfflineOp coalesces set+update cleanly across Dine-In, Takeaway, and Delivery while keeping earliest createdAt', async () => {
  installMemoryLocalStorage();

  await enqueueOfflineOp({
    id: 'orders_ord_1',
    idempotencyKey: 'k1',
    collectionName: 'orders',
    docId: 'ord_1',
    action: 'set',
    createdAt: '2026-12-28T10:00:00.000Z',
    payload: {id: 'ord_1', orderType: 'dine_in', totalPkr: 1500, status: 'preparing'},
  });
  await enqueueOfflineOp({
    id: 'orders_ord_1_upd',
    idempotencyKey: 'k2',
    collectionName: 'orders',
    docId: 'ord_1',
    action: 'update',
    createdAt: '2026-12-28T10:05:00.000Z',
    payload: {kitchenPrintCount: 1, printStatus: 'printed'},
  });

  const ops = await getOfflineOps();
  assert.equal(ops.length, 1);
  assert.equal(ops[0].action, 'set');
  assert.equal(ops[0].createdAt, '2026-12-28T10:00:00.000Z');
  assert.equal(ops[0].payload?.orderType, 'dine_in');
  assert.equal(ops[0].payload?.kitchenPrintCount, 1);
  assert.equal(ops[0].payload?.totalPkr, 1500);

  await removeOfflineOp(ops[0].id);
  assert.equal((await getOfflineOps()).length, 0);
});

test('mergePendingOfflineOps preserves offline Dine-In, Takeaway, Delivery orders and occupied tables', () => {
  const ops: OfflineQueuedOp[] = [
    {
      id: 'orders_di',
      idempotencyKey: 'di',
      collectionName: 'orders',
      docId: 'ord_di',
      action: 'set',
      createdAt: '2026-12-28T10:00:00.000Z',
      attempts: 0,
      payload: {
        id: 'ord_di',
        orderNumber: 'DS-101',
        orderType: 'dine_in',
        status: 'preparing',
        tableId: 't1',
        tableLabel: 'Table 1',
        totalPkr: 2400,
        items: [],
      },
    },
    {
      id: 'orders_ta',
      idempotencyKey: 'ta',
      collectionName: 'orders',
      docId: 'ord_ta',
      action: 'set',
      createdAt: '2026-12-28T10:01:00.000Z',
      attempts: 0,
      payload: {
        id: 'ord_ta',
        orderNumber: 'DS-102',
        orderType: 'takeaway',
        status: 'preparing',
        totalPkr: 1100,
        items: [],
      },
    },
    {
      id: 'orders_dl',
      idempotencyKey: 'dl',
      collectionName: 'orders',
      docId: 'ord_dl',
      action: 'set',
      createdAt: '2026-12-28T10:02:00.000Z',
      attempts: 0,
      payload: {
        id: 'ord_dl',
        orderNumber: 'DS-103',
        orderType: 'delivery',
        status: 'preparing',
        deliveryAddress: 'Johar Town Lahore',
        totalPkr: 3200,
        items: [],
      },
    },
    {
      id: 'tables_t1',
      idempotencyKey: 't1',
      collectionName: 'tables',
      docId: 't1',
      action: 'update',
      createdAt: '2026-12-28T10:00:05.000Z',
      attempts: 0,
      payload: {status: 'occupied', activeOrderId: 'ord_di', guestCount: 4},
    },
  ];

  const baseOrders: OrderRecord[] = [];
  const mergedOrders = mergePendingOfflineOpsIntoOrders(baseOrders, ops);
  assert.equal(mergedOrders.length, 3);
  assert.deepEqual(
    mergedOrders.map((o) => o.orderType).sort(),
    ['delivery', 'dine_in', 'takeaway'],
  );
  assert.ok(mergedOrders.every((o) => o.pendingSync === true));

  const baseTables: DiningTable[] = [
    {id: 't1', floorId: 'hall', floorName: 'Hall', number: '1', shape: 'square', seats: 4, status: 'free'},
  ];
  const mergedTables = mergePendingOfflineOpsIntoTables(baseTables, ops);
  assert.equal(mergedTables[0].status, 'occupied');
  assert.equal(mergedTables[0].activeOrderId, 'ord_di');
});

test('Counter, Waiter, Admin, Customer, Rider and SW enforce offline printing and truthful auto-sync', () => {
  const counterSrc = readProjectFile('src/components/CounterApp.tsx');
  const waiterSrc = readProjectFile('src/components/WaiterApp.tsx');
  const adminCtxSrc = readProjectFile('src/context/AdminDataContext.tsx');
  const customerSrc = readProjectFile('src/components/CustomerApp.tsx');
  const riderSrc = readProjectFile('src/components/RiderApp.tsx');
  const swSrc = readProjectFile('public/sw-notifications.js');
  const viteSrc = readProjectFile('vite.config.ts');

  assert.match(counterSrc, /const offlineNow = !isOnline \|\| \(typeof navigator !== 'undefined' && !navigator\.onLine\);/);
  assert.doesNotMatch(counterSrc, /syncStatus: isOnline \? 'synced_to_admin' : 'waiting_for_internet'/);

  assert.match(waiterSrc, /window\.setInterval\(onRecover, 15_000\)/);
  assert.doesNotMatch(waiterSrc, /if \(!isLocalOfflineMode && isOnline\) \{\s*void patchSyncHistoryEntry\(orderId/);

  assert.match(adminCtxSrc, /sortOfflineOpsByDependency\(await getOfflineOps\(\)\)/);
  assert.match(adminCtxSrc, /op\.collectionName === 'printJobs'/);
  assert.match(adminCtxSrc, /op\.collectionName === 'riderAssignments'/);
  assert.match(adminCtxSrc, /sqlErr\.status !== 408 && sqlErr\.status !== 429 && sqlErr\.status !== 401/);
  assert.match(adminCtxSrc, /checkServerConnectivity\(\)/);

  assert.match(customerSrc, /window\.setInterval\(onRecover, 15_000\)/);
  assert.match(riderSrc, /window\.setInterval\(onRecover, 15_000\)/);

  assert.match(swSrc, /manifests\/counter\.webmanifest/);
  assert.match(swSrc, /manifests\/waiter\.webmanifest/);
  assert.match(swSrc, /manifests\/rider\.webmanifest/);
  assert.match(swSrc, /manifests\/admin\.webmanifest/);
  assert.match(viteSrc, /woff2\?\|svg\|png/);
});

test('Dera-Shanwari-Admin handles non-JSON/HTML responses explicitly and keeps dark mode contrast tokens safe', () => {
  const apiClient = readProjectFile(
    'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/services/ApiClient.java',
  );
  const orderRepo = readProjectFile(
    'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/repositories/OrderRepository.java',
  );
  const colorsLight = readProjectFile('Dera-Shanwari-Admin/app/src/main/res/values/colors.xml');
  const colorsDark = readProjectFile('Dera-Shanwari-Admin/app/src/main/res/values-night/colors.xml');
  const themes = readProjectFile('Dera-Shanwari-Admin/app/src/main/res/values/themes.xml');
  const financeXml = readProjectFile('Dera-Shanwari-Admin/app/src/main/res/layout/fragment_finance.xml');
  const mainXml = readProjectFile('Dera-Shanwari-Admin/app/src/main/res/layout/activity_main.xml');

  assert.match(apiClient, /isHtmlBody\(contentType, respStr\)/);
  assert.match(orderRepo, /root\.optJSONArray\("data"\)/);
  assert.match(orderRepo, /trimmed\.startsWith\("\["\)/);
  assert.match(orderRepo, /Server returned a web page instead of orders JSON/);

  // 9.5 round: brand primary chaaron mein narangi #D9480F, us par likhai safed
  // light aur night dono mein, warna gehra rang narangi par parha nahi jata.
  assert.match(colorsLight, /name="brand_primary">#D9480F/);
  assert.match(colorsDark, /name="brand_primary">#D9480F/);
  assert.match(colorsLight, /name="on_brand_primary">#FFFFFF/);
  assert.match(colorsDark, /name="on_brand_primary">#FFFFFF/);
  assert.match(themes, /name="android:textColor">@color\/on_brand_primary/);
  assert.match(themes, /name="android:textColor">@color\/white/);
  assert.match(financeXml, /chip_period_bg/);
  assert.match(financeXml, /chip_period_text/);
  assert.match(financeXml, /id="@\+id\/txtFinNet"[^>]*android:textColor="@color\/ds_text"/);
  assert.match(mainXml, /app:itemIconTint="@color\/bottom_nav_tint"/);
  assert.match(mainXml, /app:itemTextColor="@color\/bottom_nav_tint"/);
});
