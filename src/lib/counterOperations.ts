import type {DiningTable, IncompleteReason, OrderRecord} from '../types';
import {getKarachiDateKey} from './format';
import {resolveOperationalMode} from './onlineAutomation';

export const RAWBT_WIFI_WS_URL = 'ws://localhost:40213/';

export interface BumpQuickReasonPreset {
  id: string;
  label: string;
  reason: IncompleteReason;
  note: string;
}

export const BUMP_QUICK_REASONS: readonly BumpQuickReasonPreset[] = [
  {
    id: 'customer_left',
    label: 'Customer left',
    reason: 'customer_walked_out',
    note: 'Customer left before order completion.',
  },
  {
    id: 'cancelled_by_guest',
    label: 'Cancelled by guest',
    reason: 'customer_cancelled',
    note: 'Cancelled by guest at counter/table.',
  },
  {
    id: 'item_out_of_stock',
    label: 'Item out of stock',
    reason: 'kitchen_unable_to_prepare',
    note: 'Requested item is out of stock.',
  },
  {
    id: 'wrong_duplicate',
    label: 'Wrong / duplicate entry',
    reason: 'duplicate_order',
    note: 'Wrong or duplicate order entry.',
  },
] as const;

export interface BumpStripTableEntry {
  tableId: string;
  tableNumber: string;
  tableLabel: string;
  orderId: string;
  orderNumber: string;
  totalPkr: number;
  guestCount: number;
  order: OrderRecord;
}

/**
 * Returns occupied dining tables paired with their active non-terminal order
 * for the horizontal per-table BUMP strip in Counter POS.
 * Never includes a "Bump All" entry — each table must be bumped individually.
 */
export function getOccupiedTablesForBumpStrip(
  tables: readonly DiningTable[],
  orders: readonly OrderRecord[],
): BumpStripTableEntry[] {
  const entries: BumpStripTableEntry[] = [];
  for (const tbl of tables) {
    const match = getTableActiveOrder(tbl, orders);
    if (!match) continue;
    entries.push({
      tableId: tbl.id,
      tableNumber: String(tbl.number),
      tableLabel: tbl.label || `T${tbl.number}`,
      orderId: match.id,
      orderNumber: match.orderNumber,
      totalPkr: Number(match.totalPkr || 0),
      guestCount: Number(tbl.guestCount || match.guestCount || 0),
      order: match,
    });
  }

  return entries.sort((a, b) => {
    const na = Number.parseInt(a.tableNumber, 10);
    const nb = Number.parseInt(b.tableNumber, 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.tableNumber.localeCompare(b.tableNumber);
  });
}

export interface DailyItemCountRow {
  key: string;
  name: string;
  variantLabel?: string;
  qty: number;
  revenuePkr: number;
}

/**
 * Aggregates today's sold dish quantities (excluding cancelled & abandoned orders)
 * for Counter POS "Item Counts" summary.
 */
export function computeDailyItemCounts(
  orders: readonly OrderRecord[],
  dateKey: string = getKarachiDateKey(),
): DailyItemCountRow[] {
  const map = new Map<string, DailyItemCountRow>();

  for (const ord of orders) {
    if (
      ord.status === 'cancelled' ||
      ord.operationalState === 'CANCELLED' ||
      ord.operationalState === 'ABANDONED'
    ) {
      continue;
    }
    if (getKarachiDateKey(ord.createdAt) !== dateKey) continue;

    for (const item of ord.items || []) {
      const cleanName = String(item.name || '').trim();
      if (!cleanName) continue;
      const modSummary = Array.isArray(item.modifiers) && item.modifiers.length > 0
        ? item.modifiers.map((m) => String(m.name || '').trim()).filter(Boolean).join(', ')
        : '';
      const key = modSummary
        ? `${cleanName.toLowerCase()}::${modSummary.toLowerCase()}`
        : cleanName.toLowerCase();
      const qty = Math.max(0, Number(item.quantity || 0));
      if (qty <= 0) continue;
      const lineTotal =
        typeof item.lineTotalPkr === 'number' && Number.isFinite(item.lineTotalPkr)
          ? Math.max(0, item.lineTotalPkr)
          : Math.max(0, Number(item.unitPricePkr || 0) * qty);

      const existing = map.get(key);
      if (existing) {
        existing.qty += qty;
        existing.revenuePkr += lineTotal;
      } else {
        map.set(key, {
          key,
          name: cleanName,
          ...(modSummary ? {variantLabel: modSummary} : {}),
          qty,
          revenuePkr: lineTotal,
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.qty !== a.qty) return b.qty - a.qty;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Strictly enforces Waiter table-release policy:
 * Standard waiters must NEVER release/free occupied tables unless they are the
 * authorized Super Admin or explicitly granted canReleaseTables === true in Firestore.
 */
export function canWaiterReleaseTable(params: {
  isAuthorizedAdmin: boolean;
  canReleaseTablesFlag?: boolean | null;
}): boolean {
  return Boolean(params.isAuthorizedAdmin || params.canReleaseTablesFlag === true);
}

export type CounterPipelineStage = 'new' | 'preparing' | 'ready' | 'on_way' | 'cod_unpaid';

/**
 * Returns true if the order belongs to a dining table (dine_in or has a tableId).
 * Table orders stay strictly in the Tables section and are excluded from the Orders pipeline.
 */
export function isTableOrderForCounter(
  order: Pick<OrderRecord, 'orderType' | 'tableId'>,
): boolean {
  if (order.orderType === 'dine_in') return true;
  return Boolean(order.tableId && String(order.tableId).trim().length > 0);
}

/**
 * Returns true if an order is terminal (completed, cancelled, bumped, or abandoned).
 */
export function isTerminalCounterOrder(order: OrderRecord): boolean {
  const st = order.status;
  const op = order.operationalState;
  return (
    st === 'completed' ||
    st === 'cancelled' ||
    op === 'COMPLETED' ||
    op === 'CANCELLED' ||
    op === 'BUMPED_INCOMPLETE' ||
    op === 'ABANDONED'
  );
}

/**
 * Classifies ONLY non-table active orders into the 5 Counter Orders Pipeline panes:
 * 'new' | 'preparing' | 'ready' | 'on_way' | 'cod_unpaid'.
 * Returns null for all table (dine_in) orders and all terminal/settled orders.
 */
export function classifyCounterPipelineStage(order: OrderRecord): CounterPipelineStage | null {
  if (isTableOrderForCounter(order)) return null;
  if (isTerminalCounterOrder(order)) return null;

  const st = String(order.status || '').trim().toLowerCase();
  const op = order.operationalState;
  const isPaid = String(order.paymentStatus || '').toLowerCase() === 'paid';

  if (st === 'delivered') {
    return isPaid ? null : 'cod_unpaid';
  }
  if (st === 'dispatched') {
    return 'on_way';
  }
  if (st === 'ready') {
    return 'ready';
  }
  if (st === 'preparing') {
    return 'preparing';
  }
  if (st === 'new' || st === 'pending' || st === 'accepted') {
    return 'new';
  }

  // Fallback for legacy documents missing order.status
  if (op === 'DELIVERED_PENDING_HANDOVER') {
    return isPaid ? null : 'cod_unpaid';
  }
  if (op === 'PICKED_UP' || op === 'OUT_FOR_DELIVERY') {
    return 'on_way';
  }
  if (op === 'READY' || op === 'ASSIGNED_TO_RIDER') {
    return 'ready';
  }
  if (op === 'PREPARING') {
    return 'preparing';
  }
  return 'new';
}

/**
 * Buckets ONLY non-table active orders into the 5 Orders Pipeline panes.
 */
export function getActiveOrdersByStage(
  orders: readonly OrderRecord[],
): Record<CounterPipelineStage, OrderRecord[]> {
  const buckets: Record<CounterPipelineStage, OrderRecord[]> = {
    new: [],
    preparing: [],
    ready: [],
    on_way: [],
    cod_unpaid: [],
  };
  for (const order of orders) {
    const stage = classifyCounterPipelineStage(order);
    if (stage) {
      buckets[stage].push(order);
    }
  }
  return buckets;
}

/**
 * Total count of active non-table orders shown in the Counter Orders badge and trigger.
 */
export function getCounterNonTableActiveCount(orders: readonly OrderRecord[]): number {
  const buckets = getActiveOrdersByStage(orders);
  return (
    buckets.new.length +
    buckets.preparing.length +
    buckets.ready.length +
    buckets.on_way.length +
    buckets.cod_unpaid.length
  );
}

/**
 * Returns true ONLY for online non-table orders (Customer Website, Online Takeaway,
 * Customer AI Chatbot, WhatsApp online orders) that belong in the Counter Orders Pipeline.
 * Local POS walk-in and dining table orders stay out of the Online Orders Pipeline.
 */
export function isOnlinePipelineOrderForCounter(order: OrderRecord): boolean {
  if (isTableOrderForCounter(order)) return false;
  return resolveOperationalMode(order) === 'ONLINE_AUTOMATED';
}

/**
 * Filters orders to ONLY online non-table orders for the Counter Orders Pipeline.
 */
export function filterOnlineOrdersForCounterPipeline(
  orders: readonly OrderRecord[],
): OrderRecord[] {
  return orders.filter(isOnlinePipelineOrderForCounter);
}

function normalizeTableToken(value?: string | null): string {
  const clean = String(value || '').trim().toLowerCase();
  if (!clean) return '';
  return clean
    .replace(/^table[-_\s]*/i, '')
    .replace(/^tbl[-_\s]*/i, '')
    .replace(/^t[-_\s]*/i, '')
    .trim();
}

/**
 * Matches a dining table with its currently active non-terminal dine-in order.
 */
export function getTableActiveOrder(
  table: DiningTable,
  orders: readonly OrderRecord[],
): OrderRecord | null {
  const activeTableOrders = orders.filter(
    (o) => isTableOrderForCounter(o) && !isTerminalCounterOrder(o),
  );
  if (table.activeOrderId) {
    const byId = activeTableOrders.find(
      (o) =>
        o.id === table.activeOrderId ||
        o.firestoreDocId === table.activeOrderId ||
        (o.orderNumber && o.orderNumber === table.activeOrderId),
    );
    if (byId) return byId;
  }
  const tableNumToken = normalizeTableToken(table.number);
  const tableIdToken = normalizeTableToken(table.id);
  return (
    activeTableOrders.find((o) => {
      if (o.tableId && (o.tableId === table.id || o.tableId === String(table.number))) return true;
      if (o.tableLabel && (o.tableLabel === `Table ${table.number}` || o.tableLabel === table.label)) return true;
      const oIdToken = normalizeTableToken(o.tableId);
      const oLabelToken = normalizeTableToken(o.tableLabel);
      if (tableNumToken && (oIdToken === tableNumToken || oLabelToken === tableNumToken)) return true;
      if (tableIdToken && (oIdToken === tableIdToken || oLabelToken === tableIdToken)) return true;
      return false;
    }) || null
  );
}

/**
 * Returns true if a dining table is either explicitly marked occupied in Firestore
 * OR currently linked to any active non-terminal dine-in order (e.g. a Customer QR order).
 */
export function isTableCurrentlyOccupied(
  table: DiningTable | null | undefined,
  orders: readonly OrderRecord[],
): boolean {
  if (!table) return false;
  return table.status === 'occupied' || Boolean(getTableActiveOrder(table, orders));
}

/**
 * Counter-placed Takeaway and Delivery orders skip New/Preparing and land directly in Ready.
 * Dine-In orders keep the kitchen/table preparing workflow.
 */
export function resolveCounterInitialOrderStage(orderType: OrderRecord['orderType']): {
  status: OrderRecord['status'];
  operationalState: NonNullable<OrderRecord['operationalState']>;
} {
  if (orderType === 'takeaway' || orderType === 'delivery') {
    return {status: 'ready', operationalState: 'READY'};
  }
  return {status: 'preparing', operationalState: 'PREPARING'};
}

/**
 * Returns the immediate optimistic OrderRecord patch for instant zero-lag pipeline transitions.
 */
export function buildOptimisticStagePatch(
  targetStage: 'CONFIRMED' | 'PREPARING' | 'READY' | 'DISPATCHED' | 'COMPLETED',
  nowIso: string,
): Partial<OrderRecord> {
  if (targetStage === 'CONFIRMED') {
    return {status: 'accepted', operationalState: 'CONFIRMED', acceptedAt: nowIso, updatedAt: nowIso};
  }
  if (targetStage === 'PREPARING') {
    return {status: 'preparing', operationalState: 'PREPARING', preparationStartedAt: nowIso, updatedAt: nowIso};
  }
  if (targetStage === 'READY') {
    return {status: 'ready', operationalState: 'READY', readyAt: nowIso, updatedAt: nowIso};
  }
  if (targetStage === 'DISPATCHED') {
    return {status: 'dispatched', operationalState: 'OUT_FOR_DELIVERY', dispatchedAt: nowIso, updatedAt: nowIso};
  }
  return {status: 'completed', operationalState: 'COMPLETED', completedAt: nowIso, updatedAt: nowIso};
}

function getOrderTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(String(iso));
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Merges optimistic local order updates and newly created local orders on top of live Firestore/Supabase orders
 * so Counter cards move instantaneously (0ms) while letting newer server updates (e.g. Rider accepted,
 * picked_up/dispatched, delivered, completed) supersede stale optimistic patches.
 */
export function mergeOptimisticCounterOrders(
  liveOrders: readonly OrderRecord[],
  patches: Record<string, Partial<OrderRecord>>,
  pendingNewOrders: readonly OrderRecord[],
): OrderRecord[] {
  const seen = new Set<string>();
  const merged = liveOrders.map((o) => {
    const key = o.firestoreDocId || o.id;
    seen.add(key);
    seen.add(o.id);
    const patch = patches[key] || patches[o.id];
    if (!patch) return o;

    const liveRev = Number(o.orderRevision || 0);
    const patchRev = Number(patch.orderRevision || 0);
    if (liveRev > 0 && patchRev > 0 && liveRev > patchRev) {
      return o;
    }

    const liveTs = getOrderTimestampMs(o.updatedAt || o.createdAt);
    const patchTs = getOrderTimestampMs(patch.updatedAt);
    if (liveTs > 0 && patchTs > 0 && liveTs > patchTs) {
      return o;
    }

    // If a patch stayed behind while the server progressed to a later terminal/delivery stage, prefer server
    const stageRank = (st?: string): number => {
      switch (String(st || '').toLowerCase()) {
        case 'pending':
        case 'new':
          return 1;
        case 'accepted':
          return 2;
        case 'preparing':
          return 3;
        case 'ready':
          return 4;
        case 'dispatched':
        case 'on_the_way':
          return 5;
        case 'delivered':
          return 6;
        case 'served':
        case 'completed':
          return 7;
        case 'cancelled':
          return 8;
        default:
          return 0;
      }
    };
    const liveRank = stageRank(o.status);
    const patchRank = stageRank(patch.status);
    if (patch.status && liveRank > patchRank && liveTs >= patchTs) {
      return o;
    }

    return {...o, ...patch};
  });
  const missingLocal = pendingNewOrders.filter((o) => {
    const key = o.firestoreDocId || o.id;
    return !seen.has(key) && !seen.has(o.id);
  });
  if (missingLocal.length === 0) return merged;
  return [
    ...missingLocal.map((o) => {
      const key = o.firestoreDocId || o.id;
      const patch = patches[key] || patches[o.id];
      return patch ? {...o, ...patch} : o;
    }),
    ...merged,
  ];
}
