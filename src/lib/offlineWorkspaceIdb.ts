import type {CachedWorkspaceSnapshot} from './localCache';
import type {OrderRecord} from '../types';

export interface PersistedPrinterSettings {
  paperWidth: '56mm' | '58mm' | '80mm' | 'custom';
  customCols: number;
  connectionMode: string;
  rawbtTransport: 'auto' | 'wifi' | 'bluetooth';
  printMode: 'rawbt' | 'browser';
  wifiHost?: string;
  wifiPort?: number;
  updatedAt: string;
}

export interface SyncConflictRecord {
  id: string;
  opId: string;
  orderId: string;
  orderNumber: string;
  reason: string;
  serverRevision: number;
  queuedRevision?: number;
  serverPaidPkr?: number;
  queuedPaidPkr?: number;
  detectedAt: string;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  reason?: string;
  serverRevision: number;
  queuedRevision?: number;
}

const IDB_NAME = 'dera_shanwari_workspace_idb_v1';
const IDB_STORE = 'workspace_kv';
const SNAPSHOT_KEY = 'workspace_snapshot_v1';
const PRINTER_KEY = 'printer_settings_v1';
const CONFLICTS_KEY = 'sync_conflicts_v1';
const CONFLICTS_LS_KEY = 'dera_shanwari_sync_conflicts_v1';
const PRINTER_LS_KEY = 'dera_shanwari_printer_bundle_v1';

function openWorkspaceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, {keyPath: 'key'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await openWorkspaceDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({key, value, savedAt: new Date().toISOString()});
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openWorkspaceDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const row = req.result as {key: string; value: T} | undefined;
        resolve(row ? row.value : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists full workspace state (categories, menu items, tables, active orders, table bills,
 * settings, customers, riders, waiters) into IndexedDB without localStorage's 5MB limit.
 */
export async function saveWorkspaceSnapshotIdb(snapshot: CachedWorkspaceSnapshot): Promise<void> {
  const fullSnapshot: CachedWorkspaceSnapshot = {
    ...snapshot,
    savedAt: snapshot.savedAt || new Date().toISOString(),
  };
  await idbPut(SNAPSHOT_KEY, fullSnapshot);
}

/**
 * Loads the persisted workspace snapshot from IndexedDB after app restart or offline boot.
 */
export async function loadWorkspaceSnapshotIdb(): Promise<CachedWorkspaceSnapshot | null> {
  return idbGet<CachedWorkspaceSnapshot>(SNAPSHOT_KEY);
}

/**
 * Persists printer configuration in both IndexedDB and localStorage so paper width (56/58/80mm)
 * and RawBT transport settings survive offline restarts.
 */
export async function savePrinterSettingsIdb(config: PersistedPrinterSettings): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PRINTER_LS_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore
  }
  await idbPut(PRINTER_KEY, config);
}

export async function loadPrinterSettingsIdb(): Promise<PersistedPrinterSettings | null> {
  const fromIdb = await idbGet<PersistedPrinterSettings>(PRINTER_KEY);
  if (fromIdb) return fromIdb;
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PRINTER_LS_KEY);
    return raw ? (JSON.parse(raw) as PersistedPrinterSettings) : null;
  } catch {
    return null;
  }
}

export function listSyncConflictsSync(): SyncConflictRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CONFLICTS_LS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SyncConflictRecord[]) : [];
  } catch {
    return [];
  }
}

export async function listSyncConflictsIdb(): Promise<SyncConflictRecord[]> {
  const fromIdb = await idbGet<SyncConflictRecord[]>(CONFLICTS_KEY);
  if (Array.isArray(fromIdb) && fromIdb.length > 0) return fromIdb;
  return listSyncConflictsSync();
}

export async function recordSyncConflict(conflict: SyncConflictRecord): Promise<SyncConflictRecord[]> {
  const existing = (await listSyncConflictsIdb()).filter(
    (c) => c.id !== conflict.id && c.opId !== conflict.opId,
  );
  const next = [conflict, ...existing].slice(0, 50);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CONFLICTS_LS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  await idbPut(CONFLICTS_KEY, next);
  return next;
}

export async function dismissSyncConflictIdb(conflictId: string): Promise<SyncConflictRecord[]> {
  const next = (await listSyncConflictsIdb()).filter((c) => c.id !== conflictId);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CONFLICTS_LS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  await idbPut(CONFLICTS_KEY, next);
  return next;
}

/**
 * Pure conflict detector executed during offline queue synchronization before applying
 * queued mutations to an existing server order.
 *
 * Financial safety rule:
 * - NEVER silently overwrite newer server financial state (higher paidPkr, server already
 *   paid/settled/completed/cancelled, or stale orderRevision touching totals/items/payment).
 */
export function detectOfflineFinancialConflict(
  liveOrder: OrderRecord,
  queuedPayload: Record<string, unknown>,
  expectedRevision?: number,
): ConflictCheckResult {
  const serverRevision = Number(liveOrder.orderRevision) || 1;
  const queuedRevision =
    typeof queuedPayload.orderRevision === 'number'
      ? queuedPayload.orderRevision
      : typeof expectedRevision === 'number'
        ? expectedRevision
        : undefined;

  const livePaid = Math.max(0, Number(liveOrder.paidPkr) || 0);
  const queuedPaid =
    typeof queuedPayload.paidPkr === 'number' ? Math.max(0, queuedPayload.paidPkr) : undefined;

  const touchesFinancials =
    queuedPayload.paidPkr !== undefined ||
    queuedPayload.totalPkr !== undefined ||
    queuedPayload.paymentStatus !== undefined ||
    queuedPayload.paymentLedger !== undefined ||
    queuedPayload.items !== undefined;

  // 1. Server already finalized (completed or cancelled) while offline device tried to mutate order items/financials
  if (
    (liveOrder.status === 'completed' || liveOrder.status === 'cancelled') &&
    touchesFinancials &&
    queuedPayload.status !== liveOrder.status
  ) {
    return {
      hasConflict: true,
      reason: `Order #${liveOrder.orderNumber} was already ${liveOrder.status} on server (rev ${serverRevision}). Offline changes were held to prevent overwriting finalized records.`,
      serverRevision,
      queuedRevision,
    };
  }

  // 2. Server already has higher payment recorded than queued payload
  if (queuedPaid !== undefined && livePaid > queuedPaid) {
    return {
      hasConflict: true,
      reason: `Order #${liveOrder.orderNumber} already has Rs ${livePaid} paid on server vs Rs ${queuedPaid} in offline update. Newer payment preserved.`,
      serverRevision,
      queuedRevision,
    };
  }

  // 3. Server already marked order PAID, but queued payload tries to mark it unpaid/partial
  if (
    liveOrder.paymentStatus === 'paid' &&
    typeof queuedPayload.paymentStatus === 'string' &&
    queuedPayload.paymentStatus !== 'paid'
  ) {
    return {
      hasConflict: true,
      reason: `Order #${liveOrder.orderNumber} is already PAID on server. Offline payment status "${queuedPayload.paymentStatus}" blocked to protect financial data.`,
      serverRevision,
      queuedRevision,
    };
  }

  // 4. Explicit revision mismatch where server moved ahead on financial fields
  if (
    expectedRevision !== undefined &&
    serverRevision > expectedRevision &&
    touchesFinancials
  ) {
    return {
      hasConflict: true,
      reason: `Order #${liveOrder.orderNumber} changed on server (rev ${serverRevision} > expected rev ${expectedRevision}). Manual review required to avoid overwriting newer changes.`,
      serverRevision,
      queuedRevision: expectedRevision,
    };
  }

  return {hasConflict: false, serverRevision, queuedRevision};
}
