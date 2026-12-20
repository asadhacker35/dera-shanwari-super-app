import {getSupabaseBrowserClient} from './supabaseClient';

export type OfflineOperationType = 'create_order' | 'transition_order' | 'record_payment';

export interface SupabaseOfflineOperation {
  id: string; // UUID generated offline
  idempotencyKey: string; // deterministic duplicate guard
  deviceId: string;
  appRole: 'counter' | 'waiter' | 'rider' | 'admin';
  operationType: OfflineOperationType;
  entityType: 'orders' | 'payments';
  entityExternalId?: string;
  expectedRevision?: number;
  payload: Record<string, unknown>;
  status: 'pending' | 'syncing' | 'synced' | 'conflict' | 'failed';
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt: string;
}

const DB_NAME = 'dera_shanwari_supabase_offline_v1';
const STORE_NAME = 'offline_operations';
const LS_FALLBACK_KEY = 'dera_shanwari_supabase_offline_queue_v1';

/**
 * Exponential backoff delay with cap at 60 seconds.
 */
export function computeRetryBackoffMs(attempts: number): number {
  const exp = Math.min(6, Math.max(0, attempts));
  return Math.min(60_000, 1500 * Math.pow(2, exp));
}

export function generateOfflineUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC4122 v4 fallback for older browsers/tests
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Sorts operations by safe causal priority:
 * 1. create_order (must exist before transitions/payments)
 * 2. transition_order
 * 3. record_payment
 * Tie-breaker: createdAt ascending.
 */
export function sortOfflineOperationsByPriority(
  ops: SupabaseOfflineOperation[],
): SupabaseOfflineOperation[] {
  const rank: Record<OfflineOperationType, number> = {
    create_order: 1,
    transition_order: 2,
    record_payment: 3,
  };
  return [...ops].sort((a, b) => {
    const rDiff = (rank[a.operationType] || 9) - (rank[b.operationType] || 9);
    if (rDiff !== 0) return rDiff;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, {keyPath: 'id'});
          store.createIndex('idempotencyKey', 'idempotencyKey', {unique: true});
          store.createIndex('status', 'status', {unique: false});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalFallback(): SupabaseOfflineOperation[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalFallback(ops: SupabaseOfflineOperation[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(ops));
  } catch {
    // ignore storage quota errors
  }
}

export async function listSupabaseOfflineQueue(): Promise<SupabaseOfflineOperation[]> {
  const db = await openOfflineDb();
  if (!db) return sortOfflineOperationsByPriority(readLocalFallback());

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as SupabaseOfflineOperation[]) : [];
        resolve(sortOfflineOperationsByPriority(items));
      };
      req.onerror = () => resolve(sortOfflineOperationsByPriority(readLocalFallback()));
    } catch {
      resolve(sortOfflineOperationsByPriority(readLocalFallback()));
    }
  });
}

export async function enqueueSupabaseOfflineOperation(
  input: Omit<SupabaseOfflineOperation, 'id' | 'status' | 'attempts' | 'nextRetryAt' | 'createdAt'> & {
    id?: string;
  },
): Promise<SupabaseOfflineOperation> {
  const existing = await listSupabaseOfflineQueue();
  const duplicate = existing.find((op) => op.idempotencyKey === input.idempotencyKey);
  if (duplicate) return duplicate;

  const op: SupabaseOfflineOperation = {
    ...input,
    id: input.id || generateOfflineUuid(),
    status: 'pending',
    attempts: 0,
    nextRetryAt: 0,
    createdAt: new Date().toISOString(),
  };

  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(op);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  writeLocalFallback([...existing, op]);
  return op;
}

async function persistQueueState(ops: SupabaseOfflineOperation[]): Promise<void> {
  writeLocalFallback(ops);
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const op of ops) store.put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface OfflineFlushSummary {
  attempted: number;
  synced: number;
  duplicatesSkipped: number;
  conflicts: number;
  failed: number;
  remaining: number;
}

/**
 * Automatically flushes queued IndexedDB operations to Supabase via rpc_sync_offline_batch.
 * Never requires a manual "Sync" button — triggered on network reconnect & background timer.
 */
export async function flushSupabaseOfflineQueue(
  deviceId: string,
  appRole: 'counter' | 'waiter' | 'rider' | 'admin',
): Promise<OfflineFlushSummary> {
  const allOps = await listSupabaseOfflineQueue();
  const now = Date.now();
  const dueOps = sortOfflineOperationsByPriority(
    allOps.filter(
      (op) => (op.status === 'pending' || op.status === 'failed') && op.nextRetryAt <= now,
    ),
  );

  if (dueOps.length === 0) {
    return {
      attempted: 0,
      synced: 0,
      duplicatesSkipped: 0,
      conflicts: allOps.filter((o) => o.status === 'conflict').length,
      failed: 0,
      remaining: allOps.filter((o) => o.status === 'pending' || o.status === 'failed').length,
    };
  }

  const supabase = getSupabaseBrowserClient();
  if (!supabase || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return {
      attempted: 0,
      synced: 0,
      duplicatesSkipped: 0,
      conflicts: 0,
      failed: 0,
      remaining: dueOps.length,
    };
  }

  const rpcOps = dueOps.map((op) => ({
    idempotency_key: op.idempotencyKey,
    operation_type: op.operationType,
    entity_type: op.entityType,
    entity_external_id: op.entityExternalId || null,
    expected_revision: op.expectedRevision ?? null,
    payload: op.payload,
  }));

  const {data, error} = await supabase.rpc('rpc_sync_offline_batch', {
    p_device_id: deviceId,
    p_app_role: appRole,
    p_operations: rpcOps,
  });

  if (error) {
    // Network / transient error — apply exponential backoff without dropping records
    const updated = allOps.map((op) => {
      if (!dueOps.some((d) => d.id === op.id)) return op;
      const attempts = op.attempts + 1;
      return {
        ...op,
        status: 'failed' as const,
        attempts,
        nextRetryAt: now + computeRetryBackoffMs(attempts),
        lastError: error.message,
      };
    });
    await persistQueueState(updated);
    return {
      attempted: dueOps.length,
      synced: 0,
      duplicatesSkipped: 0,
      conflicts: 0,
      failed: dueOps.length,
      remaining: dueOps.length,
    };
  }

  const results = Array.isArray((data as {results?: unknown[]})?.results)
    ? ((data as {results: Array<{idempotency_key: string; status: string; error?: string}>}).results)
    : [];
  const resultMap = new Map(results.map((r) => [r.idempotency_key, r]));

  let synced = 0;
  let duplicatesSkipped = 0;
  let conflicts = 0;
  let failed = 0;

  const remainingOps: SupabaseOfflineOperation[] = [];
  for (const op of allOps) {
    const res = resultMap.get(op.idempotencyKey);
    if (!res) {
      remainingOps.push(op);
      continue;
    }
    if (res.status === 'applied') {
      synced += 1;
      // Completed — remove from active queue
    } else if (res.status === 'duplicate_skipped') {
      duplicatesSkipped += 1;
      // Already applied earlier — remove safely
    } else if (res.status === 'conflict') {
      conflicts += 1;
      remainingOps.push({
        ...op,
        status: 'conflict',
        lastError: 'Server has a newer revision for this order.',
      });
    } else {
      failed += 1;
      const attempts = op.attempts + 1;
      remainingOps.push({
        ...op,
        status: 'failed',
        attempts,
        nextRetryAt: now + computeRetryBackoffMs(attempts),
        lastError: res.error || 'Sync failed',
      });
    }
  }

  await persistQueueState(remainingOps);
  return {
    attempted: dueOps.length,
    synced,
    duplicatesSkipped,
    conflicts,
    failed,
    remaining: remainingOps.filter((o) => o.status === 'pending' || o.status === 'failed').length,
  };
}

/**
 * Starts automatic background sync for Counter & Waiter portals:
 * - Immediately flushes whenever browser fires `online`
 * - Flushes when tab regains visibility
 * - Flushes periodically every 15 seconds while online
 */
export function startAutomaticOfflineSync(
  deviceId: string,
  appRole: 'counter' | 'waiter' | 'rider' | 'admin',
  onSynced?: (summary: OfflineFlushSummary) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  let stopped = false;
  let inFlight = false;

  const triggerFlush = async () => {
    if (stopped || inFlight || navigator.onLine === false) return;
    inFlight = true;
    try {
      const summary = await flushSupabaseOfflineQueue(deviceId, appRole);
      if (summary.attempted > 0) {
        onSynced?.(summary);
      }
    } finally {
      inFlight = false;
    }
  };

  const handleOnline = () => {
    void triggerFlush();
  };
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void triggerFlush();
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);
  const timer = window.setInterval(() => {
    void triggerFlush();
  }, 15_000);

  // Trigger an initial background check shortly after boot
  const bootTimer = window.setTimeout(() => {
    void triggerFlush();
  }, 2000);

  return () => {
    stopped = true;
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.clearInterval(timer);
    window.clearTimeout(bootTimer);
  };
}
