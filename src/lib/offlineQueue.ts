/**
 * Offline POS queue — aik hi mazboot outbox (Zahid hukum, 27 Dec 2026).
 *
 * Qawaneen:
 * - IndexedDB asal store hai, localStorage sirf mirror/backup. App band ya
 *   phone restart ho to order cache se wapas aata hai, memory par bharosa nahi.
 * - Har op staff uid se bandhi hai. Shared phone par purane staff ki op naya
 *   staff automatic nahi bhej sakta.
 * - Khamoshi se delete bilkul nahi. Permission/not-found/invalid ya zyada try
 *   ke baad op dead-letter mein jati hai, staff ko saaf error, Admin ko alert.
 * - Duplicate nahi: stable idempotencyKey par dobara enqueue wahi op deta hai,
 *   sync par wahi key server ko jati hai.
 * - Save dono jagah fail ho to error phenka jata hai, jhooti tasalli nahi.
 */

export type OfflineOpAction =
  | 'set'
  | 'update'
  | 'delete'
  | 'payment_collect'
  | 'khata_tx'
  | 'table_add_items';

export type OfflineOpStatus = 'pending' | 'syncing' | 'failed' | 'dead_letter';

export interface OfflineQueuedOp {
  id: string;
  idempotencyKey: string;
  collectionName: string;
  docId: string;
  action: OfflineOpAction;
  payload?: Record<string, unknown>;
  /** Asal waqt jab offline kaam hua, sync waqt se alag mehfooz rehta hai. */
  createdAt: string;
  attempts: number;
  lastError?: string;
  nextRetryAt?: string;
  /** Queue kis staff ki hai. Bina uid wali purani op automatic sync nahi hogi. */
  ownerUid?: string;
  staffName?: string;
  status?: OfflineOpStatus;
  deadLetterAt?: string;
  deadLetterReason?: string;
  /** Mirror/IDB merge ke liye: zyada version jeet-ta hai, purana naya ko nahi harata. */
  version?: number;
  updatedAt?: string;
}

export const OFFLINE_QUEUE_MAX_ATTEMPTS = 10;

const DB_NAME = 'dera_shanwari_offline_db';
const STORE_NAME = 'sync_queue';
const LS_FALLBACK_KEY = 'dera_shanwari_offline_sync_queue_v2';
const LS_TOMBSTONE_KEY = 'dera_shanwari_offline_sync_tombstones_v1';
const MAX_TOMBSTONES = 500;

/* ---------------- Owner (staff uid) registration ---------------- */

let currentOwner: {uid: string; staffName?: string} | null = null;

/** Login staff register karo taake har nayi op usi uid se bandh jaye. */
export function setOfflineQueueOwner(uid: string | null | undefined, staffName?: string): void {
  currentOwner = uid ? {uid, staffName: staffName || undefined} : null;
}

export function getOfflineQueueOwner(): {uid: string; staffName?: string} | null {
  return currentOwner;
}

/**
 * Op sirf apne malik staff ke login par automatic sync hogi.
 * Bina uid wali purani op bhi automatic nahi jayegi, dead-letter ishara milega.
 */
export function isOpFlushableForUid(op: OfflineQueuedOp, uid: string | null | undefined): boolean {
  if (!uid) return false;
  if ((op.status || 'pending') === 'dead_letter') return false;
  return Boolean(op.ownerUid) && op.ownerUid === uid;
}

export function summarizeOfflineOps(
  ops: readonly OfflineQueuedOp[],
  uid?: string | null,
): {pending: number; deadLetter: number; otherOwner: number; total: number} {
  let pending = 0;
  let deadLetter = 0;
  let otherOwner = 0;
  for (const op of ops) {
    if ((op.status || 'pending') === 'dead_letter') deadLetter += 1;
    else if (uid && op.ownerUid && op.ownerUid !== uid) otherOwner += 1;
    else pending += 1;
  }
  return {pending, deadLetter, otherOwner, total: ops.length};
}

/** Backoff jitter ke saath, had 2 minute. */
export function computeQueueBackoffMs(attempts: number, rand = Math.random()): number {
  const safe = Math.max(1, Math.min(6, Math.floor(attempts) || 1));
  const base = Math.min(120_000, 3000 * Math.pow(2, safe - 1));
  const jitter = Math.round(base * 0.2 * Math.max(0, Math.min(1, rand)));
  return Math.min(120_000, base + jitter);
}

export function shouldDeadLetter(attempts: number): boolean {
  return attempts >= OFFLINE_QUEUE_MAX_ATTEMPTS;
}

/** Permission/not-found/invalid jaisi pakki nakami par dobara try faida nahi, dead-letter. */
export function isPermanentSyncError(code: string, message: string): boolean {
  const c = String(code || '').toLowerCase();
  const m = String(message || '').toLowerCase();
  return (
    c === 'permission-denied' ||
    c === 'invalid-argument' ||
    c === 'not-found' ||
    c === 'failed-precondition' ||
    m.includes('permission') ||
    m.includes('insufficient')
  );
}

/* ---------------- Storage: IndexedDB asal, localStorage mirror ---------------- */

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

function writeLsFallback(ops: OfflineQueuedOp[]): boolean {
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(ops));
    return true;
  } catch {
    return false;
  }
}

interface QueueTombstone {
  id: string;
  removedAtMs: number;
}

function readTombstones(): QueueTombstone[] {
  try {
    const raw = localStorage.getItem(LS_TOMBSTONE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueueTombstone[]) : [];
  } catch {
    return [];
  }
}

function writeTombstone(id: string): void {
  try {
    const next = readTombstones().filter((t) => t.id !== id);
    next.push({id, removedAtMs: Date.now()});
    localStorage.setItem(LS_TOMBSTONE_KEY, JSON.stringify(next.slice(-MAX_TOMBSTONES)));
  } catch {
    // Tombstone na likha jaye to IDB delete hi asal rok hai.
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

async function idbPutOps(ops: OfflineQueuedOp[], deleteIds: string[] = []): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of deleteIds) store.delete(id);
      for (const op of ops) store.put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

async function idbGetAllOps(): Promise<OfflineQueuedOp[] | null> {
  try {
    const db = await openDb();
    return await new Promise<OfflineQueuedOp[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as OfflineQueuedOp[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/**
 * Mirror aur IDB ka merge version/updatedAt se hota hai, andha overwrite nahi.
 * Tombstone wali (sync ho chuki) op purani copy se zinda nahi hoti.
 */
export function mergeOfflineOpLists(
  a: readonly OfflineQueuedOp[],
  b: readonly OfflineQueuedOp[],
  tombstones: readonly QueueTombstone[] = [],
): OfflineQueuedOp[] {
  const tomb = new Map(tombstones.map((t) => [t.id, t.removedAtMs]));
  const byId = new Map<string, OfflineQueuedOp>();
  for (const op of [...a, ...b]) {
    if (!op?.id) continue;
    const prev = byId.get(op.id);
    if (!prev) {
      byId.set(op.id, op);
      continue;
    }
    const prevVer = prev.version || 0;
    const opVer = op.version || 0;
    if (opVer > prevVer) byId.set(op.id, op);
    else if (opVer === prevVer) {
      const prevTs = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
      const opTs = Date.parse(op.updatedAt || op.createdAt || '') || 0;
      if (opTs >= prevTs) byId.set(op.id, op);
    }
  }
  return Array.from(byId.values())
    .filter((op) => {
      const removedAtMs = tomb.get(op.id);
      if (!removedAtMs) return true;
      const opTs = Date.parse(op.updatedAt || op.createdAt || '') || 0;
      return opTs > removedAtMs;
    })
    .sort((x, y) => {
      const diff = (Date.parse(x.createdAt || '') || 0) - (Date.parse(y.createdAt || '') || 0);
      return diff !== 0 ? diff : String(x.id).localeCompare(String(y.id));
    });
}

async function persistOps(ops: OfflineQueuedOp[], deleteIds: string[] = []): Promise<void> {
  const lsOk = writeLsFallback(ops);
  const idbOk = await idbPutOps(ops, deleteIds);
  if (!lsOk && !idbOk) {
    const err = new Error(
      'Offline order phone mein save nahi ho saka. Jagah khali karke dobara try karo, order abhi sync nahi hua.',
    );
    try {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dera:offline-save-failed', {detail: {message: err.message}}));
      }
    } catch {
      // ignore
    }
    throw err;
  }
}

function stampOp(op: OfflineQueuedOp): OfflineQueuedOp {
  const nowIso = new Date().toISOString();
  return {
    ...op,
    ownerUid: op.ownerUid || currentOwner?.uid,
    staffName: op.staffName || currentOwner?.staffName,
    status: op.status || 'pending',
    version: (op.version || 0) + 1,
    updatedAt: nowIso,
  };
}

/* ---------------- Queue operations ---------------- */

export async function getOfflineOps(): Promise<OfflineQueuedOp[]> {
  const mirror = readLsFallback();
  const idbOps = await idbGetAllOps();
  return mergeOfflineOpLists(mirror, idbOps || [], readTombstones());
}

/**
 * Doc wali set/update/delete op ki key se waqt wala hissa hata kar stable karo,
 * taake retry par wahi key jaye aur duplicate na bane. Payment/khata jaisi
 * har dafa nayi honay wali op ki key ko haath nahi lagta.
 */
export function normalizeStableIdempotencyKey(op: {
  action: OfflineOpAction;
  collectionName: string;
  docId: string;
  idempotencyKey: string;
}): string {
  if (op.action !== 'set' && op.action !== 'update' && op.action !== 'delete') {
    return op.idempotencyKey;
  }
  const prefix = `${op.collectionName}:${op.docId}:`;
  if (!op.idempotencyKey.startsWith(prefix)) return op.idempotencyKey;
  const rest = op.idempotencyKey.slice(prefix.length);
  if (/^\d+$/.test(rest)) return `${prefix}${op.action}`;
  if (/^del:\d+$/.test(rest)) return `${prefix}delete`;
  return op.idempotencyKey;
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


export async function enqueueOfflineOp(
  opInput: Omit<OfflineQueuedOp, 'attempts'> & {attempts?: number},
): Promise<OfflineQueuedOp> {
  const op = {...opInput, idempotencyKey: normalizeStableIdempotencyKey(opInput)};
  const existing = await getOfflineOps();

  // Duplicate rok: wahi idempotencyKey pehle se pending hai to wahi op wapas,
  // doosri copy nahi banti. Dead-letter wali key dobara aaye to bhi wahi milegi
  // taake staff retry se hi aage barhe, chhupa duplicate na bane.
  if (op.idempotencyKey && op.action !== 'set' && op.action !== 'update') {
    const dup = existing.find((item) => item.idempotencyKey === op.idempotencyKey);
    if (dup) return dup;
  }
  if (op.idempotencyKey && (op.action === 'set' || op.action === 'update')) {
    // Bilkul wahi payload dobara aaye to duplicate nahi, lekin badli hui
    // payload coalesce hokar aage jayegi, gum nahi hogi.
    const dup = existing.find(
      (item) =>
        item.idempotencyKey === op.idempotencyKey &&
        JSON.stringify(item.payload || {}) === JSON.stringify(op.payload || {}),
    );
    if (dup) return dup;
  }

  const fullOp: OfflineQueuedOp = stampOp({...op, attempts: op.attempts || 0});
  const isCoalesceable = fullOp.action === 'set' || fullOp.action === 'update';
  const supersededIds: string[] = [];
  const kept = existing.filter((item) => {
    if (item.id === fullOp.id) {
      supersededIds.push(item.id);
      return false;
    }
    if (
      isCoalesceable &&
      (item.action === 'set' || item.action === 'update') &&
      (item.status || 'pending') === 'pending' &&
      item.collectionName === fullOp.collectionName &&
      item.docId === fullOp.docId &&
      // Doosre staff ki op mein apna data mila kar us ke naam se nahi bhejna.
      (item.ownerUid || '') === (fullOp.ownerUid || '')
    ) {
      if (item.action === 'set' && fullOp.action === 'update') {
        fullOp.action = 'set';
        fullOp.payload = {...(item.payload || {}), ...(fullOp.payload || {})};
      } else if (fullOp.action === 'update' && item.action === 'update') {
        fullOp.payload = {...(item.payload || {}), ...(fullOp.payload || {})};
      }
      // Asal pehla waqt aur pehli idempotencyKey mehfooz, taake Admin record
      // asal date/time dikhaye aur retry duplicate na banaye.
      fullOp.createdAt = item.createdAt || fullOp.createdAt;
      fullOp.idempotencyKey = item.idempotencyKey || fullOp.idempotencyKey;
      fullOp.attempts = item.attempts || 0;
      supersededIds.push(item.id);
      return false;
    }
    return true;
  });

  const next = mergeOfflineOpLists(kept, [fullOp]);
  await persistOps(next, supersededIds.filter((id) => id !== fullOp.id));
  return fullOp;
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

async function patchOp(id: string, patch: Partial<OfflineQueuedOp>): Promise<OfflineQueuedOp | null> {
  const all = await getOfflineOps();
  const existing = all.find((item) => item.id === id);
  if (!existing) return null;
  const updated = stampOp({...existing, ...patch});
  // stampOp owner nahi badalta jab pehle se ho; patch mein ownerUid aaye to wahi lage.
  if (patch.ownerUid) updated.ownerUid = patch.ownerUid;
  if (patch.staffName) updated.staffName = patch.staffName;
  await persistOps(all.map((item) => (item.id === id ? updated : item)));
  return updated;
}

export async function updateOfflineOpRetry(id: string, errMsg: string, permanentFailure = false): Promise<OfflineQueuedOp | null> {
  const all = await getOfflineOps();
  const existing = all.find((item) => item.id === id);
  if (!existing) return null;
  const nextAttempts = (existing.attempts || 0) + 1;
  if (permanentFailure) {
    return patchOp(id, {
      status: 'failed',
      attempts: nextAttempts,
      lastError: errMsg.slice(0, 300),
      nextRetryAt: undefined,
    });
  }
  if (shouldDeadLetter(nextAttempts)) {
    return markOfflineOpDeadLetter(
      id,
      `Network par ${nextAttempts} dafa try ke baad bhi sync nahi hua: ${errMsg.slice(0, 160)}`,
      nextAttempts,
    );
  }
  return patchOp(id, {
    attempts: nextAttempts,
    lastError: errMsg.slice(0, 240),
    nextRetryAt: new Date(Date.now() + computeQueueBackoffMs(nextAttempts)).toISOString(),
  });
}

/** Op delete nahi hoti, dead-letter mein rukti hai. Admin alert aur staff error lazmi. */
export async function markOfflineOpDeadLetter(
  id: string,
  reason: string,
  attempts?: number,
): Promise<OfflineQueuedOp | null> {
  return patchOp(id, {
    status: 'dead_letter',
    deadLetterAt: new Date().toISOString(),
    deadLetterReason: reason.slice(0, 300),
    lastError: reason.slice(0, 240),
    nextRetryAt: undefined,
    ...(typeof attempts === 'number' ? {attempts} : {}),
  });
}

export async function listDeadLetterOps(): Promise<OfflineQueuedOp[]> {
  const all = await getOfflineOps();
  return all.filter((op) => (op.status || 'pending') === 'dead_letter');
}

/**
 * Staff haath se retry dabaye tab dead-letter dobara pending hoti hai aur
 * maujooda staff uid se bandh jati hai. Automatic kabhi nahi.
 */
export async function requeueDeadLetterOps(
  uid: string,
  staffName?: string,
): Promise<number> {
  const all = await getOfflineOps();
  let count = 0;
  const next = all.map((op) => {
    if ((op.status || 'pending') !== 'dead_letter') return op;
    count += 1;
    return stampOp({
      ...op,
      status: 'pending' as const,
      attempts: 0,
      lastError: undefined,
      nextRetryAt: undefined,
      deadLetterAt: undefined,
      deadLetterReason: undefined,
      ownerUid: uid,
      staffName: staffName || op.staffName,
    });
  });
  if (count > 0) await persistOps(next);
  return count;
}

/** Sirf pakki sync ke baad bulaya jaye. Tombstone purani copy ko zinda nahi honay deta. */
export async function removeOfflineOp(id: string): Promise<void> {
  writeTombstone(id);
  const remaining = (await getOfflineOps()).filter((item) => item.id !== id);
  const lsOk = writeLsFallback(remaining);
  const idbOk = await idbPutOps([], [id]);
  if (!lsOk && !idbOk) {
    // Tombstone likha ja chuka hai, op dobara nazar nahi aayegi. Phir bhi
    // khamoshi nahi, caller ko pata chale.
    throw new Error('Sync shuda offline record saaf nahi ho saka, Admin ko batao.');
  }
}
