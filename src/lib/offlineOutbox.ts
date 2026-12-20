/**
 * Durable Offline Outbox & Local Cache Store (IndexedDB + localStorage fallback)
 * Designed for Counter App and Waiter App offline-first operation.
 *
 * Keeps Firestore SDK on memoryLocalCache() (preventing Firestore 13.4.0 b815/ca9 bugs)
 * while guaranteeing durable local persistence of menu, tables, active orders, print logs,
 * and idempotent queued write operations with exponential backoff & manual retry.
 */

import {compareDateAsc} from './format';

export type OutboxSyncState = 'pending' | 'syncing' | 'failed' | 'conflict';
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
}

const IDB_NAME = 'dera_shanwari_ops_offline_v2';
const IDB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_KV = 'kv_cache';
const LS_DEVICE_ID_KEY = 'dera_ops_device_id_v1';
const LS_OUTBOX_MIRROR_KEY = 'dera_ops_outbox_mirror_v2';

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
  if (state === 'failed' || state === 'conflict') return 'failed';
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
  const normalized = normalizeOutboxItem(item);
  const mirror = readOutboxMirror().filter((x) => x.operationId !== normalized.operationId);
  writeOutboxMirror([...mirror, normalized]);

  try {
    const db = await openOpsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage mirror retains the durable record
  }
}

export async function listOutboxItems(sourcePortal?: OutboxSourcePortal): Promise<DurableOutboxItem[]> {
  const byId = new Map<string, DurableOutboxItem>();
  for (const m of readOutboxMirror()) {
    const norm = normalizeOutboxItem(m);
    byId.set(norm.operationId, norm);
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
      const norm = normalizeOutboxItem(item);
      byId.set(norm.operationId, norm);
    }
  } catch {
    // use localStorage mirror
  }
  const all = Array.from(byId.values()).filter((item) =>
    sourcePortal ? item.sourcePortal === sourcePortal : true,
  );
  return sortOutboxByPriority(all);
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
  const updated: DurableOutboxItem = normalizeOutboxItem({
    ...item,
    syncState: state,
    syncStatus: 'failed',
    retryCount: nextRetryCount,
    lastError: errorMessage.slice(0, 300),
    nextRetryAt: new Date(Date.now() + computeBackoffDelayMs(nextRetryCount)).toISOString(),
  });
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
export function generateIdempotentOrderId(prefix: 'ctr' | 'wtr' | 'pos' | 'rdr' | 'wa' = 'ctr'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}`;
  return `ord_${prefix}_${Date.now().toString(36)}_${rand}`;
}
