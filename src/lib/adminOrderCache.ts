import type {OrderRecord} from '../types';

export type AdminOrdersCacheStatus =
  | 'loading_initial'
  | 'cached'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'sync_failed';

export interface AdminOrderCachePagination {
  loadedPages: number;
  pageSize: number;
  hasMore: boolean;
  totalKnown: number | null;
}

export interface AdminOrderCacheRecord {
  accountKey: string;
  orders: OrderRecord[];
  pagination: AdminOrderCachePagination;
  lastSyncedAt: string | null;
  savedAt: string;
  schemaVersion: number;
}

const ADMIN_ORDER_CACHE_DB = 'dera_admin_order_cache_v1';
const ADMIN_ORDER_CACHE_STORE = 'admin_orders_by_account';
const ADMIN_ORDER_CACHE_SCHEMA_VERSION = 1;
const MAX_CACHED_ADMIN_ORDERS = 2500;

const SENSITIVE_KEY_PATTERN = /(token|secret|apikey|api_key|service_?role|authorization|password|private_?key|credential)/i;

function stripSensitiveFields(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map((item) => stripSensitiveFields(item));
  }
  if (input && typeof input === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue;
      clean[key] = stripSensitiveFields(value);
    }
    return clean;
  }
  return input;
}

/**
 * Strips any accidental auth secrets/tokens before persisting an order into IndexedDB.
 */
export function sanitizeOrderForAdminCache(order: OrderRecord): OrderRecord {
  return stripSensitiveFields(order) as OrderRecord;
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Monotonic record resolver: never overwrites a newer revision or newer updatedAt
 * with an older stale response.
 */
export function pickNewerOrderRecord(existing: OrderRecord | undefined, incoming: OrderRecord): OrderRecord {
  if (!existing) return sanitizeOrderForAdminCache(incoming);

  const existingRev = typeof existing.revision === 'number' ? existing.revision : 0;
  const incomingRev = typeof incoming.revision === 'number' ? incoming.revision : 0;
  if (incomingRev > existingRev) return sanitizeOrderForAdminCache(incoming);
  if (existingRev > incomingRev) return sanitizeOrderForAdminCache(existing);

  const existingUpdated = Math.max(
    parseTimestampMs(existing.updatedAt),
    parseTimestampMs(existing.deletedAt),
    parseTimestampMs(existing.createdAt),
  );
  const incomingUpdated = Math.max(
    parseTimestampMs(incoming.updatedAt),
    parseTimestampMs(incoming.deletedAt),
    parseTimestampMs(incoming.createdAt),
  );

  if (incomingUpdated >= existingUpdated) {
    return sanitizeOrderForAdminCache(incoming);
  }
  return sanitizeOrderForAdminCache(existing);
}

/**
 * Merges cached/existing Admin orders with fresh server orders using stable server `order.id`.
 * Deduplicates records, preserves newer revisions, and keeps descending chronological order.
 */
export function mergeAdminOrdersConsistent(
  existingOrders: OrderRecord[],
  incomingOrders: OrderRecord[],
  options?: {replaceMissingFromTopPage?: boolean; topPageSize?: number},
): OrderRecord[] {
  const byId = new Map<string, OrderRecord>();

  for (const ord of existingOrders) {
    if (!ord?.id) continue;
    byId.set(ord.id, sanitizeOrderForAdminCache(ord));
  }

  for (const ord of incomingOrders) {
    if (!ord?.id) continue;
    const prev = byId.get(ord.id);
    byId.set(ord.id, pickNewerOrderRecord(prev, ord));
  }

  // If server returned a full fresh page and some older entries are beyond cache cap, trim oldest safely
  const merged = Array.from(byId.values()).sort((a, b) => {
    const diff = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (diff !== 0) return diff;
    return String(b.id).localeCompare(String(a.id));
  });

  if (options?.replaceMissingFromTopPage && incomingOrders.length > 0 && merged.length > MAX_CACHED_ADMIN_ORDERS) {
    return merged.slice(0, MAX_CACHED_ADMIN_ORDERS);
  }

  return merged.slice(0, MAX_CACHED_ADMIN_ORDERS);
}

export interface AdminOrderRefreshInput {
  cachedOrders: OrderRecord[];
  incomingOrders: OrderRecord[];
  hadError: boolean;
  isOffline: boolean;
  errorMessage?: string | null;
  totalCount?: number | null;
  hasMore?: boolean;
  pageSize?: number;
  existingPagination?: AdminOrderCachePagination;
  nowIso?: string;
}

export interface AdminOrderRefreshOutcome {
  orders: OrderRecord[];
  status: AdminOrdersCacheStatus;
  shouldPersistCache: boolean;
  pagination: AdminOrderCachePagination;
  lastSyncedAt?: string;
  errorMessage: string | null;
}

/**
 * Guarantees that a failed network request or error-induced empty response NEVER
 * wipes previously cached Admin orders or displays fake Orders = 0.
 */
export function resolveAdminOrderRefreshOutcome(
  input: AdminOrderRefreshInput,
): AdminOrderRefreshOutcome {
  const pageSize = Math.max(1, input.pageSize || input.existingPagination?.pageSize || 350);
  const existingPagination: AdminOrderCachePagination = input.existingPagination || {
    loadedPages: Math.max(1, Math.ceil(input.cachedOrders.length / pageSize)),
    pageSize,
    hasMore: Boolean(input.hasMore),
    totalKnown: input.cachedOrders.length > 0 ? input.cachedOrders.length : null,
  };

  if (input.isOffline) {
    return {
      orders: input.cachedOrders,
      status: 'offline',
      shouldPersistCache: false,
      pagination: existingPagination,
      errorMessage: input.errorMessage || null,
    };
  }

  if (input.hadError) {
    // If partial orders arrived alongside a warning, merge them safely; never wipe cache on empty error!
    const safeOrders =
      input.incomingOrders.length > 0
        ? mergeAdminOrdersConsistent(input.cachedOrders, input.incomingOrders)
        : input.cachedOrders;
    return {
      orders: safeOrders,
      status: 'sync_failed',
      shouldPersistCache: input.incomingOrders.length > 0,
      pagination: {
        ...existingPagination,
        totalKnown:
          typeof input.totalCount === 'number'
            ? Math.max(input.totalCount, safeOrders.length)
            : existingPagination.totalKnown,
      },
      errorMessage: input.errorMessage || 'Order synchronization failed — showing saved orders.',
    };
  }

  // Genuine successful server response
  const merged =
    input.incomingOrders.length === 0 && input.totalCount === 0
      ? []
      : mergeAdminOrdersConsistent(input.cachedOrders, input.incomingOrders, {
          replaceMissingFromTopPage: true,
          topPageSize: pageSize,
        });

  const nextLoadedPages = Math.max(1, Math.ceil(merged.length / pageSize));
  const totalKnown =
    typeof input.totalCount === 'number' ? input.totalCount : merged.length;
  const hasMore =
    typeof input.hasMore === 'boolean'
      ? input.hasMore
      : typeof input.totalCount === 'number'
        ? merged.length < input.totalCount
        : false;

  return {
    orders: merged,
    status: 'synced',
    shouldPersistCache: true,
    pagination: {
      loadedPages: nextLoadedPages,
      pageSize,
      hasMore,
      totalKnown,
    },
    lastSyncedAt: input.nowIso || new Date().toISOString(),
    errorMessage: null,
  };
}

function openAdminOrderCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(ADMIN_ORDER_CACHE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ADMIN_ORDER_CACHE_STORE)) {
          db.createObjectStore(ADMIN_ORDER_CACHE_STORE, {keyPath: 'accountKey'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function normalizeAccountKey(accountKey: string): string {
  return accountKey.trim().toLowerCase();
}

/**
 * Loads durable cached Admin orders from IndexedDB for a specific authorized Admin UID.
 */
export async function loadAdminOrderCache(accountKey: string): Promise<AdminOrderCacheRecord | null> {
  const key = normalizeAccountKey(accountKey);
  if (!key) return null;

  const db = await openAdminOrderCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ADMIN_ORDER_CACHE_STORE, 'readonly');
      const req = tx.objectStore(ADMIN_ORDER_CACHE_STORE).get(key);
      req.onsuccess = () => {
        const row = req.result as AdminOrderCacheRecord | undefined;
        if (!row || !Array.isArray(row.orders) || row.accountKey !== key) {
          resolve(null);
          return;
        }
        resolve({
          ...row,
          orders: row.orders.map((o) => sanitizeOrderForAdminCache(o)),
        });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists Admin orders, pagination state, and last sync timestamp into IndexedDB
 * isolated strictly under the authenticated Admin UID.
 */
export async function saveAdminOrderCache(
  accountKey: string,
  payload: {
    orders: OrderRecord[];
    pagination: AdminOrderCachePagination;
    lastSyncedAt: string | null;
  },
): Promise<boolean> {
  const key = normalizeAccountKey(accountKey);
  if (!key) return false;

  const db = await openAdminOrderCacheDb();
  if (!db) return false;

  const record: AdminOrderCacheRecord = {
    accountKey: key,
    orders: payload.orders.slice(0, MAX_CACHED_ADMIN_ORDERS).map((o) => sanitizeOrderForAdminCache(o)),
    pagination: {
      loadedPages: Math.max(1, payload.pagination.loadedPages || 1),
      pageSize: Math.max(1, payload.pagination.pageSize || 350),
      hasMore: Boolean(payload.pagination.hasMore),
      totalKnown:
        typeof payload.pagination.totalKnown === 'number'
          ? payload.pagination.totalKnown
          : payload.orders.length,
    },
    lastSyncedAt: payload.lastSyncedAt,
    savedAt: new Date().toISOString(),
    schemaVersion: ADMIN_ORDER_CACHE_SCHEMA_VERSION,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ADMIN_ORDER_CACHE_STORE, 'readwrite');
      tx.objectStore(ADMIN_ORDER_CACHE_STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Clears cached Admin orders immediately on logout, account switch, or access revocation.
 * If accountKey is omitted, wipes all accounts in the Admin order cache store.
 */
export async function clearAdminOrderCache(accountKey?: string): Promise<void> {
  const db = await openAdminOrderCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(ADMIN_ORDER_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(ADMIN_ORDER_CACHE_STORE);
      if (accountKey && accountKey.trim()) {
        const target = normalizeAccountKey(accountKey);
        store.delete(target);
        for (const prefix of ['admin_', 'counter_', 'waiter_', 'kitchen_']) {
          if (!target.startsWith(prefix)) {
            store.delete(`${prefix}${target}`);
          }
        }
      } else {
        store.clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
