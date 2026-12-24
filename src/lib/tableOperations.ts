import type {
  AdminUser,
  AuthorizedStaffEmail,
  DiningTable,
  OrderLineItem,
  OrderRecord,
  StaffRoleOption,
} from '../types';
import {isTableOrderForCounter, isTerminalCounterOrder, getTableActiveOrder} from './counterOperations';
import {hasStaffPermission, resolveEffectiveRoles} from './staffRoles';

export type TableVisualStatus = 'free' | 'occupied' | 'reserved' | 'cleaning' | 'orphan';

export type TableActionName =
  | 'open_order'
  | 'add_items'
  | 'mark_served'
  | 'edit_guests'
  | 'transfer'
  | 'merge'
  | 'split_bill'
  | 'move_item'
  | 'print'
  | 'settle'
  | 'discount'
  | 'reserve'
  | 'cleaning'
  | 'free_orphan'
  | 'force_free'
  | 'edit_meta'
  | 'repair_orphans';

export interface ResolvedTableState {
  table: DiningTable;
  visualStatus: TableVisualStatus;
  activeOrder: OrderRecord | null;
  isOrphan: boolean;
  elapsedMinutes: number;
}

export interface TableOrphanIssue {
  kind:
    | 'occupied_without_order'
    | 'order_without_occupied_table'
    | 'wrong_active_order_id'
    | 'wrong_guest_count';
  tableId: string;
  tableNumber: string;
  tableLabel: string;
  orderId?: string;
  orderNumber?: string;
  detail: string;
}

export interface OrphanRepairPlan {
  issues: TableOrphanIssue[];
  tablesToFree: DiningTable[];
  tablesToRelink: {table: DiningTable; order: OrderRecord}[];
  tablesToSyncGuests: {table: DiningTable; expectedGuests: number}[];
}

export function getTableDisplayLabel(table: Pick<DiningTable, 'label' | 'number'>): string {
  const clean = String(table.label || '').trim();
  return clean || `Table ${table.number}`;
}

export function computeTableElapsedMinutes(
  occupiedSince?: string | null,
  orderCreatedAt?: string | null,
  nowMs: number = Date.now(),
): number {
  const raw = occupiedSince || orderCreatedAt;
  if (!raw) return 0;
  const startMs = Date.parse(raw);
  if (!Number.isFinite(startMs)) return 0;
  return Math.max(0, Math.floor((nowMs - startMs) / 60_000));
}

export function formatElapsedCompact(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  if (safe < 60) return `${safe}m`;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export type TableServingStatus = 'none' | 'not_served' | 'ready_to_serve' | 'served';

export interface TableServingMeta {
  status: TableServingStatus;
  label: string;
  shortLabel: string;
  badgeCls: string;
  textCls: string;
  dotCls: string;
}

export interface TableServingSummary {
  total: number;
  free: number;
  occupied: number;
  reserved: number;
  cleaning: number;
  orphan: number;
  seatedGuests: number;
  served: number;
  readyToServe: number;
  notServed: number;
}

/**
 * Resolves whether food has been served / delivered to an occupied table.
 * Authoritative across Waiter, Counter, Admin, and Demo views.
 */
export function resolveTableServingStatus(
  state: Pick<ResolvedTableState, 'visualStatus' | 'activeOrder'>,
): TableServingStatus {
  const ord = state.activeOrder;
  if (!ord && state.visualStatus !== 'occupied') return 'none';
  if (ord?.isServed || ord?.status === 'delivered' || ord?.status === 'completed') {
    return 'served';
  }
  if (ord?.status === 'ready') {
    return 'ready_to_serve';
  }
  return 'not_served';
}

export function getTableServingMeta(status: TableServingStatus): TableServingMeta {
  switch (status) {
    case 'served':
      return {
        status,
        label: 'Served',
        shortLabel: 'Served',
        badgeCls:
          'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-400/50',
        textCls: 'text-emerald-700 dark:text-emerald-400',
        dotCls: 'bg-emerald-500',
      };
    case 'ready_to_serve':
      return {
        status,
        label: 'Ready — Serve',
        shortLabel: 'Ready',
        badgeCls:
          'bg-amber-100 dark:bg-amber-500/25 text-amber-900 dark:text-amber-200 border-amber-500/60',
        textCls: 'text-amber-700 dark:text-amber-300',
        dotCls: 'bg-amber-500',
      };
    case 'not_served':
      return {
        status,
        label: 'Not Served',
        shortLabel: 'Waiting',
        badgeCls:
          'bg-rose-100/90 dark:bg-rose-500/20 text-rose-800 dark:text-rose-200 border-rose-400/50',
        textCls: 'text-rose-700 dark:text-rose-300',
        dotCls: 'bg-rose-500',
      };
    default:
      return {
        status: 'none',
        label: '—',
        shortLabel: '—',
        badgeCls:
          'bg-stone-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-stone-200 dark:border-slate-700',
        textCls: 'text-slate-500 dark:text-slate-400',
        dotCls: 'bg-slate-400',
      };
  }
}

export function summarizeTableServingCounts(
  states: readonly ResolvedTableState[],
): TableServingSummary {
  const summary: TableServingSummary = {
    total: states.length,
    free: 0,
    occupied: 0,
    reserved: 0,
    cleaning: 0,
    orphan: 0,
    seatedGuests: 0,
    served: 0,
    readyToServe: 0,
    notServed: 0,
  };
  for (const st of states) {
    summary[st.visualStatus] += 1;
    if (st.visualStatus === 'occupied' || st.activeOrder) {
      const g = Math.max(
        0,
        Math.round(Number(st.activeOrder?.guestCount || st.table.guestCount || 0)),
      );
      summary.seatedGuests += g;
      const serving = resolveTableServingStatus(st);
      if (serving === 'served') summary.served += 1;
      else if (serving === 'ready_to_serve') summary.readyToServe += 1;
      else if (serving === 'not_served') summary.notServed += 1;
    }
  }
  return summary;
}

/**
 * Single authoritative resolver for every table's visual status and active order.
 * Shared across Counter table grid, Counter bump strip, Waiter view, and Admin Health panel.
 */
export function resolveTableState(
  table: DiningTable,
  orders: readonly OrderRecord[],
  nowMs: number = Date.now(),
): ResolvedTableState {
  const activeOrder = getTableActiveOrder(table, orders);
  const hasStaleOrderRef = Boolean(table.activeOrderId && String(table.activeOrderId).trim().length > 0);
  const isOrphan = table.status === 'occupied' && !activeOrder && hasStaleOrderRef;
  let visualStatus: TableVisualStatus;

  if (isOrphan) {
    visualStatus = 'orphan';
  } else if (table.status === 'cleaning') {
    visualStatus = 'cleaning';
  } else if (table.status === 'reserved' && !activeOrder) {
    visualStatus = 'reserved';
  } else if (activeOrder || (table.status === 'occupied' && hasStaleOrderRef)) {
    visualStatus = 'occupied';
  } else {
    visualStatus = 'free';
  }

  const elapsedMinutes =
    visualStatus === 'occupied' || visualStatus === 'orphan'
      ? computeTableElapsedMinutes(table.occupiedSince, activeOrder?.createdAt, nowMs)
      : 0;

  return {
    table,
    visualStatus,
    activeOrder,
    isOrphan,
    elapsedMinutes,
  };
}

/**
 * Scans all tables and orders for inconsistent/orphaned states.
 */
export function detectTableOrphans(
  tables: readonly DiningTable[],
  orders: readonly OrderRecord[],
): TableOrphanIssue[] {
  return buildOrphanRepairPlan(tables, orders).issues;
}

export function buildOrphanRepairPlan(
  tables: readonly DiningTable[],
  orders: readonly OrderRecord[],
): OrphanRepairPlan {
  const issues: TableOrphanIssue[] = [];
  const tablesToFree: DiningTable[] = [];
  const tablesToRelink: {table: DiningTable; order: OrderRecord}[] = [];
  const tablesToSyncGuests: {table: DiningTable; expectedGuests: number}[] = [];

  const activeTableOrders = orders.filter(
    (o) => isTableOrderForCounter(o) && !isTerminalCounterOrder(o),
  );

  for (const tbl of tables) {
    const label = getTableDisplayLabel(tbl);
    const matched = getTableActiveOrder(tbl, orders);

    if (tbl.status === 'occupied' && !matched) {
      issues.push({
        kind: 'occupied_without_order',
        tableId: tbl.id,
        tableNumber: String(tbl.number),
        tableLabel: label,
        orderId: tbl.activeOrderId || undefined,
        detail: `${label} is marked occupied but has no live dine-in order.`,
      });
      tablesToFree.push(tbl);
      continue;
    }

    if (matched) {
      if (tbl.status !== 'occupied') {
        issues.push({
          kind: 'order_without_occupied_table',
          tableId: tbl.id,
          tableNumber: String(tbl.number),
          tableLabel: label,
          orderId: matched.id,
          orderNumber: matched.orderNumber,
          detail: `Live order #${matched.orderNumber} is on ${label}, which is marked ${tbl.status}.`,
        });
        tablesToRelink.push({table: tbl, order: matched});
      } else if (
        tbl.activeOrderId !== matched.id &&
        tbl.activeOrderId !== matched.firestoreDocId
      ) {
        issues.push({
          kind: 'wrong_active_order_id',
          tableId: tbl.id,
          tableNumber: String(tbl.number),
          tableLabel: label,
          orderId: matched.id,
          orderNumber: matched.orderNumber,
          detail: `${label} points to stale order ref instead of #${matched.orderNumber}.`,
        });
        tablesToRelink.push({table: tbl, order: matched});
      }

      const ordGuests = Number(matched.guestCount || 0);
      const tblGuests = Number(tbl.guestCount || 0);
      if (ordGuests > 0 && tblGuests !== ordGuests) {
        issues.push({
          kind: 'wrong_guest_count',
          tableId: tbl.id,
          tableNumber: String(tbl.number),
          tableLabel: label,
          orderId: matched.id,
          orderNumber: matched.orderNumber,
          detail: `${label} shows ${tblGuests} guest(s) while #${matched.orderNumber} has ${ordGuests}.`,
        });
        tablesToSyncGuests.push({table: tbl, expectedGuests: ordGuests});
      }
    }
  }

  // Also check active dine-in orders referencing a table that already matched a different order
  for (const ord of activeTableOrders) {
    if (!ord.tableId) continue;
    const tbl = tables.find((t) => t.id === ord.tableId || t.number === String(ord.tableId));
    if (!tbl) continue;
    const matched = getTableActiveOrder(tbl, orders);
    if (matched && matched.id !== ord.id) {
      issues.push({
        kind: 'wrong_active_order_id',
        tableId: tbl.id,
        tableNumber: String(tbl.number),
        tableLabel: getTableDisplayLabel(tbl),
        orderId: ord.id,
        orderNumber: ord.orderNumber,
        detail: `Duplicate active order #${ord.orderNumber} also assigned to ${getTableDisplayLabel(tbl)}.`,
      });
    }
  }

  return {
    issues,
    tablesToFree,
    tablesToRelink,
    tablesToSyncGuests,
  };
}

/**
 * Splits a total PKR bill equally across N ways.
 * Invariant: sum of returned shares === Math.round(totalPkr).
 */
export function computeSplitBillEqual(totalPkr: number, ways: number): number[] {
  const safeTotal = Math.max(0, Math.round(Number(totalPkr) || 0));
  const safeWays = Math.max(1, Math.min(20, Math.floor(Number(ways) || 1)));
  const base = Math.floor(safeTotal / safeWays);
  const remainder = safeTotal - base * safeWays;
  return Array.from({length: safeWays}, (_, idx) => (idx < remainder ? base + 1 : base));
}

/**
 * Splits an order's line items into remaining vs split bill.
 * Invariant: remainingTotal + splitTotal === originalSubtotal.
 */
export function computeSplitBillByItems(
  items: readonly OrderLineItem[],
  selectedLineIds: readonly string[],
): {
  remainingItems: OrderLineItem[];
  splitItems: OrderLineItem[];
  remainingSubtotalPkr: number;
  splitSubtotalPkr: number;
} {
  const selectedSet = new Set(selectedLineIds);
  const remainingItems: OrderLineItem[] = [];
  const splitItems: OrderLineItem[] = [];

  for (const item of items) {
    if (selectedSet.has(item.lineId)) {
      splitItems.push(item);
    } else {
      remainingItems.push(item);
    }
  }

  const sumLines = (list: readonly OrderLineItem[]) =>
    list.reduce(
      (sum, it) => sum + Math.max(0, Math.round(Number(it.lineTotalPkr ?? it.unitPricePkr * it.quantity) || 0)),
      0,
    );

  return {
    remainingItems,
    splitItems,
    remainingSubtotalPkr: sumLines(remainingItems),
    splitSubtotalPkr: sumLines(splitItems),
  };
}

/**
 * Computes merged bill totals combining two orders.
 * Invariant: mergedTotal === totalA + totalB (for pure line/charge sums).
 */
export function computeMergedBillTotals(
  orderA: Pick<OrderRecord, 'subtotalPkr' | 'discountPkr' | 'taxPkr' | 'deliveryFeePkr' | 'extraChargesPkr' | 'paidPkr' | 'guestCount'>,
  orderB: Pick<OrderRecord, 'subtotalPkr' | 'discountPkr' | 'taxPkr' | 'deliveryFeePkr' | 'extraChargesPkr' | 'paidPkr' | 'guestCount'>,
): {
  subtotalPkr: number;
  discountPkr: number;
  taxPkr: number;
  deliveryFeePkr: number;
  extraChargesPkr: number;
  totalPkr: number;
  paidPkr: number;
  remainingBalancePkr: number;
  guestCount: number;
} {
  const subtotalPkr = Math.max(0, Math.round((orderA.subtotalPkr || 0) + (orderB.subtotalPkr || 0)));
  const discountPkr = Math.max(0, Math.round((orderA.discountPkr || 0) + (orderB.discountPkr || 0)));
  const taxPkr = Math.max(0, Math.round((orderA.taxPkr || 0) + (orderB.taxPkr || 0)));
  const deliveryFeePkr = Math.max(0, Math.round((orderA.deliveryFeePkr || 0) + (orderB.deliveryFeePkr || 0)));
  const extraChargesPkr = Math.max(0, Math.round((orderA.extraChargesPkr || 0) + (orderB.extraChargesPkr || 0)));
  const totalPkr = Math.max(0, subtotalPkr - discountPkr + taxPkr + deliveryFeePkr + extraChargesPkr);
  const paidPkr = Math.max(0, Math.round((orderA.paidPkr || 0) + (orderB.paidPkr || 0)));
  return {
    subtotalPkr,
    discountPkr,
    taxPkr,
    deliveryFeePkr,
    extraChargesPkr,
    totalPkr,
    paidPkr,
    remainingBalancePkr: Math.max(0, totalPkr - paidPkr),
    guestCount: Math.max(0, Math.round((orderA.guestCount || 0) + (orderB.guestCount || 0))),
  };
}

/**
 * Resolves the active staff authorization record for the logged-in Counter user.
 * Non-owner Counter staff cannot list all authorizedEmails, so currentAuthRecord
 * (their own live doc) is primary, with authorizedEmails and adminProfile fallbacks.
 */
export function resolveCounterStaffRecord(params: {
  currentAuthRecord?: AuthorizedStaffEmail | null;
  authorizedEmails?: readonly AuthorizedStaffEmail[] | null;
  userEmail?: string | null;
  adminProfile?: AdminUser | null;
}): AuthorizedStaffEmail | null {
  if (params.currentAuthRecord) {
    return params.currentAuthRecord;
  }
  const emailLower = String(params.userEmail || '').trim().toLowerCase();
  if (emailLower && Array.isArray(params.authorizedEmails)) {
    const matched = params.authorizedEmails.find(
      (e) => String(e.email || '').trim().toLowerCase() === emailLower,
    );
    if (matched) return matched;
  }
  if (params.adminProfile && params.adminProfile.active) {
    return {
      id: params.adminProfile.email || emailLower || params.adminProfile.uid,
      email: params.adminProfile.email || emailLower,
      name: params.adminProfile.name || 'Counter Staff',
      role: params.adminProfile.role,
      roles: params.adminProfile.roles,
      canManageOffers: params.adminProfile.canManageOffers,
      canReleaseTables: params.adminProfile.canReleaseTables,
      status: 'active',
      active: true,
      uid: params.adminProfile.uid,
      createdAt: params.adminProfile.createdAt || '',
      createdBy: params.adminProfile.email || emailLower || 'system',
      updatedAt: params.adminProfile.updatedAt || '',
    };
  }
  return null;
}

/**
 * Authoritative permission matrix check for every table action.
 * Waiter can open, add items, mark served, edit guests, transfer, and print,
 * but CANNOT force-free, apply discounts, merge/split bills, or edit table meta
 * unless explicitly granted releaseTables / canReleaseTables.
 */
export function canPerformTableAction(
  record: AuthorizedStaffEmail | null | undefined,
  action: TableActionName,
  isOwner = false,
): boolean {
  if (isOwner) return true;
  if (!record || !record.active || (record.status && record.status !== 'active')) return false;

  const roles: StaffRoleOption[] = resolveEffectiveRoles(record);
  const isManager = roles.includes('owner') || roles.includes('manager');
  const hasReleaseOverride = record.canReleaseTables === true;

  switch (action) {
    case 'open_order':
    case 'add_items':
    case 'mark_served':
    case 'edit_guests':
    case 'transfer':
    case 'reserve':
      return hasStaffPermission(record, 'manageTables', isOwner);
    case 'print':
      return hasStaffPermission(record, 'printReceipts', isOwner);
    case 'settle':
      return (
        hasStaffPermission(record, 'managePos', isOwner) ||
        hasReleaseOverride ||
        hasStaffPermission(record, 'releaseTables', isOwner)
      );
    case 'discount':
      return hasStaffPermission(record, 'applyDiscount', isOwner);
    case 'merge':
    case 'split_bill':
    case 'move_item':
      return hasStaffPermission(record, 'manageTables', isOwner) && hasStaffPermission(record, 'managePos', isOwner);
    case 'cleaning':
    case 'free_orphan':
    case 'repair_orphans':
      return hasReleaseOverride || hasStaffPermission(record, 'releaseTables', isOwner) || isManager;
    case 'force_free':
      return (
        hasReleaseOverride ||
        hasStaffPermission(record, 'forceFreeTable', isOwner) ||
        hasStaffPermission(record, 'releaseTables', isOwner)
      );
    case 'edit_meta':
      return isManager || hasStaffPermission(record, 'managePos', isOwner);
    default:
      return false;
  }
}
