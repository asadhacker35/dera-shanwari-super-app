const DELETED_ORDER_TOMBSTONES_KEY = 'dera_deleted_order_tombstones_v1';
const MAX_TOMBSTONES = 500;
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const UNIQUE_ORDER_NUMBER_PATTERN = /^DS-[A-Z0-9]{2,}-[A-Z0-9]{2,}$/i;

export interface OrderIdentityLike {
  id?: string | null;
  firestoreDocId?: string | null;
  supabaseId?: string | null;
  orderNumber?: string | null;
  deletedAt?: string | null;
}

type TombstoneMap = Record<string, string>;

let memoryTombstones: TombstoneMap | null = null;

function canUseStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

function pruneTombstones(raw: TombstoneMap, nowMs = Date.now()): TombstoneMap {
  const entries = Object.entries(raw)
    .filter(([key, ts]) => {
      if (!key || !key.trim()) return false;
      const ms = Date.parse(ts);
      if (!Number.isFinite(ms)) return true;
      return nowMs - ms <= TOMBSTONE_TTL_MS;
    })
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, MAX_TOMBSTONES);

  const next: TombstoneMap = {};
  for (const [k, v] of entries) {
    next[k] = v;
  }
  return next;
}

function readTombstoneMap(): TombstoneMap {
  if (memoryTombstones) return memoryTombstones;
  const loaded: TombstoneMap = {};
  if (canUseStorage()) {
    try {
      const raw = localStorage.getItem(DELETED_ORDER_TOMBSTONES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof k === 'string' && typeof v === 'string' && k.trim()) {
              loaded[k.trim()] = v;
            }
          }
        }
      }
    } catch {
      // Ignore corrupt storage entries
    }
  }
  memoryTombstones = pruneTombstones(loaded);
  return memoryTombstones;
}

function writeTombstoneMap(map: TombstoneMap): void {
  const pruned = pruneTombstones(map);
  memoryTombstones = pruned;
  if (canUseStorage()) {
    try {
      localStorage.setItem(DELETED_ORDER_TOMBSTONES_KEY, JSON.stringify(pruned));
    } catch {
      // Ignore quota errors
    }
  }
}

export function normalizeOrderTombstoneKey(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed;
}

export function extractUniqueOrderNumber(raw?: string | null): string {
  const cleaned = String(raw || '').trim().replace(/^#/, '');
  if (UNIQUE_ORDER_NUMBER_PATTERN.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return '';
}

export function extractOrderIdentityKeys(order: OrderIdentityLike): string[] {
  const keys = new Set<string>();
  const push = (val?: string | null) => {
    const k = normalizeOrderTombstoneKey(val);
    if (k) keys.add(k);
  };
  push(order.id);
  push(order.firestoreDocId);
  push(order.supabaseId);
  const uniqueNum = extractUniqueOrderNumber(order.orderNumber);
  if (uniqueNum) keys.add(`num:${uniqueNum}`);
  return Array.from(keys);
}

/**
 * Extracts a unique order identifier (e.g. DS-3201-89F) from an audit log summary string.
 */
export function extractDeletedKeysFromAuditLog(log: {
  entityId?: string | null;
  summary?: string | null;
}): string[] {
  const keys = new Set<string>();
  const eid = normalizeOrderTombstoneKey(log.entityId);
  if (eid) keys.add(eid);
  const summary = String(log.summary || '');
  const match = summary.match(/#?(DS-[A-Z0-9]{2,}-[A-Z0-9]{2,})/i);
  if (match?.[1]) {
    keys.add(`num:${match[1].toUpperCase()}`);
  }
  return Array.from(keys);
}

export function recordDeletedOrderTombstones(
  keys: readonly (string | null | undefined)[],
  deletedAtIso = new Date().toISOString(),
): Set<string> {
  const map = {...readTombstoneMap()};
  let changed = false;
  for (const raw of keys) {
    const trimmed = normalizeOrderTombstoneKey(raw);
    if (!trimmed) continue;
    const key = trimmed.startsWith('num:') ? `num:${trimmed.slice(4).toUpperCase()}` : trimmed;
    if (!map[key]) {
      changed = true;
    }
    map[key] = deletedAtIso;
    const uniqueNum = extractUniqueOrderNumber(trimmed);
    if (uniqueNum) {
      const numKey = `num:${uniqueNum}`;
      if (!map[numKey]) changed = true;
      map[numKey] = deletedAtIso;
    }
  }
  if (changed) {
    writeTombstoneMap(map);
  }
  return new Set(Object.keys(readTombstoneMap()));
}

export function getDeletedOrderTombstoneIds(): Set<string> {
  return new Set(Object.keys(readTombstoneMap()));
}

export function isOrderTombstoned(
  order: OrderIdentityLike | null | undefined,
  tombstones?: ReadonlySet<string>,
): boolean {
  if (!order) return false;
  if (order.deletedAt) return true;
  const set = tombstones ?? getDeletedOrderTombstoneIds();
  if (set.size === 0) return false;
  for (const key of extractOrderIdentityKeys(order)) {
    if (set.has(key)) return true;
  }
  return false;
}

export function filterOutTombstonedOrders<T extends OrderIdentityLike>(
  orders: readonly T[],
  tombstones?: ReadonlySet<string>,
): T[] {
  const set = tombstones ?? getDeletedOrderTombstoneIds();
  if (set.size === 0) {
    return orders.filter((o) => !o?.deletedAt);
  }
  return orders.filter((o) => !isOrderTombstoned(o, set));
}

export function resetDeletedOrderTombstonesForTest(): void {
  memoryTombstones = {};
  if (canUseStorage()) {
    try {
      localStorage.removeItem(DELETED_ORDER_TOMBSTONES_KEY);
    } catch {
      // ignore
    }
  }
}
