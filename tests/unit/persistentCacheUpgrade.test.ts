import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CACHE_TTL_POLICIES,
  PERSISTENT_CACHE_SCHEMA_VERSION,
  buildScopedCacheKey,
  clearAccountPortalCache,
  clearAllCachesForUid,
  clearAllPrivateCaches,
  getPersistentCacheMetrics,
  mergeOrdersMonotonic,
  readScopedCache,
  readScopedCacheMemory,
  resetPersistentCacheMemoryForTests,
  stripFinancialFieldsForRider,
  stripSensitiveCacheFields,
  writePublicCacheSlice,
  writeScopedCache,
} from '../../src/lib/persistentCache';
import {
  clearWorkspaceSnapshot,
  readWorkspaceSnapshot,
  writeWorkspaceSnapshot,
} from '../../src/lib/localCache';
import {MEDIA_CACHE_NAME} from '../../src/lib/customerOfflineCatalog';
import {
  pickNewerOrderRecord,
  resolveAdminOrderRefreshOutcome,
} from '../../src/lib/adminOrderCache';
import type {OrderRecord} from '../../src/types';

const ROOT = process.cwd();

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

function makeOrder(overrides: Partial<OrderRecord> & {id: string}): OrderRecord {
  return {
    orderNumber: `DS-${overrides.id}`,
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'pending',
    paymentStatus: 'unpaid',
    paymentMethod: 'Cash on Delivery',
    items: [],
    subtotalPkr: 1000,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 1150,
    paidPkr: 0,
    createdAt: '2026-12-26T08:00:00.000Z',
    updatedAt: '2026-12-26T08:00:00.000Z',
    ...overrides,
  } as OrderRecord;
}

test('1. MEDIA_CACHE_NAME in customerOfflineCatalog matches sw-notifications.js exactly', () => {
  const swSrc = fs.readFileSync(path.resolve(ROOT, 'public/sw-notifications.js'), 'utf8');
  const match = swSrc.match(/const\s+MEDIA_CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(match, 'sw-notifications.js must declare MEDIA_CACHE_NAME');
  assert.equal(MEDIA_CACHE_NAME, match[1]);
});

test('2. Scoped cache keys strictly isolate accounts (Rider A vs Rider B) and roles (Admin vs Counter)', async () => {
  resetPersistentCacheMemoryForTests();
  assert.notEqual(
    buildScopedCacheKey('rider', 'uid_rider_a', 'assignments'),
    buildScopedCacheKey('rider', 'uid_rider_b', 'assignments'),
  );
  assert.notEqual(
    buildScopedCacheKey('admin', 'uid_staff_1', 'workspace'),
    buildScopedCacheKey('counter', 'uid_staff_1', 'workspace'),
  );

  await writeScopedCache({
    portal: 'rider',
    uid: 'uid_rider_a',
    slice: 'assignments',
    data: [{id: 'asg_a', riderId: 'uid_rider_a', customerName: 'Ali'}],
    policy: CACHE_TTL_POLICIES.riderAssignments,
  });
  await writeScopedCache({
    portal: 'rider',
    uid: 'uid_rider_b',
    slice: 'assignments',
    data: [{id: 'asg_b', riderId: 'uid_rider_b', customerName: 'Bilal'}],
    policy: CACHE_TTL_POLICIES.riderAssignments,
  });

  const a = await readScopedCache<Array<{id: string}>>({
    portal: 'rider',
    uid: 'uid_rider_a',
    slice: 'assignments',
  });
  const b = await readScopedCache<Array<{id: string}>>({
    portal: 'rider',
    uid: 'uid_rider_b',
    slice: 'assignments',
  });
  assert.deepEqual(a?.data.map((x) => x.id), ['asg_a']);
  assert.deepEqual(b?.data.map((x) => x.id), ['asg_b']);

  // Switching out of Rider A clears ONLY Rider A, never Rider B
  await clearAccountPortalCache('uid_rider_a', 'rider');
  assert.equal(
    readScopedCacheMemory({portal: 'rider', uid: 'uid_rider_a', slice: 'assignments'}),
    null,
  );
  assert.equal(
    readScopedCacheMemory<Array<{id: string}>>({
      portal: 'rider',
      uid: 'uid_rider_b',
      slice: 'assignments',
    })?.data[0]?.id,
    'asg_b',
  );
});

test('3. stripSensitiveCacheFields removes all tokens, secrets, passwords, API keys, and card details', () => {
  const dirty = {
    orderId: 'ord_1',
    idToken: 'eyJhbGci...',
    accessToken: 'ya29...',
    refreshToken: '1//0g...',
    fcmToken: 'fcm_xyz',
    apiKey: 'AIza...',
    serviceRoleKey: 'sb_secret',
    authorization: 'Bearer secret',
    password: 'pw',
    cardNumber: '4111-1111',
    cvv: '123',
    nested: {
      customerName: 'Usman',
      clientSecret: 'nope',
      otp: '9999',
    },
  };
  const clean = stripSensitiveCacheFields(dirty) as Record<string, unknown>;
  assert.equal(clean.orderId, 'ord_1');
  assert.equal((clean.nested as Record<string, unknown>).customerName, 'Usman');
  for (const forbidden of [
    'idToken',
    'accessToken',
    'refreshToken',
    'fcmToken',
    'apiKey',
    'serviceRoleKey',
    'authorization',
    'password',
    'cardNumber',
    'cvv',
  ]) {
    assert.equal(forbidden in clean, false, `Expected ${forbidden} to be stripped`);
  }
  assert.equal('clientSecret' in (clean.nested as Record<string, unknown>), false);
  assert.equal('otp' in (clean.nested as Record<string, unknown>), false);
});

test('4. Rider cache strictly strips ALL financial, payment, and price fields', async () => {
  resetPersistentCacheMemoryForTests();
  const sample = {
    id: 'asg_99',
    riderId: 'r_1',
    orderNumber: 'DS-99',
    customerName: 'Sana',
    deliveryAddress: 'Model Town',
    totalPkr: 2450,
    subtotalPkr: 2300,
    deliveryFeePkr: 150,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    codExpectedPkr: 2450,
    collectedCashPkr: 0,
    transactionId: 'TID-123',
    itemsSummary: '1x Chicken Karahi',
    discountPkr: 100,
    taxPkr: 0,
    pricePkr: 2300,
  };
  const direct = stripFinancialFieldsForRider(sample) as Record<string, unknown>;
  assert.equal(direct.customerName, 'Sana');
  assert.equal(direct.deliveryAddress, 'Model Town');
  assert.equal(direct.itemsSummary, '1x Chicken Karahi');
  for (const key of [
    'totalPkr',
    'subtotalPkr',
    'deliveryFeePkr',
    'paidPkr',
    'paymentMethod',
    'paymentStatus',
    'codExpectedPkr',
    'collectedCashPkr',
    'transactionId',
    'discountPkr',
    'taxPkr',
    'pricePkr',
  ]) {
    assert.equal(key in direct, false, `Rider cache must strip ${key}`);
  }

  await writeScopedCache({
    portal: 'rider',
    uid: 'r_1',
    slice: 'assignments',
    data: [sample],
    policy: CACHE_TTL_POLICIES.riderAssignments,
  });
  const cached = await readScopedCache<Array<Record<string, unknown>>>({
    portal: 'rider',
    uid: 'r_1',
    slice: 'assignments',
  });
  assert.equal(cached?.data[0]?.customerName, 'Sana');
  assert.equal('totalPkr' in (cached?.data[0] || {}), false);
  assert.equal('paymentMethod' in (cached?.data[0] || {}), false);
});

test('5. TTL expiration and schema version mismatch invalidate stale cache entries cleanly', async () => {
  resetPersistentCacheMemoryForTests();
  const baseMs = Date.now();
  await writeScopedCache({
    portal: 'admin',
    uid: 'admin_1',
    slice: 'summary',
    data: {ordersCount: 42},
    policy: {staleMs: 5_000, maxAgeMs: 60_000},
    schemaVersion: PERSISTENT_CACHE_SCHEMA_VERSION,
  });

  // Fresh read
  const fresh = readScopedCacheMemory<{ordersCount: number}>({
    portal: 'admin',
    uid: 'admin_1',
    slice: 'summary',
    nowMs: baseMs + 1_000,
  });
  assert.equal(fresh?.data.ordersCount, 42);
  assert.equal(fresh?.isStale, false);

  // Stale (SWR) but still valid read
  const stale = readScopedCacheMemory<{ordersCount: number}>({
    portal: 'admin',
    uid: 'admin_1',
    slice: 'summary',
    nowMs: baseMs + 10_000,
  });
  assert.equal(stale?.data.ordersCount, 42);
  assert.equal(stale?.isStale, true);

  // Schema mismatch invalidates
  const badSchema = readScopedCacheMemory<{ordersCount: number}>({
    portal: 'admin',
    uid: 'admin_1',
    slice: 'summary',
    expectedSchemaVersion: PERSISTENT_CACHE_SCHEMA_VERSION + 1,
  });
  assert.equal(badSchema, null);

  // Expired TTL invalidates
  await writeScopedCache({
    portal: 'admin',
    uid: 'admin_1',
    slice: 'summary',
    data: {ordersCount: 43},
    policy: {staleMs: 5_000, maxAgeMs: 60_000},
  });
  const expired = readScopedCacheMemory<{ordersCount: number}>({
    portal: 'admin',
    uid: 'admin_1',
    slice: 'summary',
    nowMs: Date.now() + 120_000,
  });
  assert.equal(expired, null);
});

test('6. Stale cached order can NEVER overwrite a newer server revision or updatedAt timestamp', () => {
  const serverNewer = makeOrder({
    id: 'ord_conflict_1',
    status: 'delivered',
    revision: 5,
    updatedAt: '2026-12-26T10:00:00.000Z',
  });
  const cachedOlder = makeOrder({
    id: 'ord_conflict_1',
    status: 'preparing',
    revision: 2,
    updatedAt: '2026-12-26T09:00:00.000Z',
  });

  // Merging older cache onto newer server keeps newer server status
  const merged = mergeOrdersMonotonic([serverNewer], [cachedOlder]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, 'delivered');
  assert.equal(merged[0].revision, 5);

  // Merging newer server onto older cache advances to server status
  const mergedForward = mergeOrdersMonotonic([cachedOlder], [serverNewer]);
  assert.equal(mergedForward[0].status, 'delivered');
  assert.equal(mergedForward[0].revision, 5);

  // Timestamp tie-breaker when revision is equal
  const sameRevOld = makeOrder({
    id: 'ord_ts',
    status: 'accepted',
    revision: 1,
    updatedAt: '2026-12-26T08:00:00.000Z',
  });
  const sameRevNew = makeOrder({
    id: 'ord_ts',
    status: 'ready',
    revision: 1,
    updatedAt: '2026-12-26T08:15:00.000Z',
  });
  assert.equal(pickNewerOrderRecord(sameRevNew, sameRevOld).status, 'ready');
  assert.equal(pickNewerOrderRecord(sameRevOld, sameRevNew).status, 'ready');
});

test('7. SWR refresh outcome never wipes cached orders on offline or error-induced empty response', () => {
  const cached = [makeOrder({id: 'ord_1'}), makeOrder({id: 'ord_2'})];
  const offlineRes = resolveAdminOrderRefreshOutcome({
    cachedOrders: cached,
    incomingOrders: [],
    hadError: false,
    isOffline: true,
  });
  assert.equal(offlineRes.orders.length, 2);
  assert.equal(offlineRes.status, 'offline');
  assert.equal(offlineRes.shouldPersistCache, false);

  const errRes = resolveAdminOrderRefreshOutcome({
    cachedOrders: cached,
    incomingOrders: [],
    hadError: true,
    isOffline: false,
    errorMessage: 'Timeout',
  });
  assert.equal(errRes.orders.length, 2);
  assert.equal(errRes.status, 'sync_failed');
  assert.equal(errRes.shouldPersistCache, false);
});

test('8. Logout clears private caches for UID while keeping public catalog intact', async () => {
  resetPersistentCacheMemoryForTests();
  await writePublicCacheSlice('menu_catalog', {items: ['Chicken Karahi']});
  await writeScopedCache({
    portal: 'admin',
    uid: 'uid_owner',
    slice: 'workspace',
    data: {revenue: 50000},
  });
  await writeScopedCache({
    portal: 'counter',
    uid: 'uid_owner',
    slice: 'workspace',
    data: {queueCount: 3},
  });

  await clearAllCachesForUid('uid_owner');
  assert.equal(readScopedCacheMemory({portal: 'admin', uid: 'uid_owner', slice: 'workspace'}), null);
  assert.equal(readScopedCacheMemory({portal: 'counter', uid: 'uid_owner', slice: 'workspace'}), null);
  assert.deepEqual(
    readScopedCacheMemory<{items: string[]}>({
      portal: 'public',
      uid: 'shared',
      slice: 'menu_catalog',
    })?.data.items,
    ['Chicken Karahi'],
  );

  // Full private wipe also preserves public catalog
  await writeScopedCache({portal: 'waiter', uid: 'uid_w1', slice: 'tables', data: {count: 4}});
  await clearAllPrivateCaches();
  assert.equal(readScopedCacheMemory({portal: 'waiter', uid: 'uid_w1', slice: 'tables'}), null);
  assert.ok(readScopedCacheMemory({portal: 'public', uid: 'shared', slice: 'menu_catalog'}));
});

test('9. localCache workspace snapshots enforce UID/portal scope, retire legacy unscoped key, and strip secrets', () => {
  const prevStorage = (globalThis as {localStorage?: Storage}).localStorage;
  const mockLs = createMemoryStorage();
  (globalThis as {localStorage: Storage}).localStorage = mockLs;
  try {
    // Seed legacy unscoped snapshot — must be retired immediately on read
    mockLs.setItem(
      'dera_shanwari_workspace_snapshot_v1',
      JSON.stringify({orders: [{id: 'leaked'}], savedAt: new Date().toISOString()}),
    );
    assert.equal(readWorkspaceSnapshot({uid: 'u1', portal: 'counter'}), null);
    assert.equal(mockLs.getItem('dera_shanwari_workspace_snapshot_v1'), null);

    // Unscoped write is refused
    writeWorkspaceSnapshot({orders: [makeOrder({id: 'nope'})], savedAt: new Date().toISOString()});
    assert.equal(mockLs.length, 0);

    // Scoped write stores under UID + portal key and strips secrets
    writeWorkspaceSnapshot(
      {
        orders: [
          {
            ...makeOrder({id: 'ord_ok'}),
            idToken: 'secret_tok',
          } as unknown as OrderRecord,
        ],
        savedAt: new Date().toISOString(),
      },
      {uid: 'admin_u1', portal: 'admin'},
    );

    // Cross-account & cross-portal reads return null
    assert.equal(readWorkspaceSnapshot({uid: 'other_u2', portal: 'admin'}), null);
    assert.equal(readWorkspaceSnapshot({uid: 'admin_u1', portal: 'counter'}), null);

    const own = readWorkspaceSnapshot({uid: 'admin_u1', portal: 'admin'});
    assert.equal(own?.orders?.[0]?.id, 'ord_ok');
    assert.equal('idToken' in (own?.orders?.[0] || {}), false);

    clearWorkspaceSnapshot({uid: 'admin_u1', portal: 'admin'});
    assert.equal(readWorkspaceSnapshot({uid: 'admin_u1', portal: 'admin'}), null);
  } finally {
    if (prevStorage) {
      (globalThis as {localStorage: Storage}).localStorage = prevStorage;
    } else {
      delete (globalThis as {localStorage?: Storage}).localStorage;
    }
  }
});

test('10. L1 memory cache hit rate & latency benchmark (50 warm reads < 50ms total)', async () => {
  resetPersistentCacheMemoryForTests();
  const payload = Array.from({length: 250}, (_, i) => makeOrder({id: `bench_${i}`}));
  await writeScopedCache({
    portal: 'admin',
    uid: 'bench_uid',
    slice: 'orders',
    data: payload,
    policy: CACHE_TTL_POLICIES.orders,
  });

  const t0 = performance.now();
  for (let i = 0; i < 50; i += 1) {
    const hit = readScopedCacheMemory<OrderRecord[]>({
      portal: 'admin',
      uid: 'bench_uid',
      slice: 'orders',
    });
    assert.equal(hit?.data.length, 250);
    assert.equal(hit?.source, 'memory');
  }
  const elapsedMs = performance.now() - t0;
  const stats = getPersistentCacheMetrics();
  assert.equal(stats.memoryHits, 50);
  assert.ok(elapsedMs < 50, `Expected 50 L1 memory hits under 50ms, got ${elapsedMs.toFixed(2)}ms`);
});
