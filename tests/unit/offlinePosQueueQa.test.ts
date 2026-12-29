import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, {beforeEach} from 'node:test';
import {
  enqueueOfflineOp,
  getOfflineOps,
  isPermanentSyncError,
  listDeadLetterOps,
  markOfflineOpDeadLetter,
  mergeOfflineOpLists,
  removeOfflineOp,
  requeueDeadLetterOps,
  setOfflineQueueOwner,
  summarizeOfflineOps,
  updateOfflineOpRetry,
  type OfflineQueuedOp,
} from '../../src/lib/offlineQueue';
import {
  createOutboxRecord,
  listOutboxItems,
  markOutboxItemRetry,
  putOutboxItem,
} from '../../src/lib/offlineOutbox';
import {planOfflineFlush, pruneSyncHistoryEntries} from '../../src/lib/offlineSyncEngine';
import {
  createTableAddItemsOp,
  mergePendingOfflineOpsIntoOrders,
  mergePendingOfflineOpsIntoTables,
} from '../../src/lib/offlinePosSession';
import {mergeOrdersMonotonic} from '../../src/lib/persistentCache';
import type {DiningTable, OrderRecord} from '../../src/types';

/* Fake IndexedDB + localStorage: asal IDB raasta chalta hai, memory nahi. */
class FakeLocalStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return Array.from(this.map.keys())[i] ?? null;
  }
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

type StoreMap = Map<string, Record<string, unknown>>;
const fakeDbs = new Map<string, Map<string, {keyPath: string; rows: StoreMap}>>();

function makeFakeIndexedDb() {
  return {
    open(name: string) {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (!fakeDbs.has(name)) fakeDbs.set(name, new Map());
        const stores = fakeDbs.get(name) as Map<string, {keyPath: string; rows: StoreMap}>;
        const db = {
          objectStoreNames: {contains: (n: string) => stores.has(n)},
          createObjectStore(n: string, opts: {keyPath: string}) {
            stores.set(n, {keyPath: opts.keyPath, rows: new Map()});
            return {};
          },
          transaction(storeName: string) {
            const tx: Record<string, unknown> = {};
            const store = stores.get(storeName);
            if (!store) throw new Error(`no store ${storeName}`);
            tx.objectStore = () => ({
              put(value: Record<string, unknown>) {
                store.rows.set(String(value[store.keyPath]), structuredClone(value));
                return {};
              },
              delete(key: string) {
                store.rows.delete(String(key));
                return {};
              },
              get(key: string) {
                const r: Record<string, unknown> = {};
                queueMicrotask(() => {
                  const row = store.rows.get(String(key));
                  r.result = row ? structuredClone(row) : undefined;
                  (r.onsuccess as (() => void) | undefined)?.();
                });
                return r;
              },
              getAll() {
                const r: Record<string, unknown> = {};
                queueMicrotask(() => {
                  r.result = Array.from(store.rows.values()).map((row) => structuredClone(row));
                  (r.onsuccess as (() => void) | undefined)?.();
                });
                return r;
              },
              openCursor() {
                const r: Record<string, unknown> = {};
                queueMicrotask(() => {
                  r.result = null;
                  (r.onsuccess as (() => void) | undefined)?.();
                });
                return r;
              },
            });
            queueMicrotask(() => {
              (tx.oncomplete as (() => void) | undefined)?.();
            });
            return tx;
          },
          close() {},
        };
        req.result = db;
        (req.onupgradeneeded as (() => void) | undefined)?.();
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };
}

const ls = new FakeLocalStorage();
beforeEach(() => {
  ls.clear();
  fakeDbs.clear();
  (globalThis as Record<string, unknown>).localStorage = ls;
  (globalThis as Record<string, unknown>).indexedDB = makeFakeIndexedDb();
  setOfflineQueueOwner('uid_azan', 'Azan Ali');
});

const ORDER_PAYLOAD = {
  id: 'ord_ctr_test1',
  orderNumber: 'DS-1001',
  tableId: 'tbl_5',
  tableLabel: 'Table 5',
  serverName: 'Azan Ali',
  items: [
    {itemId: 'karahi', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1450, lineTotalPkr: 1450},
    {itemId: 'roti', name: 'Roti', quantity: 4, unitPricePkr: 30, lineTotalPkr: 120},
  ],
  totalPkr: 1570,
  orderRevision: 1,
  createdAt: '2026-12-27T18:05:00.000Z',
  updatedAt: '2026-12-27T18:05:00.000Z',
};

async function enqueueOrder() {
  return enqueueOfflineOp({
    id: 'orders_ord_ctr_test1_1',
    idempotencyKey: 'orders:ord_ctr_test1:1766857500000',
    collectionName: 'orders',
    docId: 'ord_ctr_test1',
    action: 'set',
    payload: {...ORDER_PAYLOAD},
    createdAt: '2026-12-27T18:05:00.000Z',
  });
}

test('1. Network band order cache mein asal date time, table, item, quantity, price, staff, unique ID ke saath', async () => {
  const op = await enqueueOrder();
  assert.equal(op.ownerUid, 'uid_azan');
  assert.equal(op.staffName, 'Azan Ali');
  assert.equal(op.createdAt, '2026-12-27T18:05:00.000Z');
  assert.equal(op.idempotencyKey, 'orders:ord_ctr_test1:set');
  const ops = await getOfflineOps();
  assert.equal(ops.length, 1);
  const payload = ops[0].payload as typeof ORDER_PAYLOAD;
  assert.equal(payload.tableLabel, 'Table 5');
  assert.equal(payload.items[0].name, 'Chicken Karahi');
  assert.equal(payload.items[1].quantity, 4);
  assert.equal(payload.items[0].unitPricePkr, 1450);
  assert.equal(payload.totalPkr, 1570);
});

test('2. App band karke kholna: localStorage mirror ghayab ho to bhi IndexedDB se order wapas', async () => {
  await enqueueOrder();
  ls.removeItem('dera_shanwari_offline_sync_queue_v2');
  const ops = await getOfflineOps();
  assert.equal(ops.length, 1, 'IndexedDB asal store hai, sirf memory/mirror nahi');
  assert.equal(ops[0].docId, 'ord_ctr_test1');
});

test('3. Duplicate nahi banta: wahi idempotencyKey dobara enqueue par aik hi op', async () => {
  await enqueueOrder();
  await enqueueOrder();
  assert.equal((await getOfflineOps()).length, 1);

  const addOp = createTableAddItemsOp({
    orderId: 'ord_ctr_test1',
    tableId: 'tbl_5',
    tableLabel: 'Table 5',
    items: [{itemId: 'chai', name: 'Chai', quantity: 2, unitPricePkr: 100}],
    idempotencyKey: 'add_key_1',
    ownerUid: 'uid_azan',
    staffName: 'Azan Ali',
  });
  await enqueueOfflineOp(addOp);
  await enqueueOfflineOp(addOp);
  const ops = await getOfflineOps();
  assert.equal(ops.filter((o) => o.action === 'table_add_items').length, 1);
});

test('4. Queue staff uid se bandhi: doosra staff automatic sync nahi karega', async () => {
  await enqueueOrder();
  const ops = await getOfflineOps();
  const ownPlan = planOfflineFlush(ops, 'uid_azan');
  assert.equal(ownPlan.ready.length, 1);
  const otherPlan = planOfflineFlush(ops, 'uid_doosra');
  assert.equal(otherPlan.ready.length, 0);
  assert.equal(otherPlan.otherOwner.length, 1);
  const legacy: OfflineQueuedOp = {
    id: 'legacy1',
    idempotencyKey: 'orders:old:set',
    collectionName: 'orders',
    docId: 'old',
    action: 'set',
    createdAt: '2026-12-26T10:00:00.000Z',
    attempts: 0,
  };
  assert.equal(planOfflineFlush([legacy], 'uid_azan').otherOwner.length, 1);
  assert.deepEqual(summarizeOfflineOps(ops, 'uid_doosra'), {
    pending: 0,
    deadLetter: 0,
    otherOwner: 1,
    total: 1,
  });
});

test('5. Fail par backoff, 10 try ke baad dead-letter, khamoshi se delete nahi, retry haath se', async () => {
  const op = await enqueueOrder();
  let last = await updateOfflineOpRetry(op.id, 'network down');
  assert.equal(last?.attempts, 1);
  assert.ok(last?.nextRetryAt && Date.parse(last.nextRetryAt) > Date.now());
  const waiting = planOfflineFlush(await getOfflineOps(), 'uid_azan');
  assert.equal(waiting.waitingBackoff.length, 1);
  assert.equal(planOfflineFlush(await getOfflineOps(), 'uid_azan', Date.now(), true).ready.length, 1);

  for (let i = 0; i < 9; i += 1) {
    last = await updateOfflineOpRetry(op.id, 'network down');
  }
  assert.equal(last?.status, 'dead_letter');
  assert.equal((await getOfflineOps()).length, 1, 'dead-letter delete nahi hota');
  assert.equal((await listDeadLetterOps()).length, 1);
  assert.equal(planOfflineFlush(await getOfflineOps(), 'uid_azan').deadLetter.length, 1);

  const requeued = await requeueDeadLetterOps('uid_doosra', 'Doosra Staff');
  assert.equal(requeued, 1);
  const ops = await getOfflineOps();
  assert.equal(ops[0].status, 'pending');
  assert.equal(ops[0].ownerUid, 'uid_doosra');
  assert.equal(ops[0].attempts, 0);
});

test('6. Permission/not-found pakki nakami dead-letter hai, transient nahi', async () => {
  assert.equal(isPermanentSyncError('permission-denied', 'no'), true);
  assert.equal(isPermanentSyncError('not-found', 'gone'), true);
  assert.equal(isPermanentSyncError('unavailable', 'network'), false);
  const op = await enqueueOrder();
  await markOfflineOpDeadLetter(op.id, 'Sync ruk gaya (permission-denied)');
  const ops = await getOfflineOps();
  assert.equal(ops.length, 1);
  assert.equal(ops[0].status, 'dead_letter');
  assert.match(ops[0].deadLetterReason || '', /permission-denied/);
});

test('7. Sync shuda op purani mirror copy se zinda nahi hoti (tombstone)', async () => {
  const op = await enqueueOrder();
  const staleCopy = JSON.stringify([op]);
  await removeOfflineOp(op.id);
  assert.equal((await getOfflineOps()).length, 0);
  ls.setItem('dera_shanwari_offline_sync_queue_v2', staleCopy);
  assert.equal((await getOfflineOps()).length, 0);
});

test('8. Mirror/IDB merge version se: purana naya ko nahi harata', () => {
  const base: OfflineQueuedOp = {
    id: 'op1',
    idempotencyKey: 'k1',
    collectionName: 'orders',
    docId: 'o1',
    action: 'update',
    payload: {totalPkr: 100},
    createdAt: '2026-12-27T10:00:00.000Z',
    attempts: 0,
    version: 1,
    updatedAt: '2026-12-27T10:00:00.000Z',
  };
  const newer = {...base, payload: {totalPkr: 200}, version: 3, updatedAt: '2026-12-27T10:05:00.000Z'};
  const merged = mergeOfflineOpLists([newer], [base]);
  assert.equal((merged[0].payload as {totalPkr: number}).totalPkr, 200);
});

test('9. Cold-start replay: offline add item, clear table, purana payload nayi haalat nahi kuchalta', async () => {
  const existing = {
    id: 'ord_ctr_test1',
    firestoreDocId: 'ord_ctr_test1',
    orderNumber: 'DS-1001',
    status: 'preparing',
    items: ORDER_PAYLOAD.items.map((l, i) => ({lineId: `l${i}`, ...l})),
    subtotalPkr: 1570,
    totalPkr: 1570,
    remainingBalancePkr: 1570,
    orderRevision: 5,
    createdAt: ORDER_PAYLOAD.createdAt,
    updatedAt: '2026-12-27T18:10:00.000Z',
  } as unknown as OrderRecord;

  const addOp = {
    ...createTableAddItemsOp({
      orderId: 'ord_ctr_test1',
      tableId: 'tbl_5',
      items: [{itemId: 'chai', name: 'Chai', quantity: 2, unitPricePkr: 100}],
      idempotencyKey: 'add_key_9',
      ownerUid: 'uid_azan',
      staffName: 'Azan Ali',
      createdAt: '2026-12-27T18:12:00.000Z',
    }),
    attempts: 0,
  } as OfflineQueuedOp;
  const merged = mergePendingOfflineOpsIntoOrders([existing], [addOp]);
  assert.equal(merged[0].items.length, 3);
  assert.equal(merged[0].totalPkr, 1770);
  assert.equal(merged[0].pendingSync, true);
  const replayedAgain = mergePendingOfflineOpsIntoOrders(merged, [addOp]);
  assert.equal(replayedAgain[0].items.length, 3, 'replay dobara item nahi jodta');
  assert.equal(replayedAgain[0].totalPkr, 1770);

  const staleOp: OfflineQueuedOp = {
    id: 'stale1',
    idempotencyKey: 'orders:ord_ctr_test1:update',
    collectionName: 'orders',
    docId: 'ord_ctr_test1',
    action: 'update',
    payload: {totalPkr: 10, orderRevision: 2, updatedAt: '2026-12-27T18:01:00.000Z'},
    createdAt: '2026-12-27T18:01:00.000Z',
    attempts: 0,
    ownerUid: 'uid_azan',
  };
  const guarded = mergePendingOfflineOpsIntoOrders([existing], [staleOp]);
  assert.equal(guarded[0].totalPkr, 1570, 'purana order naye ko nahi harata');

  const clearOp: OfflineQueuedOp = {
    id: 'pay1',
    idempotencyKey: 'paycollect:ord_ctr_test1:1',
    collectionName: 'orders',
    docId: 'ord_ctr_test1',
    action: 'payment_collect',
    payload: {
      orderDocId: 'ord_ctr_test1',
      completeOrderAfter: true,
      tableId: 'tbl_5',
      nowIso: '2026-12-27T18:20:00.000Z',
    },
    createdAt: '2026-12-27T18:20:00.000Z',
    attempts: 0,
    ownerUid: 'uid_azan',
  };
  const clearedOrders = mergePendingOfflineOpsIntoOrders([existing], [clearOp]);
  assert.equal(clearedOrders[0].status, 'completed');
  const table = {
    id: 'tbl_5',
    number: 5,
    status: 'occupied',
    activeOrderId: 'ord_ctr_test1',
    updatedAt: '2026-12-27T18:10:00.000Z',
  } as unknown as DiningTable;
  const clearedTables = mergePendingOfflineOpsIntoTables([table], [clearOp]);
  assert.equal(clearedTables[0].status, 'free');
  assert.equal(clearedTables[0].activeOrderId, '');
});

test('10. Persistent cache merge orderRevision parhta hai, ghari aage wala purana nahi jeet-ta', () => {
  const newer = {
    id: 'o1',
    orderRevision: 5,
    totalPkr: 2000,
    createdAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T10:05:00.000Z',
  } as unknown as OrderRecord;
  const staleClockAhead = {
    id: 'o1',
    orderRevision: 2,
    totalPkr: 500,
    createdAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T23:59:00.000Z',
  } as unknown as OrderRecord;
  assert.equal(mergeOrdersMonotonic([newer], [staleClockAhead])[0].totalPkr, 2000);
  assert.equal(mergeOrdersMonotonic([staleClockAhead], [newer])[0].totalPkr, 2000);
});

test('11. Network on automatic sync simulation: Admin record date time item staff ke saath, duplicate nahi', async () => {
  await enqueueOrder();
  // AdminDataContext flush ka unit-level namuna: plan ready, server par
  // docId/idempotencyKey se aik hi record, phir op remove.
  const server = new Map<string, Record<string, unknown>>();
  const appliedKeys = new Set<string>();
  const flushOnce = async () => {
    const plan = planOfflineFlush(await getOfflineOps(), 'uid_azan', Date.now(), true);
    for (const op of plan.ready) {
      if (!appliedKeys.has(op.idempotencyKey)) {
        appliedKeys.add(op.idempotencyKey);
        server.set(op.docId, {
          ...(op.payload || {}),
          offlineCreatedAt: op.createdAt,
          staffName: op.staffName,
          ownerUid: op.ownerUid,
        });
      }
      await removeOfflineOp(op.id);
    }
  };
  await flushOnce();
  await flushOnce();
  assert.equal(server.size, 1, 'duplicate Admin record nahi bana');
  const record = server.get('ord_ctr_test1') as Record<string, unknown>;
  assert.equal(record.offlineCreatedAt, '2026-12-27T18:05:00.000Z');
  assert.equal(record.staffName, 'Azan Ali');
  assert.equal((record.items as unknown[]).length, 2);
  assert.equal((await getOfflineOps()).length, 0, 'sync ke baad Counter queue khali');
});

test('12. Sync history had par waiting/dead-letter entry khamoshi se nahi girti', () => {
  const entries = Array.from({length: 300}, (_, i) => ({
    eventId: `e${i}`,
    localRecordId: `e${i}`,
    portal: 'counter' as const,
    operationType: 'create_order' as const,
    deviceId: 'd1',
    createdAt: `2026-12-27T10:${String(i % 60).padStart(2, '0')}:00.000Z`,
    syncStatus: (i === 0
      ? 'dead_letter'
      : i === 1
        ? 'waiting_for_internet'
        : 'synced_to_admin') as 'dead_letter' | 'waiting_for_internet' | 'synced_to_admin',
    printStatus: 'not_printed' as const,
    retryCount: 0,
  }));
  const pruned = pruneSyncHistoryEntries(entries, 250);
  assert.ok(pruned.some((e) => e.syncStatus === 'dead_letter'));
  assert.ok(pruned.some((e) => e.syncStatus === 'waiting_for_internet'));
});

test('13. Rider outbox bhi IDB se wapas, retry had par dead-letter, uid filter', async () => {
  const item = createOutboxRecord({
    entityId: 'assign1',
    collectionName: 'riderAssignments',
    type: 'set',
    payload: {status: 'delivered'},
    sourcePortal: 'rider',
    userId: 'uid_rider1',
  });
  await putOutboxItem(item);
  ls.removeItem('dera_ops_outbox_mirror_v2');
  const listed = await listOutboxItems('rider', 'uid_rider1');
  assert.equal(listed.length, 1);
  assert.equal((await listOutboxItems('rider', 'uid_doosra')).length, 0);
  let current = listed[0];
  for (let i = 0; i < 10; i += 1) {
    current = await markOutboxItemRetry(current, 'network down');
  }
  assert.equal(current.syncState, 'dead_letter');
  assert.equal((await listOutboxItems('rider')).length, 1, 'dead-letter delete nahi');
});

test('14. Source saboot: flush dead-letter + Admin alert, Counter banner sirf count', () => {
  const root = process.cwd();
  const admin = fs.readFileSync(path.join(root, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(admin, /markOfflineOpDeadLetter/);
  assert.match(admin, /enqueueDeadLetterAdminAlert/);
  assert.match(admin, /planOfflineFlush\(ops, user\?\.uid/);
  assert.match(admin, /op\.action === 'table_add_items'/);
  assert.match(admin, /setOfflineQueueOwner\(user\?\.uid/);
  const catchBlock = admin.slice(admin.indexOf('isPermanentSyncError(code, msg)'));
  assert.doesNotMatch(
    catchBlock.slice(0, 1200),
    /removeOfflineOp\(op\.id\)/,
    'permission par khamoshi se delete band hai',
  );

  const counter = fs.readFileSync(path.join(root, 'src/components/CounterApp.tsx'), 'utf8');
  assert.match(counter, /data-testid="counter-offline-banner"/);
  assert.match(counter, /queueOfflineAdd/);
  assert.match(counter, /createTableAddItemsOp/);
  const banner = counter.slice(
    counter.indexOf('counter-offline-banner'),
    counter.indexOf('counter-offline-banner') + 2600,
  );
  assert.doesNotMatch(banner, /totalPkr|formatPkr|Total Sale/i, 'banner mein paisa/total sale nahi');
});
