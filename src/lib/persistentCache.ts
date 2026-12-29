import type {OrderRecord, PortalKey} from '../types';

/**
 * Unified Persistent Cache Engine (L1 Memory + L2 IndexedDB)
 *
 * Security invariants:
 * - Private entries are strictly isolated by `${portal}::${uid}::${slice}`.
 * - Sensitive credentials/tokens/secrets/payment fields are stripped recursively on write.
 * - Rider entries additionally strip all monetary/financial/payment fields.
 * - Stale cached orders NEVER overwrite a newer server revision or updatedAt timestamp.
 */

export type CachePortalScope = PortalKey | 'kitchen' | 'public';

export interface PersistentCacheEnvelope<T = unknown> {
  compositeKey: string;
  portal: CachePortalScope;
  uid: string;
  slice: string;
  data: T;
  schemaVersion: number;
  dataVersion: number;
  savedAt: string;
  updatedAt: string;
  staleAfterMs: number;
  expiresAtMs: number;
}

export interface PersistentCacheReadResult<T> {
  data: T;
  savedAt: string;
  updatedAt: string;
  isStale: boolean;
  isExpired: boolean;
  source: 'memory' | 'idb';
  dataVersion: number;
}

export interface PersistentCacheMetrics {
  memoryHits: number;
  idbHits: number;
  misses: number;
  writes: number;
  evictions: number;
  lastHydrateMs: number | null;
}

export const PERSISTENT_CACHE_DB_NAME = 'dera_shanwari_persistent_cache_v1';
export const PERSISTENT_CACHE_DB_VERSION = 1;
export const PERSISTENT_CACHE_SCHEMA_VERSION = 1;

const STORE_PUBLIC = 'public_catalog';
const STORE_SCOPED = 'scoped_snapshots';
const STORE_META = 'cache_meta';

/** TTL & Stale-While-Revalidate policy presets (milliseconds). */
export const CACHE_TTL_POLICIES = {
  publicCatalog: {
    staleMs: 5 * 60 * 1000, // 5 min SWR
    maxAgeMs: 24 * 60 * 60 * 1000, // 24 h offline tolerance
  },
  staffWorkspace: {
    staleMs: 30 * 1000, // 30 s SWR
    maxAgeMs: 12 * 60 * 60 * 1000, // 12 h
  },
  orders: {
    staleMs: 15 * 1000, // 15 s SWR
    maxAgeMs: 6 * 60 * 60 * 1000, // 6 h
  },
  riderAssignments: {
    staleMs: 15 * 1000, // 15 s SWR
    maxAgeMs: 4 * 60 * 60 * 1000, // 4 h
  },
  customerCart: {
    staleMs: 7 * 24 * 60 * 60 * 1000,
    maxAgeMs: 14 * 24 * 60 * 60 * 1000, // 14 days
  },
  customerOrders: {
    staleMs: 30 * 1000,
    maxAgeMs: 24 * 60 * 60 * 1000, // 24 h
  },
  profilePrefs: {
    staleMs: 60 * 60 * 1000, // 1 h
    maxAgeMs: 30 * 24 * 60 * 60 * 1000, // 30 days
  },
} as const;

const SENSITIVE_CACHE_KEY_RE =
  /(id_?token|access_?token|refresh_?token|auth_?token|session_?token|fcm_?token|device_?token|token|secret|api_?key|service_?role|authorization|password|passcode|private_?key|credential|card_?number|cvv|cvc|card_?exp|pin_?code|otp)/i;

const RIDER_FINANCIAL_KEY_RE =
  /(total_?pkr|subtotal_?pkr|paid_?pkr|payment_?status|payment_?method|payment_?state|payment_?verification|payment_?proof|transaction_?id|collected_?cash|cod_?expected|cod_?collected|cod_?collection|cash_?shortage|delivery_?fee|tax_?pkr|discount_?pkr|extra_?charges|unit_?price|line_?total|revenue|profit|price_?pkr|amount_?due|balance_?pkr)/i;

// L1 runtime memory cache (instant repeat reads inside a single tab session)
const memoryCache = new Map<string, PersistentCacheEnvelope<unknown>>();
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
const metrics: PersistentCacheMetrics = {
  memoryHits: 0,
  idbHits: 0,
  misses: 0,
  writes: 0,
  evictions: 0,
  lastHydrateMs: null,
};

function sanitizeSegment(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
  return clean || 'unknown';
}

export function buildScopedCacheKey(portal: CachePortalScope, uid: string, slice: string): string {
  return `${sanitizeSegment(portal)}::${sanitizeSegment(uid)}::${sanitizeSegment(slice)}`;
}

/**
 * Recursively strips tokens, secrets, passwords, API keys, and payment credentials
 * before storing anything in memory or persistent browser storage.
 */
export function stripSensitiveCacheFields<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => stripSensitiveCacheFields(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_CACHE_KEY_RE.test(k)) continue;
      clean[k] = stripSensitiveCacheFields(v);
    }
    return clean as T;
  }
  return input;
}

/**
 * Recursively strips all monetary/financial/payment fields in addition to secrets.
 * Mandatory for Rider App persistent cache so Riders never store order prices or COD totals.
 */
export function stripFinancialFieldsForRider<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => stripFinancialFieldsForRider(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_CACHE_KEY_RE.test(k) || RIDER_FINANCIAL_KEY_RE.test(k)) continue;
      clean[k] = stripFinancialFieldsForRider(v);
    }
    return clean as T;
  }
  return input;
}

function sanitizeForScope<T>(portal: CachePortalScope, value: T): T {
  if (portal === 'rider') return stripFinancialFieldsForRider(value);
  return stripSensitiveCacheFields(value);
}

function parseIsoMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Monotonic order merge helper: guarantees a stale cached order can NEVER overwrite
 * a newer server revision or updatedAt timestamp.
 */
export function mergeOrdersMonotonic(
  cachedOrders: readonly OrderRecord[],
  incomingOrders: readonly OrderRecord[],
): OrderRecord[] {
  const byId = new Map<string, OrderRecord>();

  for (const ord of cachedOrders) {
    if (!ord?.id) continue;
    byId.set(ord.id, stripSensitiveCacheFields(ord));
  }

  for (const inc of incomingOrders) {
    if (!inc?.id) continue;
    const prev = byId.get(inc.id);
    if (!prev) {
      byId.set(inc.id, stripSensitiveCacheFields(inc));
      continue;
    }
    // Asal field orderRevision hai, purana revision sirf fallback hai.
    // Pehle sirf revision parha jata tha, is liye hifazat 0 banam 0 reh kar
    // faisla ghari par hota tha aur purana order naye ko hara sakta tha.
    const prevRev =
      typeof prev.orderRevision === 'number'
        ? prev.orderRevision
        : typeof prev.revision === 'number'
          ? prev.revision
          : 0;
    const incRev =
      typeof inc.orderRevision === 'number'
        ? inc.orderRevision
        : typeof inc.revision === 'number'
          ? inc.revision
          : 0;
    if (incRev > prevRev) {
      byId.set(inc.id, stripSensitiveCacheFields(inc));
      continue;
    }
    if (prevRev > incRev) {
      continue;
    }
    const prevTs = Math.max(parseIsoMs(prev.updatedAt), parseIsoMs(prev.deletedAt), parseIsoMs(prev.createdAt));
    const incTs = Math.max(parseIsoMs(inc.updatedAt), parseIsoMs(inc.deletedAt), parseIsoMs(inc.createdAt));
    if (incTs >= prevTs) {
      byId.set(inc.id, stripSensitiveCacheFields(inc));
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const diff = parseIsoMs(b.createdAt) - parseIsoMs(a.createdAt);
    if (diff !== 0) return diff;
    return String(b.id).localeCompare(String(a.id));
  });
}

function openPersistentCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(PERSISTENT_CACHE_DB_NAME, PERSISTENT_CACHE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PUBLIC)) {
          db.createObjectStore(STORE_PUBLIC, {keyPath: 'compositeKey'});
        }
        if (!db.objectStoreNames.contains(STORE_SCOPED)) {
          const store = db.createObjectStore(STORE_SCOPED, {keyPath: 'compositeKey'});
          store.createIndex('by_uid', 'uid', {unique: false});
          store.createIndex('by_portal', 'portal', {unique: false});
          store.createIndex('by_expires', 'expiresAtMs', {unique: false});
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, {keyPath: 'key'});
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });

  return cachedDbPromise;
}

export async function writeScopedCache<T>(params: {
  portal: CachePortalScope;
  uid: string;
  slice: string;
  data: T;
  policy?: {staleMs: number; maxAgeMs: number};
  schemaVersion?: number;
  dataVersion?: number;
  updatedAt?: string;
}): Promise<PersistentCacheEnvelope<T> | null> {
  const cleanUid = String(params.uid || '').trim();
  if (!cleanUid) return null;

  const policy = params.policy || CACHE_TTL_POLICIES.staffWorkspace;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const compositeKey = buildScopedCacheKey(params.portal, cleanUid, params.slice);
  const sanitizedData = sanitizeForScope(params.portal, params.data);

  const envelope: PersistentCacheEnvelope<T> = {
    compositeKey,
    portal: sanitizeSegment(params.portal) as CachePortalScope,
    uid: sanitizeSegment(cleanUid),
    slice: sanitizeSegment(params.slice),
    data: sanitizedData,
    schemaVersion: params.schemaVersion ?? PERSISTENT_CACHE_SCHEMA_VERSION,
    dataVersion: params.dataVersion ?? nowMs,
    savedAt: nowIso,
    updatedAt: params.updatedAt || nowIso,
    staleAfterMs: nowMs + policy.staleMs,
    expiresAtMs: nowMs + policy.maxAgeMs,
  };

  // Update L1 memory cache synchronously
  memoryCache.set(compositeKey, envelope);
  metrics.writes += 1;

  const db = await openPersistentCacheDb();
  if (!db) return envelope;

  const storeName = params.portal === 'public' ? STORE_PUBLIC : STORE_SCOPED;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(envelope);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  return envelope;
}

export function readScopedCacheMemory<T>(params: {
  portal: CachePortalScope;
  uid: string;
  slice: string;
  expectedSchemaVersion?: number;
  nowMs?: number;
}): PersistentCacheReadResult<T> | null {
  const cleanUid = String(params.uid || '').trim();
  if (!cleanUid) return null;
  const compositeKey = buildScopedCacheKey(params.portal, cleanUid, params.slice);
  const env = memoryCache.get(compositeKey) as PersistentCacheEnvelope<T> | undefined;
  if (!env) return null;

  const expectedSchema = params.expectedSchemaVersion ?? PERSISTENT_CACHE_SCHEMA_VERSION;
  if (env.schemaVersion !== expectedSchema) {
    memoryCache.delete(compositeKey);
    metrics.evictions += 1;
    return null;
  }

  const nowMs = params.nowMs ?? Date.now();
  if (nowMs >= env.expiresAtMs) {
    memoryCache.delete(compositeKey);
    metrics.evictions += 1;
    return null;
  }

  metrics.memoryHits += 1;
  return {
    data: env.data,
    savedAt: env.savedAt,
    updatedAt: env.updatedAt,
    isStale: nowMs >= env.staleAfterMs,
    isExpired: false,
    source: 'memory',
    dataVersion: env.dataVersion,
  };
}

export async function readScopedCache<T>(params: {
  portal: CachePortalScope;
  uid: string;
  slice: string;
  expectedSchemaVersion?: number;
  nowMs?: number;
}): Promise<PersistentCacheReadResult<T> | null> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const cleanUid = String(params.uid || '').trim();
  if (!cleanUid) {
    metrics.misses += 1;
    return null;
  }

  const mem = readScopedCacheMemory<T>(params);
  if (mem) {
    metrics.lastHydrateMs = Math.max(
      0,
      Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started).toFixed(2)),
    );
    return mem;
  }

  const db = await openPersistentCacheDb();
  if (!db) {
    metrics.misses += 1;
    return null;
  }

  const compositeKey = buildScopedCacheKey(params.portal, cleanUid, params.slice);
  const storeName = params.portal === 'public' ? STORE_PUBLIC : STORE_SCOPED;
  const expectedSchema = params.expectedSchemaVersion ?? PERSISTENT_CACHE_SCHEMA_VERSION;
  const nowMs = params.nowMs ?? Date.now();

  const env = await new Promise<PersistentCacheEnvelope<T> | null>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(compositeKey);
      req.onsuccess = () => resolve((req.result as PersistentCacheEnvelope<T> | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!env || env.schemaVersion !== expectedSchema || nowMs >= env.expiresAtMs) {
    if (env) {
      metrics.evictions += 1;
      void deleteScopedCacheEntry(params.portal, cleanUid, params.slice);
    }
    metrics.misses += 1;
    return null;
  }

  // Strictly double-check ownership matches requested portal & UID
  if (
    env.portal !== sanitizeSegment(params.portal) ||
    env.uid !== sanitizeSegment(cleanUid)
  ) {
    metrics.misses += 1;
    return null;
  }

  memoryCache.set(compositeKey, env);
  metrics.idbHits += 1;
  metrics.lastHydrateMs = Math.max(
    0,
    Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started).toFixed(2)),
  );

  return {
    data: env.data,
    savedAt: env.savedAt,
    updatedAt: env.updatedAt,
    isStale: nowMs >= env.staleAfterMs,
    isExpired: false,
    source: 'idb',
    dataVersion: env.dataVersion,
  };
}

export async function deleteScopedCacheEntry(
  portal: CachePortalScope,
  uid: string,
  slice: string,
): Promise<void> {
  const compositeKey = buildScopedCacheKey(portal, uid, slice);
  memoryCache.delete(compositeKey);

  const db = await openPersistentCacheDb();
  if (!db) return;
  const storeName = portal === 'public' ? STORE_PUBLIC : STORE_SCOPED;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(compositeKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Deletes every cached private slice belonging to a specific `(portal, uid)` pair.
 */
export async function clearAccountPortalCache(uid: string, portal: CachePortalScope): Promise<void> {
  const cleanPortal = sanitizeSegment(portal);
  const cleanUid = sanitizeSegment(uid);
  const prefix = `${cleanPortal}::${cleanUid}::`;

  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }

  if (portal === 'public') return;
  const db = await openPersistentCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_SCOPED, 'readwrite');
      const store = tx.objectStore(STORE_SCOPED);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const val = cursor.value as PersistentCacheEnvelope;
        if (val?.portal === cleanPortal && val?.uid === cleanUid) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Deletes every cached private slice belonging to `uid` across ALL portals.
 */
export async function clearAllCachesForUid(uid: string): Promise<void> {
  const cleanUid = sanitizeSegment(uid);
  const marker = `::${cleanUid}::`;

  for (const key of Array.from(memoryCache.keys())) {
    if (key.includes(marker)) {
      memoryCache.delete(key);
    }
  }

  const db = await openPersistentCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_SCOPED, 'readwrite');
      const store = tx.objectStore(STORE_SCOPED);
      const index = store.index('by_uid');
      const req = index.openCursor(IDBKeyRange.only(cleanUid));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Clears ALL private account-scoped snapshots while preserving public catalog data
 * and never touching unsynced offline outbox operations.
 */
export async function clearAllPrivateCaches(): Promise<void> {
  for (const key of Array.from(memoryCache.keys())) {
    if (!key.startsWith('public::')) {
      memoryCache.delete(key);
    }
  }

  const db = await openPersistentCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_SCOPED, 'readwrite');
      tx.objectStore(STORE_SCOPED).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Lazily purges expired entries from memory and IndexedDB.
 */
export async function pruneExpiredCacheEntries(nowMs = Date.now()): Promise<number> {
  let pruned = 0;
  for (const [k, env] of Array.from(memoryCache.entries())) {
    if (nowMs >= env.expiresAtMs || env.schemaVersion !== PERSISTENT_CACHE_SCHEMA_VERSION) {
      memoryCache.delete(k);
      pruned += 1;
    }
  }

  const db = await openPersistentCacheDb();
  if (!db) return pruned;

  for (const storeName of [STORE_PUBLIC, STORE_SCOPED] as const) {
    pruned += await new Promise<number>((resolve) => {
      let count = 0;
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const val = cursor.value as PersistentCacheEnvelope;
          if (!val || nowMs >= val.expiresAtMs || val.schemaVersion !== PERSISTENT_CACHE_SCHEMA_VERSION) {
            cursor.delete();
            count += 1;
          }
          cursor.continue();
        };
        tx.oncomplete = () => resolve(count);
        tx.onerror = () => resolve(count);
      } catch {
        resolve(count);
      }
    });
  }

  metrics.evictions += pruned;
  return pruned;
}

export function getPersistentCacheMetrics(): PersistentCacheMetrics {
  return {...metrics};
}

export function resetPersistentCacheMemoryForTests(): void {
  memoryCache.clear();
  metrics.memoryHits = 0;
  metrics.idbHits = 0;
  metrics.misses = 0;
  metrics.writes = 0;
  metrics.evictions = 0;
  metrics.lastHydrateMs = null;
}

/**
 * Convenience helpers for non-sensitive public catalog/config caching.
 */
export async function writePublicCacheSlice<T>(slice: string, data: T, updatedAt?: string): Promise<void> {
  await writeScopedCache({
    portal: 'public',
    uid: 'shared',
    slice,
    data,
    policy: CACHE_TTL_POLICIES.publicCatalog,
    updatedAt,
  });
}

export async function readPublicCacheSlice<T>(slice: string): Promise<PersistentCacheReadResult<T> | null> {
  return readScopedCache<T>({
    portal: 'public',
    uid: 'shared',
    slice,
  });
}

export async function recordCacheSyncMeta(key: string, value: Record<string, unknown>): Promise<void> {
  const db = await openPersistentCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({
        key,
        ...stripSensitiveCacheFields(value),
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
