import {apiUrl} from './apiClient';
import {isOpFlushableForUid, type OfflineQueuedOp} from './offlineQueue';

export type SyncHistoryPortal = 'customer' | 'counter' | 'waiter' | 'rider' | 'admin';

export type SyncHistoryOperationType =
  | 'create_order'
  | 'whatsapp_import'
  | 'table_open'
  | 'table_add_items'
  | 'bump_order'
  | 'rider_status'
  | 'order_update';

export type SyncHistoryState =
  | 'saved_locally'
  | 'waiting_for_internet'
  | 'syncing'
  | 'synced_to_admin'
  | 'sync_failed'
  | 'conflict'
  | 'dead_letter';

export type LocalPrintState = 'not_applicable' | 'not_printed' | 'printing' | 'printed_locally' | 'print_failed';

export interface PortalSyncHistoryEntry {
  eventId: string;
  localRecordId: string;
  serverRecordId?: string;
  orderNumber?: string;
  tableLabel?: string;
  portal: SyncHistoryPortal;
  source?: string;
  operationType: SyncHistoryOperationType;
  deviceId: string;
  createdAt: string;
  syncStatus: SyncHistoryState;
  printStatus: LocalPrintState;
  bumpSyncStatus?: 'none' | 'waiting' | 'synced' | 'failed' | 'conflict';
  retryCount: number;
  lastRetryAt?: string;
  failureReason?: string;
  dependsOnEventId?: string;
  /** Staff naam aur uid, Admin record ke liye. */
  staffName?: string;
  ownerUid?: string;
  updatedAt?: string;
}

const DB_NAME = 'dera_portal_sync_history_v1';
const STORE_NAME = 'sync_history';
const LS_FALLBACK_KEY = 'dera_portal_sync_history_fallback_v1';
const MAX_HISTORY_ENTRIES = 250;

/**
 * Bounded exponential backoff with jitter (1.5s base, 60s cap).
 */
export function computeBackoffWithJitterMs(retryCount: number, rand = Math.random()): number {
  const safeRetries = Math.max(0, Math.min(6, Math.floor(retryCount)));
  const base = Math.min(60_000, 1500 * Math.pow(2, safeRetries));
  const jitter = Math.round(base * 0.2 * Math.max(0, Math.min(1, rand)));
  return Math.min(60_000, base + jitter);
}

/**
 * Sorts pending sync operations in strict dependency order:
 * 1. create_order / whatsapp_import / table_open
 * 2. table_add_items / order_update
 * 3. bump_order / rider_status
 * Tie-breaker: createdAt ascending.
 */
export function sortSyncEntriesByDependency<
  T extends {operationType: SyncHistoryOperationType; createdAt: string; eventId?: string; dependsOnEventId?: string},
>(entries: T[]): T[] {
  const rank: Record<SyncHistoryOperationType, number> = {
    create_order: 1,
    whatsapp_import: 1,
    table_open: 1,
    table_add_items: 2,
    order_update: 2,
    bump_order: 3,
    rider_status: 3,
  };
  return [...entries].sort((a, b) => {
    if (a.dependsOnEventId && b.eventId && a.dependsOnEventId === b.eventId) return 1;
    if (b.dependsOnEventId && a.eventId && b.dependsOnEventId === a.eventId) return -1;
    const rDiff = (rank[a.operationType] || 9) - (rank[b.operationType] || 9);
    if (rDiff !== 0) return rDiff;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });
}

/**
 * Real server connectivity check — never trusts navigator.onLine alone.
 * Probes lightweight `/api/health` with a short timeout.
 */
export async function checkServerConnectivity(timeoutMs = 3500): Promise<{
  online: boolean;
  httpStatus?: number;
  reason?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {online: false, reason: 'Browser reports offline'};
  }
  if (typeof fetch !== 'undefined') {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const resp = await fetch(apiUrl('/api/health'), {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });
      if (timer) clearTimeout(timer);
      return {online: resp.status > 0 && resp.status < 600, httpStatus: resp.status};
    } catch (err) {
      if (timer) clearTimeout(timer);
      return {
        online: false,
        reason: err instanceof Error ? err.message : 'Server unreachable',
      };
    }
  }
  return {online: true};
}

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, {keyPath: 'eventId'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLsHistory(): PortalSyncHistoryEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PortalSyncHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

/**
 * History ki had par sirf synced entry girti hai. Waiting, failed aur
 * dead-letter entry khamoshi se kabhi nahi girti, warna atka order gum hoga.
 */
export function pruneSyncHistoryEntries(
  entries: readonly PortalSyncHistoryEntry[],
  max = MAX_HISTORY_ENTRIES,
): PortalSyncHistoryEntry[] {
  if (entries.length <= max) return [...entries];
  const keep = entries.filter((e) => e.syncStatus !== 'synced_to_admin');
  const synced = entries.filter((e) => e.syncStatus === 'synced_to_admin');
  const room = Math.max(0, max - keep.length);
  return [...keep, ...synced.slice(0, room)].sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
  );
}

function writeLsHistory(entries: PortalSyncHistoryEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(pruneSyncHistoryEntries(entries)));
  } catch {
    // ignore quota errors
  }
}

export async function listSyncHistoryEntries(portal?: SyncHistoryPortal): Promise<PortalSyncHistoryEntry[]> {
  const merged = new Map<string, PortalSyncHistoryEntry>();
  const mergeEntry = (item: PortalSyncHistoryEntry) => {
    if (!item?.eventId) return;
    const prev = merged.get(item.eventId);
    if (!prev) {
      merged.set(item.eventId, item);
      return;
    }
    const prevTs = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
    const itemTs = Date.parse(item.updatedAt || item.createdAt || '') || 0;
    if (itemTs >= prevTs) merged.set(item.eventId, item);
  };
  for (const item of readLsHistory()) mergeEntry(item);
  const db = await openHistoryDb();
  if (db) {
    const idbItems = await new Promise<PortalSyncHistoryEntry[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as PortalSyncHistoryEntry[]) : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const item of idbItems) mergeEntry(item);
  }

  return pruneSyncHistoryEntries(
    Array.from(merged.values())
      .filter((entry) => (!portal ? true : entry.portal === portal))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
  );
}

export async function recordSyncHistoryEntry(entryInput: PortalSyncHistoryEntry): Promise<void> {
  const entry: PortalSyncHistoryEntry = {...entryInput, updatedAt: new Date().toISOString()};
  const existing = readLsHistory().filter((e) => e.eventId !== entry.eventId);
  writeLsHistory([entry, ...existing]);

  const db = await openHistoryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function patchSyncHistoryEntry(
  eventId: string,
  patch: Partial<PortalSyncHistoryEntry>,
): Promise<PortalSyncHistoryEntry | null> {
  const all = await listSyncHistoryEntries();
  const target = all.find((e) => e.eventId === eventId);
  if (!target) return null;
  const updated: PortalSyncHistoryEntry = {...target, ...patch};
  await recordSyncHistoryEntry(updated);
  return updated;
}

export interface BatchSyncOperationInput {
  eventId: string;
  idempotencyKey: string;
  operationType: 'bump_order' | 'order_status' | 'rider_status';
  orderId: string;
  expectedRevision?: number;
  clientUpdatedAt?: string;
  payload: Record<string, unknown>;
}

export interface BatchSyncOperationResult {
  eventId: string;
  idempotencyKey: string;
  status: 'applied' | 'duplicate_skipped' | 'conflict' | 'failed';
  serverRecordId?: string;
  serverRevision?: number;
  error?: string;
}

/**
 * Flushes queued offline operations (such as Waiter offline Bump events) through
 * the authenticated server-side `/api/ops/sync-batch` proxy with version/conflict protection.
 */
export async function syncOfflineOpsViaServerProxy(params: {
  idToken: string;
  deviceId: string;
  portal: SyncHistoryPortal;
  operations: BatchSyncOperationInput[];
}): Promise<BatchSyncOperationResult[]> {
  if (!params.operations.length || !params.idToken) return [];
  const resp = await fetch(apiUrl('/api/ops/sync-batch'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      deviceId: params.deviceId,
      portal: params.portal,
      operations: params.operations,
    }),
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as {error?: string};
    throw new Error(body.error || `Sync batch rejected (${resp.status})`);
  }
  const data = (await resp.json()) as {results?: BatchSyncOperationResult[]};
  return Array.isArray(data.results) ? data.results : [];
}

/**
 * Flush ka plan: kaunsi op abhi jayegi, kaunsi backoff par rukegi, kaunsi
 * doosre staff ki hai (automatic nahi jayegi, dead-letter ishara milega),
 * aur kaunsi pehle se dead-letter hai. Asal bhejna AdminDataContext karta hai.
 */
export function planOfflineFlush(
  ops: readonly OfflineQueuedOp[],
  uid: string | null | undefined,
  nowMs = Date.now(),
  forceRetry = false,
): {
  ready: OfflineQueuedOp[];
  waitingBackoff: OfflineQueuedOp[];
  otherOwner: OfflineQueuedOp[];
  deadLetter: OfflineQueuedOp[];
} {
  const ready: OfflineQueuedOp[] = [];
  const waitingBackoff: OfflineQueuedOp[] = [];
  const otherOwner: OfflineQueuedOp[] = [];
  const deadLetter: OfflineQueuedOp[] = [];
  const sorted = [...ops].sort((a, b) => {
    const diff = (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0);
    return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
  });
  for (const op of sorted) {
    if ((op.status || 'pending') === 'dead_letter') {
      deadLetter.push(op);
      continue;
    }
    if (!isOpFlushableForUid(op, uid)) {
      otherOwner.push(op);
      continue;
    }
    if (!forceRetry && op.nextRetryAt) {
      const retryAtMs = Date.parse(op.nextRetryAt);
      if (Number.isFinite(retryAtMs) && retryAtMs > nowMs) {
        waitingBackoff.push(op);
        continue;
      }
    }
    ready.push(op);
  }
  return {ready, waitingBackoff, otherOwner, deadLetter};
}
