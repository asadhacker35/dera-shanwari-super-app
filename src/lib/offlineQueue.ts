export interface OfflineQueuedOp {
  id: string;
  idempotencyKey: string;
  collectionName: string;
  docId: string;
  action: 'set' | 'update' | 'delete' | 'payment_collect' | 'khata_tx';
  payload?: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  status?: 'pending' | 'syncing' | 'failed';
  lastError?: string;
  nextRetryAt?: string;
}

const DB_NAME = 'dera_shanwari_offline_db';
const STORE_NAME = 'sync_queue';
const LS_FALLBACK_KEY = 'dera_shanwari_offline_sync_queue_v2';

function readLsFallback(): OfflineQueuedOp[] {
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueuedOp[]) : [];
  } catch {
    return [];
  }
}

function writeLsFallback(ops: OfflineQueuedOp[]): void {
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(ops));
  } catch {
    // ignore quota errors
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {keyPath: 'id'});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function getOfflineOpSyncPriority(op: OfflineQueuedOp): number {
  if (op.action === 'delete') return 6;
  if (op.collectionName === 'orders' && op.action === 'set') return 0;
  if (op.collectionName === 'orders' && op.action === 'update') return 1;
  if (op.action === 'payment_collect' || op.action === 'khata_tx') return 2;
  if (op.collectionName === 'riderAssignments') return 3;
  if (op.collectionName === 'tables' || op.collectionName === 'floors') return 4;
  return 5;
}

export function sortOfflineOpsByDependency(ops: OfflineQueuedOp[]): OfflineQueuedOp[] {
  return [...ops].sort((a, b) => {
    const pDiff = getOfflineOpSyncPriority(a) - getOfflineOpSyncPriority(b);
    if (pDiff !== 0) return pDiff;
    const tA = Date.parse(a.createdAt || '') || 0;
    const tB = Date.parse(b.createdAt || '') || 0;
    if (tA !== tB) return tA - tB;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

export async function enqueueOfflineOp(op: Omit<OfflineQueuedOp, 'attempts'>): Promise<void> {
  const fullOp: OfflineQueuedOp = {...op, status: op.status || 'pending', attempts: 0};
  const isCoalesceable = fullOp.action === 'set' || fullOp.action === 'update';
  const prevLs = readLsFallback();
  const supersededIds: string[] = [];
  const nextLs = prevLs.filter((item) => {
    if (item.id === fullOp.id) return false;
    if (
      isCoalesceable &&
      (item.action === 'set' || item.action === 'update') &&
      item.collectionName === fullOp.collectionName &&
      item.docId === fullOp.docId
    ) {
      // Keep 'set' action if an earlier 'set' is being patched by an 'update'
      if (item.action === 'set' && fullOp.action === 'update') {
        fullOp.action = 'set';
        fullOp.payload = {...(item.payload || {}), ...(fullOp.payload || {})};
      } else if (fullOp.action === 'update' && item.action === 'update') {
        fullOp.payload = {...(item.payload || {}), ...(fullOp.payload || {})};
      }
      if (item.createdAt && (!fullOp.createdAt || Date.parse(item.createdAt) < Date.parse(fullOp.createdAt))) {
        fullOp.createdAt = item.createdAt;
      }
      supersededIds.push(item.id);
      return false;
    }
    return true;
  });
  // Always mirror to localStorage so queued waiter orders/prints survive restricted mobile browsers
  writeLsFallback([...nextLs, fullOp]);

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const oldId of supersededIds) {
        store.delete(oldId);
      }
      store.put(fullOp);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage mirror already holds the queued operation safely
  }
}

export async function setOfflineOpStatus(
  id: string,
  status: 'pending' | 'syncing' | 'failed',
  lastError?: string,
): Promise<OfflineQueuedOp | null> {
  const all = await getOfflineOps();
  const existing = all.find((item) => item.id === id);
  if (!existing) return null;
  const updated: OfflineQueuedOp = {
    ...existing,
    status,
    ...(status === 'failed'
      ? {
          attempts: (existing.attempts || 0) + 1,
          lastError: (lastError || existing.lastError || 'Server rejected order').slice(0, 300),
          nextRetryAt: undefined,
        }
      : status === 'pending'
        ? {lastError: undefined, nextRetryAt: undefined}
        : {}),
  };
  writeLsFallback(readLsFallback().map((item) => (item.id === id ? updated : item)));
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage mirror updated
  }
  return updated;
}

export async function resetOfflineOpForRetry(docIdOrOpId: string): Promise<number> {
  const all = await getOfflineOps();
  const targets = all.filter((item) => item.id === docIdOrOpId || item.docId === docIdOrOpId);
  if (targets.length === 0) return 0;
  for (const t of targets) {
    await setOfflineOpStatus(t.id, 'pending');
  }
  return targets.length;
}

export async function updateOfflineOpRetry(
  id: string,
  errMsg: string,
  permanentFailure = false,
): Promise<void> {
  const all = await getOfflineOps();
  const existing = all.find((item) => item.id === id);
  if (!existing) return;
  const nextAttempts = (existing.attempts || 0) + 1;
  const backoffMs = Math.min(120_000, 3000 * Math.pow(2, Math.min(nextAttempts, 6)));
  const updated: OfflineQueuedOp = {
    ...existing,
    attempts: nextAttempts,
    status: permanentFailure ? 'failed' : existing.status === 'failed' ? 'failed' : 'pending',
    lastError: errMsg.slice(0, 300),
    nextRetryAt: permanentFailure ? undefined : new Date(Date.now() + backoffMs).toISOString(),
  };
  writeLsFallback(readLsFallback().map((item) => (item.id === id ? updated : item)));
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage mirror updated
  }
}

export async function getOfflineOps(): Promise<OfflineQueuedOp[]> {
  const merged = new Map<string, OfflineQueuedOp>();
  for (const item of readLsFallback()) {
    merged.set(item.id, item);
  }
  try {
    const db = await openDb();
    const idbOps = await new Promise<OfflineQueuedOp[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as OfflineQueuedOp[]) || []);
      req.onerror = () => reject(req.error);
    });
    for (const item of idbOps) {
      merged.set(item.id, item);
    }
  } catch {
    // rely on localStorage mirror
  }
  return Array.from(merged.values());
}

export async function removeOfflineOp(id: string): Promise<void> {
  writeLsFallback(readLsFallback().filter((item) => item.id !== id));
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore idb removal errors
  }
}
