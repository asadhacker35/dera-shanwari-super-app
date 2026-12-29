/**
 * Durable Offline Outbox & Local Cache Store (IndexedDB + localStorage fallback)
 * Designed for Counter App and Waiter App offline-first operation.
 *
 * Keeps Firestore SDK on memoryLocalCache() (preventing Firestore 13.4.0 b815/ca9 bugs)
 * while guaranteeing durable local persistence of menu, tables, active orders, print logs,
 * and idempotent queued write operations with exponential backoff & manual retry.
 */

import {compareDateAsc} from './format';

export type OutboxSyncState = 'pending' | 'syncing' | 'failed' | 'conflict' | 'dead_letter';
export type OutboxSyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';
export type OutboxSourcePortal = 'counter' | 'waiter' | 'rider' | 'admin' | 'customer';

export interface DurableOutboxItem {
  operationId: string;
  clientUuid?: string;
  idempotencyKey?: string;
  entityId: string;
  collectionName: string;
  type: 'set' | 'update';
  payload: Record<string, unknown>;
  createdAt: string;
  deviceId: string;
  sourcePortal?: OutboxSourcePortal;
  userId?: string;
  syncState: OutboxSyncState;
  syncStatus?: OutboxSyncStatus;
  retryCount: number;
  nextRetryAt?: string;
  lastError?: string;
  offlinePriceSnapshot?: boolean;
  staffName?: string;
  /** Mirror/IDB merge ke liye version, purana naya ko nahi harata. */
  version?: number;
  updatedAt?: string;
  deadLetterAt?: string;
}

export const OUTBOX_MAX_RETRIES = 10;

const IDB_NAME = 'dera_shanwari_ops_offline_v2';
const IDB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_KV = 'kv_cache';
const LS_DEVICE_ID_KEY = 'dera_ops_device_id_v1';
const LS_OUTBOX_MIRROR_KEY = 'dera_ops_outbox_mirror_v2';
const LS_OUTBOX_TOMBSTONE_KEY = 'dera_ops_outbox_tombstones_v1';

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `uuid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Sync priority ordering when flushing the offline outbox:
 * 1. Orders & order status updates
 * 2. Payments & khata ledger
 * 3. Customers
 * 4. Rider assignments & delivery events
 * 5. Tables & floors
 * 6. Logs, notifications, print jobs & other metadata
 */
export function getOutboxCollectionPriority(collectionName: string): number {
  const col = (collectionName || '').trim().toLowerCase();
  if (col === 'orders' || col.startsWith('orders/')) return 1;
  if (
    col === 'payments' ||
    col === 'khatatransactions' ||
    col === 'cashsessions' ||
    col.includes('payment') ||
    col.includes('khata')
  ) {
    return 2;
  }
  if (col === 'customers') return 3;
  if (
    col === 'riderassignments' ||
    col === 'riders' ||
    col === 'ridersos' ||
    col === 'publicordertracking' ||
    col.startsWith('rider')
  ) {
    return 4;
  }
  if (col === 'tables' || col === 'floors') return 5;
  return 6;
}

export function sortOutboxByPriority(items: DurableOutboxItem[]): DurableOutboxItem[] {
  return [...items].sort((a, b) => {
    const pa = getOutboxCollectionPriority(a.collectionName);
    const pb = getOutboxCollectionPriority(b.collectionName);
    if (pa !== pb) return pa - pb;
    return compareDateAsc(a.createdAt, b.createdAt);
  });
}

function mapSyncStateToStatus(state: OutboxSyncState, explicit?: OutboxSyncStatus): OutboxSyncStatus {
  if (explicit === 'pending' || explicit === 'syncing' || explicit === 'synced' || explicit === 'failed') {
    return explicit;
  }
  if (state === 'syncing') return 'syncing';
  if (state === 'failed' || state === 'conflict' || state === 'dead_letter') return 'failed';
  return 'pending';
}

function normalizeOutboxItem(item: DurableOutboxItem): DurableOutboxItem {
  const deviceId = item.deviceId || getOrCreateDeviceId();
  const clientUuid = item.clientUuid || generateClientUuid();
  const idempotencyKey =
    item.idempotencyKey || `${item.collectionName}:${item.entityId}:${item.operationId}`;
  const sourcePortal: OutboxSourcePortal = item.sourcePortal || 'counter';
  const syncStatus = mapSyncStateToStatus(item.syncState, item.syncStatus);
  return {
    ...item,
    clientUuid,
    idempotencyKey,
    deviceId,
    sourcePortal,
    syncStatus,
  };
}

export function createOutboxRecord(params: {
  operationId?: string;
  entityId: string;
  collectionName: string;
  type: 'set' | 'update';
  payload: Record<string, unknown>;
  sourcePortal: OutboxSourcePortal;
  userId?: string;
  idempotencyKey?: string;
  offlinePriceSnapshot?: boolean;
}): DurableOutboxItem {
  const nowIso = new Date().toISOString();
  const clientUuid = generateClientUuid();
  const operationId =
    params.operationId || `op_${params.sourcePortal}_${Date.now().toString(36)}_${clientUuid.slice(0, 8)}`;
  const deviceId = getOrCreateDeviceId(params.sourcePortal.slice(0, 3));
  return normalizeOutboxItem({
    operationId,
    clientUuid,
    idempotencyKey:
      params.idempotencyKey || `${params.collectionName}:${params.entityId}:${operationId}`,
    entityId: params.entityId,
    collectionName: params.collectionName,
    type: params.type,
    payload: params.payload,
    createdAt: nowIso,
    deviceId,
    sourcePortal: params.sourcePortal,
    userId: params.userId,
    syncState: 'pending',
    syncStatus: 'pending',
    retryCount: 0,
    offlinePriceSnapshot: params.offlinePriceSnapshot,
  });
}

export function getOrCreateDeviceId(prefix = 'dev'): string {
  try {
    const existing = localStorage.getItem(LS_DEVICE_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const generated = `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(LS_DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `${prefix}_mem_${Date.now().toString(36)}`;
  }
}

export function computeBackoffDelayMs(retryCount: number): number {
  const capped = Math.min(Math.max(0, retryCount), 6);
  return Math.min(60_000, 1_500 * Math.pow(2, capped));
}

function readOutboxMirror(): DurableOutboxItem[] {
  try {
    const raw = localStorage.getItem(LS_OUTBOX_MIRROR_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DurableOutboxItem[]) : [];
  } catch {
    return [];
  }
}

function writeOutboxMirror(items: DurableOutboxItem[]): boolean {
  try {
    localStorage.setItem(LS_OUTBOX_MIRROR_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

function readOutboxTombstones(): Map<string, number> {
  try {
    const raw = localStorage.getItem(LS_OUTBOX_TOMBSTONE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return new Map();
    return new Map(
      parsed
        .filter((t) => t && typeof t.id === 'string')
        .map((t) => [t.id as string, Number(t.removedAtMs) || 0]),
    );
  } catch {
    return new Map();
  }
}

function writeOutboxTombstone(operationId: string): void {
  try {
    const tomb = readOutboxTombstones();
    tomb.set(operationId, Date.now());
    const rows = Array.from(tomb.entries())
      .slice(-500)
      .map(([id, removedAtMs]) => ({id, removedAtMs}));
    localStorage.setItem(LS_OUTBOX_TOMBSTONE_KEY, JSON.stringify(rows));
  } catch {
    // ignore
  }
}

/** Mirror aur IDB merge version/updatedAt se, tombstone wali op zinda nahi hoti. */
export function mergeOutboxItems(
  a: readonly DurableOutboxItem[],
  b: readonly DurableOutboxItem[],
  tombstones: ReadonlyMap<string, number> = new Map(),
): DurableOutboxItem[] {
  const byId = new Map<string, DurableOutboxItem>();
  for (const raw of [...a, ...b]) {
    if (!raw?.operationId) continue;
    const item = normalizeOutboxItem(raw);
    const prev = byId.get(item.operationId);
    if (!prev) {
      byId.set(item.operationId, item);
      continue;
    }
    const prevVer = prev.version || 0;
    const itemVer = item.version || 0;
    if (itemVer > prevVer) byId.set(item.operationId, item);
    else if (itemVer === prevVer) {
      const prevTs = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
      const itemTs = Date.parse(item.updatedAt || item.createdAt || '') || 0;
      if (itemTs >= prevTs) byId.set(item.operationId, item);
    }
  }
  return Array.from(byId.values()).filter((item) => {
    const removedAtMs = tombstones.get(item.operationId);
    if (!removedAtMs) return true;
    const itemTs = Date.parse(item.updatedAt || item.createdAt || '') || 0;
    return itemTs > removedAtMs;
  });
}

function openOpsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, {keyPath: 'operationId'});
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, {keyPath: 'key'});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putOutboxItem(item: DurableOutboxItem): Promise<void> {
  const normalized = normalizeOutboxItem({
    ...item,
    version: (item.version || 0) + 1,
    updatedAt: new Date().toISOString(),
  });
  const mirror = readOutboxMirror().filter((x) => x.operationId !== normalized.operationId);
  const lsOk = writeOutboxMirror([...mirror, normalized]);

  let idbOk = false;
  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idbOk = true;
  } catch {
    idbOk = false;
  }
  if (!lsOk && !idbOk) {
    throw new Error(
      'Offline record phone mein save nahi ho saka. Jagah khali karke dobara try karo.',
    );
  }
}

export async function listOutboxItems(
  sourcePortal?: OutboxSourcePortal,
  ownerUid?: string,
): Promise<DurableOutboxItem[]> {
  let idbItems: DurableOutboxItem[] = [];
  try {
    const db = await openOpsDb();
    idbItems = await new Promise<DurableOutboxItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as DurableOutboxItem[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    // use localStorage mirror
  }
  const all = mergeOutboxItems(readOutboxMirror(), idbItems, readOutboxTombstones()).filter(
    (item) =>
      (!sourcePortal || item.sourcePortal === sourcePortal) &&
      // uid diya jaye to sirf usi staff ki op, shared phone par purana data nahi.
      (!ownerUid || item.userId === ownerUid),
  );
  return sortOutboxByPriority(all);
}

export async function removeOutboxItem(operationId: string): Promise<void> {
  writeOutboxTombstone(operationId);
  writeOutboxMirror(readOutboxMirror().filter((x) => x.operationId !== operationId));
  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).delete(operationId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function markOutboxItemRetry(
  item: DurableOutboxItem,
  errorMessage: string,
  state: 'failed' | 'conflict' = 'failed',
): Promise<DurableOutboxItem> {
  const nextRetryCount = (item.retryCount || 0) + 1;
  const deadLetter = nextRetryCount >= OUTBOX_MAX_RETRIES;
  const updated: DurableOutboxItem = normalizeOutboxItem({
    ...item,
    syncState: deadLetter ? 'dead_letter' : state,
    syncStatus: 'failed',
    retryCount: nextRetryCount,
    lastError: errorMessage.slice(0, 300),
    nextRetryAt: deadLetter
      ? undefined
      : new Date(Date.now() + computeBackoffDelayMs(nextRetryCount)).toISOString(),
    ...(deadLetter ? {deadLetterAt: new Date().toISOString()} : {}),
  });
  await putOutboxItem(updated);
  return updated;
}

const kvMemoryCache = new Map<string, {value: unknown; savedAt: string; expiresAtMs?: number}>();

export async function saveLocalCacheKv<T>(
  key: string,
  value: T,
  options?: {maxAgeMs?: number; skipLocalStorage?: boolean},
): Promise<void> {
  const nowMs = Date.now();
  const envelope = {
    key,
    value,
    savedAt: new Date(nowMs).toISOString(),
    ...(options?.maxAgeMs ? {expiresAtMs: nowMs + options.maxAgeMs} : {}),
  };
  kvMemoryCache.set(key, envelope);
  // Avoid duplicating private rider assignments into synchronous localStorage
  const skipLs = options?.skipLocalStorage ?? key.startsWith('rider_assignments_');
  if (!skipLs) {
    try {
      localStorage.setItem(`dera_kv_${key}`, JSON.stringify(envelope));
    } catch {
      // ignore quota errors
    }
  } else {
    try {
      localStorage.removeItem(`dera_kv_${key}`);
    } catch {
      // ignore
    }
  }
  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(envelope);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadLocalCacheKv<T>(key: string): Promise<{value: T; savedAt: string} | null> {
  const nowMs = Date.now();
  const mem = kvMemoryCache.get(key);
  if (mem && (!mem.expiresAtMs || nowMs < mem.expiresAtMs)) {
    return {value: mem.value as T, savedAt: mem.savedAt};
  }
  try {
    const db = await openOpsDb();
    const res = await new Promise<
      {key: string; value: T; savedAt: string; expiresAtMs?: number} | undefined
    >((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () =>
        resolve(req.result as {key: string; value: T; savedAt: string; expiresAtMs?: number} | undefined);
      req.onerror = () => reject(req.error);
    });
    if (res && res.value !== undefined) {
      if (res.expiresAtMs && nowMs >= res.expiresAtMs) {
        void deleteLocalCacheKv(key);
        return null;
      }
      kvMemoryCache.set(key, {value: res.value, savedAt: res.savedAt, expiresAtMs: res.expiresAtMs});
      return {value: res.value, savedAt: res.savedAt};
    }
  } catch {
    // fallback to localStorage
  }
  try {
    const raw = localStorage.getItem(`dera_kv_${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {value: T; savedAt: string; expiresAtMs?: number};
    if (parsed?.expiresAtMs && nowMs >= parsed.expiresAtMs) {
      localStorage.removeItem(`dera_kv_${key}`);
      return null;
    }
    return parsed?.value !== undefined ? {value: parsed.value, savedAt: parsed.savedAt} : null;
  } catch {
    return null;
  }
}

export async function deleteLocalCacheKv(key: string): Promise<void> {
  kvMemoryCache.delete(key);
  try {
    localStorage.removeItem(`dera_kv_${key}`);
  } catch {
    // ignore
  }
  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function deleteLocalCacheKvByPrefix(prefix: string): Promise<void> {
  for (const k of Array.from(kvMemoryCache.keys())) {
    if (k.startsWith(prefix)) kvMemoryCache.delete(k);
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`dera_kv_${prefix}`)) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // ignore
  }
  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      const req = tx.objectStore(STORE_KV).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const row = cursor.value as {key?: string};
        if (row?.key && row.key.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

/**
 * Generates a deterministic, idempotent Firestore order ID using timestamp + random entropy.
 * Retrying a write with the same orderId uses setDoc() and never creates duplicates.
 */
export function generateIdempotentOrderId(prefix: 'ctr' | 'wtr' | 'pos' | 'rdr' = 'ctr'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}`;
  return `ord_${prefix}_${Date.now().toString(36)}_${rand}`;
}
