import type {OfflineQueuedOp} from './offlineQueue';
import type {CachedAdminSession} from './localCache';
import {normalizeOrderDoc} from './orderNormalizer';
import type {AdminUser, DiningTable, OrderRecord, StaffRoleOption} from '../types';

const COUNTER_CAPABLE_ROLES = new Set<StaffRoleOption>([
  'manager',
  'cashier',
  'counter',
  'kitchen',
]);

/**
 * Resolves a safe offline-only Counter/Staff AdminUser profile from cached localStorage session.
 * Strict security invariants:
 * - Never grants Owner / Admin Portal access (owner role is strictly rejected here).
 * - Requires verified Firebase Auth UID matching the cached session UID.
 * - Requires cached session `active === true`.
 */
export function resolveOfflineStaffProfile(params: {
  uid?: string | null;
  emailVerified?: boolean;
  isOwner?: boolean;
  cachedSession: CachedAdminSession | null | undefined;
}): AdminUser | null {
  const {uid, emailVerified, isOwner, cachedSession} = params;
  if (!uid || !emailVerified || isOwner || !cachedSession) return null;
  if (cachedSession.uid !== uid || cachedSession.active !== true) return null;
  if (cachedSession.role === 'owner') return null;
  if (Array.isArray(cachedSession.roles) && cachedSession.roles.includes('owner')) return null;

  const safeRoles = Array.isArray(cachedSession.roles)
    ? cachedSession.roles.filter((r) => r !== 'owner')
    : undefined;

  return {
    uid: cachedSession.uid,
    email: cachedSession.email,
    name: cachedSession.name,
    role: cachedSession.role,
    roles: safeRoles && safeRoles.length > 0 ? safeRoles : [cachedSession.role],
    canManageOffers: Boolean(cachedSession.canManageOffers),
    canReleaseTables: Boolean(cachedSession.canReleaseTables),
    active: true,
  };
}

/**
 * Returns true if a cached/hydrated non-owner AdminUser profile holds any Counter POS role,
 * including multi-role staff (e.g. counter + waiter + rider).
 */
export function hasCachedCounterAccess(adminProfile: AdminUser | null | undefined): boolean {
  if (!adminProfile || adminProfile.active !== true) return false;
  if (COUNTER_CAPABLE_ROLES.has(adminProfile.role)) return true;
  if (Array.isArray(adminProfile.roles)) {
    return adminProfile.roles.some((r) => COUNTER_CAPABLE_ROLES.has(r));
  }
  return false;
}

function compareOpsAsc(a: OfflineQueuedOp, b: OfflineQueuedOp): number {
  const tA = Date.parse(a.createdAt || '') || 0;
  const tB = Date.parse(b.createdAt || '') || 0;
  if (tA !== tB) return tA - tB;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

/**
 * Replays pending IndexedDB offline order mutations into local state on cold start so
 * orders created offline remain visible immediately even if the browser closed before
 * the debounced workspace snapshot persisted.
 */
export function mergePendingOfflineOpsIntoOrders(
  currentOrders: OrderRecord[],
  ops: OfflineQueuedOp[],
): OrderRecord[] {
  const orderOps = ops
    .filter((op) => op.collectionName === 'orders' && Boolean(op.docId))
    .sort(compareOpsAsc);
  if (orderOps.length === 0) return currentOrders;

  const byId = new Map<string, OrderRecord>();
  for (const ord of currentOrders) {
    if (ord?.id) byId.set(ord.id, ord);
  }

  for (const op of orderOps) {
    if (op.action === 'delete') {
      byId.delete(op.docId);
      continue;
    }
    if (op.action === 'payment_collect' && op.payload) {
      const p = op.payload as {
        orderDocId?: string;
        completeOrderAfter?: boolean;
        discountPkr?: number;
        nowIso?: string;
      };
      const targetId = p.orderDocId || op.docId;
      const existing = byId.get(targetId);
      if (existing && p.completeOrderAfter) {
        byId.set(targetId, {
          ...existing,
          ...(typeof p.discountPkr === 'number' ? {discountPkr: p.discountPkr} : {}),
          status: 'completed',
          operationalState: 'COMPLETED',
          paymentStatus: 'paid',
          paymentState: 'PAID_COMPLETE',
          paymentStateNormalized: 'PAID',
          remainingBalancePkr: 0,
          completedAt: existing.completedAt || p.nowIso || existing.updatedAt,
          updatedAt: p.nowIso || existing.updatedAt,
          pendingSync: true,
        });
      }
      continue;
    }
    if (!op.payload || (op.action !== 'set' && op.action !== 'update')) continue;
    const existing = byId.get(op.docId);
    if (existing) {
      byId.set(op.docId, {
        ...existing,
        ...(op.payload as Partial<OrderRecord>),
        id: op.docId,
        firestoreDocId: op.docId,
        pendingSync: true,
      });
    } else if (op.action === 'set') {
      const normalized = normalizeOrderDoc(op.docId, op.payload);
      byId.set(op.docId, {
        ...normalized,
        id: op.docId,
        firestoreDocId: op.docId,
        pendingSync: true,
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.createdAt || '') || 0;
    const tB = Date.parse(b.createdAt || '') || 0;
    return tB - tA;
  });
}

/**
 * Replays pending IndexedDB offline table mutations into local state on cold start so
 * tables occupied or cleared offline stay accurate across reloads and snapshot refreshes.
 */
export function mergePendingOfflineOpsIntoTables(
  currentTables: DiningTable[],
  ops: OfflineQueuedOp[],
): DiningTable[] {
  const relevantOps = ops
    .filter(
      (op) =>
        (op.collectionName === 'tables' && Boolean(op.docId)) ||
        (op.collectionName === 'orders' &&
          op.action === 'payment_collect' &&
          Boolean((op.payload as {completeOrderAfter?: boolean; tableId?: string} | undefined)?.completeOrderAfter) &&
          Boolean((op.payload as {tableId?: string} | undefined)?.tableId)),
    )
    .sort(compareOpsAsc);
  if (relevantOps.length === 0) return currentTables;

  const byId = new Map<string, DiningTable>();
  for (const tbl of currentTables) {
    if (tbl?.id) byId.set(tbl.id, tbl);
  }

  for (const op of relevantOps) {
    if (op.collectionName === 'orders' && op.action === 'payment_collect' && op.payload) {
      const p = op.payload as {tableId?: string; nowIso?: string};
      const tId = String(p.tableId || '').trim();
      const existing = tId ? byId.get(tId) : undefined;
      if (existing) {
        byId.set(tId, {
          ...existing,
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedAt: p.nowIso || existing.updatedAt,
          pendingSync: true,
        } as DiningTable);
      }
      continue;
    }
    if (op.action === 'delete') {
      byId.delete(op.docId);
      continue;
    }
    if (!op.payload || (op.action !== 'set' && op.action !== 'update')) continue;
    const existing = byId.get(op.docId);
    if (existing) {
      byId.set(op.docId, {
        ...existing,
        ...(op.payload as Partial<DiningTable>),
        id: op.docId,
        pendingSync: true,
      } as DiningTable);
    } else if (op.action === 'set') {
      byId.set(op.docId, {
        ...(op.payload as unknown as DiningTable),
        id: op.docId,
        pendingSync: true,
      } as DiningTable);
    }
  }

  return Array.from(byId.values());
}
