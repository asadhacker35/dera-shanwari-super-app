import type {DiningTable, IncompleteReason, OrderRecord} from '../types';
import {getKarachiDateKey} from './format';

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
  const activeOrders = orders.filter(
    (o) =>
      o.orderType === 'dine_in' &&
      o.status !== 'completed' &&
      o.status !== 'cancelled' &&
      o.operationalState !== 'BUMPED_INCOMPLETE' &&
      o.operationalState !== 'COMPLETED' &&
      o.operationalState !== 'CANCELLED' &&
      o.operationalState !== 'ABANDONED',
  );

  const entries: BumpStripTableEntry[] = [];
  for (const tbl of tables) {
    if (tbl.status !== 'occupied') continue;
    const match =
      (tbl.activeOrderId
        ? activeOrders.find(
            (o) => o.id === tbl.activeOrderId || o.firestoreDocId === tbl.activeOrderId,
          )
        : undefined) ||
      activeOrders.find(
        (o) => o.tableId === tbl.id || o.tableLabel === `Table ${tbl.number}`,
      );
    if (!match) continue;
    entries.push({
      tableId: tbl.id,
      tableNumber: String(tbl.number),
      tableLabel: `T${tbl.number}`,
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
