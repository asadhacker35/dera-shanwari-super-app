import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// QA Developer, 27 Dec 2026. Zahid hukum: offline POS cache, app band ya
// phone restart par order mehfooz, network on automatic sync Admin ko
// date time item ke saath, duplicate nahi, fail retry aur baqi ishara.
// Functional test localStorage mirror par chalte hain (IndexedDB node mein
// nahi), restart ka matlab hai storage se dobara parhna, memory se nahi.

const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const {enqueueOfflineOp, getOfflineOps, removeOfflineOp, updateOfflineOpRetry} =
  await import('../../src/lib/offlineQueue.ts');
const {mergeOrdersMonotonic} = await import('../../src/lib/persistentCache.ts');

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const adminContext = read('src/context/AdminDataContext.tsx');
const counterApp = read('src/components/CounterApp.tsx');
const offlineLibs =
  read('src/lib/offlineQueue.ts') +
  read('src/lib/offlineOutbox.ts') +
  read('src/lib/offlineSyncEngine.ts') +
  read('src/lib/offlinePosSession.ts');

const orderOp = {
  id: 'qa-offline-op-1',
  idempotencyKey: 'qa-offline-order-1',
  collectionName: 'orders',
  docId: 'qa-offline-order-1',
  action: 'set' as const,
  createdAt: '2026-12-27T18:00:00.000Z',
  payload: {
    orderNumber: 'QA-1',
    tableId: 'table-5',
    tableLabel: 'Table 5',
    staffName: 'Counter Staff',
    createdAt: '2026-12-27T18:00:00.000Z',
    items: [{itemId: 'karahi', name: 'Chicken Karahi', quantity: 2, unitPricePkr: 2200}],
    totalPkr: 4400,
  },
};

test('network band: offline order cache mein date time table item staff ke saath mehfooz', async () => {
  store.clear();
  await enqueueOfflineOp(orderOp);
  const ops = await getOfflineOps();
  assert.equal(ops.length, 1);
  assert.equal(ops[0].createdAt, '2026-12-27T18:00:00.000Z');
  assert.equal(ops[0].idempotencyKey, 'qa-offline-order-1');
  const payload = ops[0].payload as Record<string, unknown>;
  assert.equal(payload.tableLabel, 'Table 5');
  assert.equal(payload.staffName, 'Counter Staff');
  assert.deepEqual(payload.items, orderOp.payload.items);
});

test('app band restart: cache se dobara kholne par order ghayab nahi', async () => {
  // Restart saboot: sirf storage mein likha hai, dobara parhne par wahi mile
  const raw = [...store.values()].join('');
  assert.match(raw, /qa-offline-order-1/);
  assert.match(raw, /Chicken Karahi/);
  const opsAfterRestart = await getOfflineOps();
  assert.equal(opsAfterRestart.length, 1);
  assert.equal(opsAfterRestart[0].docId, 'qa-offline-order-1');
});

test('duplicate rok: wahi order dobara queue ho to aik hi op rahe', async () => {
  await enqueueOfflineOp(orderOp);
  await enqueueOfflineOp({...orderOp, id: 'qa-offline-op-1-retry'});
  const ops = await getOfflineOps();
  const sameOrder = ops.filter((o) => o.idempotencyKey === 'qa-offline-order-1');
  assert.equal(sameOrder.length, 1, 'wahi idempotencyKey par do op ban gaye, sync par duplicate hoga');
});

test('fail retry: sync fail par op delete nahi, attempts aur nextRetryAt barhta hai', async () => {
  const before = (await getOfflineOps())[0];
  await updateOfflineOpRetry(before.id, 'network timeout');
  const after = (await getOfflineOps()).find((o) => o.id === before.id);
  assert.notEqual(after, undefined, 'fail par op ghayab ho gaya');
  assert.equal((after?.attempts || 0) > (before.attempts || 0), true);
  assert.match(String(after?.lastError || ''), /network timeout/);
  assert.equal(Date.parse(String(after?.nextRetryAt)) > Date.now(), true);
});

test('sync ho jaye to op queue se hat ti hai, dobara sync duplicate nahi', async () => {
  const ops = await getOfflineOps();
  for (const op of ops) await removeOfflineOp(op.id);
  assert.equal((await getOfflineOps()).length, 0);
});

test('purana naya ko nahi harata: orderRevision zyada wala order mehfooz', () => {
  const newer = {
    id: 'qa-ord-rev',
    orderRevision: 5,
    revision: 5,
    totalPkr: 5000,
    createdAt: '2026-12-27T18:00:00.000Z',
    updatedAt: '2026-12-27T18:10:00.000Z',
  };
  const older = {
    id: 'qa-ord-rev',
    orderRevision: 2,
    revision: 2,
    totalPkr: 2000,
    createdAt: '2026-12-27T18:00:00.000Z',
    updatedAt: '2026-12-27T18:05:00.000Z',
  };
  const merged = mergeOrdersMonotonic(
    [newer] as never,
    [older] as never,
  ) as unknown as Array<Record<string, unknown>>;
  assert.equal(merged.length, 1);
  assert.equal(merged[0].totalPkr, 5000);
  // Asal field orderRevision hai, sirf revision par bharosa khatra hai
  const cacheSrc = read('src/lib/persistentCache.ts');
  assert.match(
    cacheSrc,
    /orderRevision/,
    'persistentCache orderRevision nahi parhta, purani payload nayi haalat kuchal sakti hai',
  );
});

test('automatic sync: network on hote hi flush, haath se dabana lazmi nahi', () => {
  assert.match(adminContext, /addEventListener\('online'/);
  assert.match(adminContext, /flushSyncQueue/);
  assert.match(adminContext, /navigator\.onLine/);
});

test('khamoshi se delete nahi: permission fail dead-letter ya Admin alert ke saath', () => {
  const flush = adminContext.slice(adminContext.indexOf('const flushSyncQueue'));
  const silentDrop =
    /permission-denied[\s\S]{0,400}removeOfflineOp/.test(flush) &&
    !/dead|deadLetter|dead-letter/i.test(flush + offlineLibs);
  assert.equal(
    silentDrop,
    false,
    'permission fail par op khamoshi se delete hota hai, dead-letter ya Admin alert nahi',
  );
  assert.match(offlineLibs + adminContext, /dead|deadLetter/i);
});

test('queue staff uid se bandhi: purane staff ki op naya staff nahi bhejega', () => {
  assert.match(
    offlineLibs + adminContext,
    /ownerUid/,
    'offline op par ownerUid nahi, shared phone par doosra staff purana order bhej sakta hai',
  );
});

test('Admin record: sync history mein date time item aur synced_to_admin haalat', () => {
  assert.match(adminContext, /synced_to_admin/);
  assert.match(offlineLibs, /recordSyncHistoryEntry|PortalSyncHistoryEntry/);
  assert.match(offlineLibs, /createdAt/);
  // Sync ke baad Counter par total sale nahi, sirf baqi count ishara
  assert.doesNotMatch(counterApp, /Total Sale|Daily Sales|totalSales|todayRevenue/);
  assert.match(counterApp + adminContext, /pendingSyncCount/);
});
