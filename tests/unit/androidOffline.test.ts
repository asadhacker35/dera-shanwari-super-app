import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computeBackoffDelayMs,
  createOutboxRecord,
  generateIdempotentOrderId,
  mergeOutboxItems,
  sortOutboxByPriority,
} from '../../src/lib/offlineOutbox';
import {
  isOpFlushableForUid,
  mergeOfflineOpLists,
  normalizeStableIdempotencyKey,
  summarizeOfflineOps,
  type OfflineQueuedOp,
} from '../../src/lib/offlineQueue';
import {planOfflineFlush} from '../../src/lib/offlineSyncEngine';
import {isMarkerValid, FAST_SESSION_TTL_MS} from '../../src/lib/fastAuthSession';
import {resolveOfflineStaffProfile} from '../../src/lib/offlinePosSession';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function op(patch: Partial<OfflineQueuedOp>): OfflineQueuedOp {
  return {
    id: 'op1',
    idempotencyKey: 'orders:ord1:op1',
    collectionName: 'orders',
    docId: 'ord1',
    action: 'set',
    payload: {totalPkr: 100},
    createdAt: '2026-12-29T10:00:00.000Z',
    attempts: 0,
    ownerUid: 'uid_counter',
    status: 'pending',
    ...patch,
  };
}

test('offline order sirf apne staff uid par flush hota hai, doosra staff nahi bhej sakta', () => {
  assert.equal(isOpFlushableForUid(op({}), 'uid_counter'), true);
  assert.equal(isOpFlushableForUid(op({}), 'uid_other'), false);
  assert.equal(isOpFlushableForUid(op({ownerUid: undefined}), 'uid_counter'), false);
  assert.equal(isOpFlushableForUid(op({status: 'dead_letter'}), 'uid_counter'), false);
  const plan = planOfflineFlush(
    [op({}), op({id: 'op2', ownerUid: 'uid_other'}), op({id: 'op3', status: 'dead_letter'})],
    'uid_counter',
    Date.parse('2026-12-29T11:00:00.000Z'),
  );
  assert.deepEqual(plan.ready.map((x) => x.id), ['op1']);
  assert.deepEqual(plan.otherOwner.map((x) => x.id), ['op2']);
  assert.deepEqual(plan.deadLetter.map((x) => x.id), ['op3']);
});

test('sync ho chuki op tombstone se dobara zinda nahi hoti, duplicate rok', () => {
  const merged = mergeOfflineOpLists(
    [op({version: 1, updatedAt: '2026-12-29T10:00:00.000Z'})],
    [],
    [{id: 'op1', removedAtMs: Date.parse('2026-12-29T10:05:00.000Z')}],
  );
  assert.equal(merged.length, 0);
  const outbox = createOutboxRecord({
    entityId: 'ord1',
    collectionName: 'orders',
    type: 'set',
    payload: {id: 'ord1'},
    sourcePortal: 'counter',
    userId: 'uid_counter',
    idempotencyKey: 'orders:ord1:stable',
  });
  assert.equal(outbox.idempotencyKey, 'orders:ord1:stable');
  assert.equal(mergeOutboxItems([outbox], [outbox]).length, 1);
  assert.notEqual(generateIdempotentOrderId('ctr'), generateIdempotentOrderId('ctr'));
});

test('idempotency key retry par stable rehti hai aur backoff had mein hai', () => {
  const key = normalizeStableIdempotencyKey({
    collectionName: 'orders',
    docId: 'ord1',
    action: 'set',
    idempotencyKey: 'orders:ord1:abc',
  });
  assert.equal(key, 'orders:ord1:abc');
  assert.ok(computeBackoffDelayMs(0) >= 1000);
  assert.ok(computeBackoffDelayMs(99) <= 60_000);
  const sorted = sortOutboxByPriority([
    createOutboxRecord({entityId: 't1', collectionName: 'tables', type: 'update', payload: {}, sourcePortal: 'counter'}),
    createOutboxRecord({entityId: 'o1', collectionName: 'orders', type: 'set', payload: {}, sourcePortal: 'counter'}),
  ]);
  assert.equal(sorted[0].collectionName, 'orders');
  assert.deepEqual(summarizeOfflineOps([op({}), op({id: 'x', ownerUid: 'other'})], 'uid_counter'), {
    pending: 1,
    deadLetter: 0,
    otherOwner: 1,
    total: 2,
  });
});

test('pehli login ke baad marker 30 din valid, ghalat portal ya uid par band', () => {
  const now = Date.parse('2026-12-29T10:00:00.000Z');
  const marker = {uid: 'u1', email: 'a@example.com', role: 'counter', portal: 'counter' as const, verifiedAt: now};
  assert.equal(isMarkerValid(marker, 'counter', 'u1', now + 1000), true);
  assert.equal(isMarkerValid(marker, 'admin', 'u1', now + 1000), false);
  assert.equal(isMarkerValid(marker, 'counter', 'u2', now + 1000), false);
  assert.equal(isMarkerValid(marker, 'counter', 'u1', now + FAST_SESSION_TTL_MS + 1), false);
});

test('offline cached profile owner nahi banta, total sale sirf Admin rehta hai', () => {
  const base = {
    uid: 'u1', email: 'a@example.com', name: 'Staff', active: true,
    cachedAt: '2026-12-29T10:00:00.000Z',
  };
  assert.equal(
    resolveOfflineStaffProfile({uid: 'u1', emailVerified: true, isOwner: false, cachedSession: {...base, role: 'owner', roles: ['owner']}}),
    null,
  );
  assert.equal(
    resolveOfflineStaffProfile({uid: 'u1', emailVerified: true, isOwner: false, cachedSession: {...base, role: 'counter', roles: ['counter']}})?.role,
    'counter',
  );
  const ctx = read('src/context/AdminDataContext.tsx');
  assert.match(ctx, /isAuthorizedAdmin = isOwner/);
  assert.match(ctx, /filterOrdersForRoleScope\(orders, orderRoleScope\)/);
});

test('auth persistence IndexedDB pehle, localStorage fallback, service worker shell cache', () => {
  const firebase = read('src/firebase.ts');
  assert.match(firebase, /indexedDBLocalPersistence/);
  assert.match(firebase, /browserLocalPersistence/);
  assert.match(firebase, /memoryLocalCache\(\)/);
  const sw = read('public/sw-notifications.js');
  assert.match(sw, /dera-offline-app-v16/);
  assert.match(sw, /skipWaiting/);
  assert.match(sw, /clients\.claim/);
  assert.match(sw, /shouldBypassNetworkOnly/);
});

// Neeche wale test maujooda kami ko pakarte hain. Fail hon to ye bug hai, test ghalat nahi.

test('KAMI: dobara open par fast marker auth.currentUser ke baghair skeleton de', () => {
  const counter = read('src/components/CounterApp.tsx');
  assert.doesNotMatch(
    counter,
    /auth\.currentUser && readValidFastSessionMarker\('counter'/,
    'Mount par auth.currentUser aksar null hota hai, marker akela skeleton ke liye kaafi ho',
  );
});

test('KAMI: Rider outbox sirf apne uid ki op flush kare, dead letter dobara na chale', () => {
  const rider = read('src/components/RiderApp.tsx');
  assert.doesNotMatch(rider, /listOutboxItems\('rider'\)/, 'ownerUid lazmi do, shared phone par doosre rider ki op na jaye');
  assert.match(rider, /dead_letter/, 'dead letter op flush loop se bahir rakho');
});

test('KAMI: Android storage persist aur background sync manga jaye', () => {
  const all = read('src/main.tsx') + read('src/hooks/usePWA.ts');
  assert.match(all, /storage\.persist/, 'Chrome cache saaf kare to offline order na ude');
  assert.match(all, /sync\.register|SyncManager/, 'App band ho to bhi network aane par sync try ho');
});

test('KAMI: service worker navigation slow network par timeout se cache de', () => {
  const sw = read('public/sw-notifications.js');
  assert.match(sw, /AbortController|Promise\.race/, 'Network first bina timeout ke loading latka deta hai');
});
