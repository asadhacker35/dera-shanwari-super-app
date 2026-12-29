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

export interface OfflineTableAddItemLine {
  itemId: string;
  variantId?: string;
  variantLabel?: string;
  quantity: number;
  /** Menu snapshot sirf Counter dikhawa aur Admin record ke liye hai.
   *  Sync par server catalog se asal price dobara lagegi. */
  name: string;
  unitPricePkr: number;
}

export interface OfflineTableAddItemsPayload {
  orderId: string;
  tableId: string;
  tableLabel?: string;
  items: OfflineTableAddItemLine[];
  staffName?: string;
  createdAt: string;
}

/**
 * Offline ADD ITEM ki queue op. Unique ID aur idempotencyKey aik hi hai,
 * retry par wahi key server ko jayegi taake item do dafa na lage.
 */
export function createTableAddItemsOp(params: {
  orderId: string;
  tableId: string;
  tableLabel?: string;
  items: OfflineTableAddItemLine[];
  idempotencyKey: string;
  ownerUid?: string;
  staffName?: string;
  createdAt?: string;
}): Omit<OfflineQueuedOp, 'attempts'> {
  const createdAt = params.createdAt || new Date().toISOString();
  return {
    id: `table_add_items_${params.idempotencyKey}`,
    idempotencyKey: params.idempotencyKey,
    collectionName: 'orders',
    docId: params.orderId,
    action: 'table_add_items',
    payload: {
      orderId: params.orderId,
      tableId: params.tableId,
      tableLabel: params.tableLabel,
      items: params.items,
      staffName: params.staffName,
      createdAt,
    } as unknown as Record<string, unknown>,
    createdAt,
    ownerUid: params.ownerUid,
    staffName: params.staffName,
    status: 'pending',
  };
}

function orderRevisionOf(rec: {orderRevision?: unknown; revision?: unknown} | undefined): number {
  const rev = Number(rec?.orderRevision ?? rec?.revision ?? 0);
  return Number.isFinite(rev) ? rev : 0;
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
    if (op.action === 'table_add_items' && op.payload) {
      const p = op.payload as unknown as OfflineTableAddItemsPayload;
      const existing = byId.get(op.docId);
      if (existing && Array.isArray(p.items)) {
        const batchId = op.idempotencyKey;
        const alreadyApplied = (existing.items || []).some((line) => line.batchId === batchId);
        if (!alreadyApplied) {
          const addedLines = p.items.map((line, idx) => ({
            lineId: `${batchId}_${idx}`,
            itemId: line.itemId,
            name: line.variantLabel ? `${line.name} (${line.variantLabel})` : line.name,
            unitPricePkr: Math.max(0, Math.round(line.unitPricePkr || 0)),
            quantity: Math.max(1, Math.floor(line.quantity || 1)),
            lineTotalPkr:
              Math.max(0, Math.round(line.unitPricePkr || 0)) *
              Math.max(1, Math.floor(line.quantity || 1)),
            addedAt: p.createdAt || op.createdAt,
            source: 'counter_app' as const,
            batchId,
          }));
          const addedTotal = addedLines.reduce((sum, line) => sum + line.lineTotalPkr, 0);
          byId.set(op.docId, {
            ...existing,
            items: [...(existing.items || []), ...addedLines],
            subtotalPkr: (existing.subtotalPkr || 0) + addedTotal,
            totalPkr: (existing.totalPkr || 0) + addedTotal,
            remainingBalancePkr: (existing.remainingBalancePkr || 0) + addedTotal,
            orderRevision: orderRevisionOf(existing) + 1,
            updatedAt: p.createdAt || op.createdAt,
            pendingSync: true,
          });
        } else {
          byId.set(op.docId, {...existing, pendingSync: true});
        }
      }
      continue;
    }
    if (!op.payload || (op.action !== 'set' && op.action !== 'update')) continue;
    const existing = byId.get(op.docId);
    if (existing) {
      // Purana offline payload nayi haalat ko nahi harayega: revision peeche
      // ho, ya revision barabar aur waqt peeche ho, to local nayi haalat rahegi.
      const payloadRec = op.payload as Partial<OrderRecord>;
      const existingRev = orderRevisionOf(existing);
      const payloadRev = orderRevisionOf(payloadRec);
      const existingTs = Date.parse(existing.updatedAt || '') || 0;
      const payloadTs = Date.parse(String(payloadRec.updatedAt || op.createdAt || '')) || 0;
      if (payloadRev < existingRev || (payloadRev === existingRev && payloadTs < existingTs)) {
        byId.set(op.docId, {...existing, pendingSync: true});
        continue;
      }
      byId.set(op.docId, {
        ...existing,
        ...payloadRec,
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
      const payloadRec = op.payload as Partial<DiningTable>;
      const existingTs = Date.parse(existing.updatedAt || '') || 0;
      const payloadTs = Date.parse(String(payloadRec.updatedAt || op.createdAt || '')) || 0;
      if (payloadTs < existingTs) {
        byId.set(op.docId, {...existing, pendingSync: true} as DiningTable);
        continue;
      }
      byId.set(op.docId, {
        ...existing,
        ...payloadRec,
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
