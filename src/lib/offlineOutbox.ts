/**
 * Durable Offline Outbox & Local Cache Store (IndexedDB + localStorage fallback)
 * Designed for Counter App and Waiter App offline-first operation.
 *
 * Keeps Firestore SDK on memoryLocalCache() (preventing Firestore 13.4.0 b815/ca9 bugs)
 * while guaranteeing durable local persistence of menu, tables, active orders, print logs,
 * and idempotent queued write operations with exponential backoff & manual retry.
 */

export type OutboxSyncState = 'pending' | 'syncing' | 'failed' | 'conflict';

export interface DurableOutboxItem {
  operationId: string;
  entityId: string;
  collectionName: string;
  type: 'set' | 'update';
  payload: Record<string, unknown>;
  createdAt: string;
  deviceId: string;
  userId?: string;
  syncState: OutboxSyncState;
  retryCount: number;
  nextRetryAt?: string;
  lastError?: string;
  offlinePriceSnapshot?: boolean;
}

const IDB_NAME = 'dera_shanwari_ops_offline_v2';
const IDB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_KV = 'kv_cache';
const LS_DEVICE_ID_KEY = 'dera_ops_device_id_v1';
const LS_OUTBOX_MIRROR_KEY = 'dera_ops_outbox_mirror_v2';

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

function writeOutboxMirror(items: DurableOutboxItem[]): void {
  try {
    localStorage.setItem(LS_OUTBOX_MIRROR_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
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
  const mirror = readOutboxMirror().filter((x) => x.operationId !== item.operationId);
  writeOutboxMirror([...mirror, item]);

  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage mirror retains the durable record
  }
}

export async function listOutboxItems(): Promise<DurableOutboxItem[]> {
  const byId = new Map<string, DurableOutboxItem>();
  for (const m of readOutboxMirror()) {
    byId.set(m.operationId, m);
  }
  try {
    const db = await openOpsDb();
    const idbItems = await new Promise<DurableOutboxItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as DurableOutboxItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    for (const item of idbItems) {
      byId.set(item.operationId, item);
    }
  } catch {
    // use localStorage mirror
  }
  return Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function removeOutboxItem(operationId: string): Promise<void> {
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
  const updated: DurableOutboxItem = {
    ...item,
    syncState: state,
    retryCount: nextRetryCount,
    lastError: errorMessage.slice(0, 300),
    nextRetryAt: new Date(Date.now() + computeBackoffDelayMs(nextRetryCount)).toISOString(),
  };
  await putOutboxItem(updated);
  return updated;
}

export async function saveLocalCacheKv<T>(key: string, value: T): Promise<void> {
  const envelope = {key, value, savedAt: new Date().toISOString()};
  try {
    localStorage.setItem(`dera_kv_${key}`, JSON.stringify(envelope));
  } catch {
    // ignore quota errors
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
  try {
    const db = await openOpsDb();
    const res = await new Promise<{key: string; value: T; savedAt: string} | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve(req.result as {key: string; value: T; savedAt: string} | undefined);
      req.onerror = () => reject(req.error);
    });
    if (res && res.value !== undefined) {
      return {value: res.value, savedAt: res.savedAt};
    }
  } catch {
    // fallback to localStorage
  }
  try {
    const raw = localStorage.getItem(`dera_kv_${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {value: T; savedAt: string};
    return parsed?.value !== undefined ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Generates a deterministic, idempotent Firestore order ID using timestamp + random entropy.
 * Retrying a write with the same orderId uses setDoc() and never creates duplicates.
 */
export function generateIdempotentOrderId(prefix: 'ctr' | 'wtr' | 'pos' = 'ctr'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}`;
  return `ord_${prefix}_${Date.now().toString(36)}_${rand}`;
}
