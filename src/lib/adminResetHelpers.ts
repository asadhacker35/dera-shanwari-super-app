import type {OrderRecord, RiderAssignment, RiderRecord, WaiterRecord} from '../types';

export const LOCKED_OWNER_EMAIL = 'derashanwariresturantfastfood@gmail.com';

export function normalizeEmailLower(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

export function isLockedOwnerEmail(emailOrId?: string | null): boolean {
  return normalizeEmailLower(emailOrId) === LOCKED_OWNER_EMAIL;
}

export function chunkItems<T>(items: readonly T[], size = 400): T[][] {
  const safeSize = Math.max(1, Math.min(450, Math.floor(size)));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    out.push(items.slice(i, i + safeSize));
  }
  return out;
}

export function filterNonOwnerAccountIds(
  docs: ReadonlyArray<{id: string; email?: string | null}>,
): string[] {
  return docs
    .filter((d) => !isLockedOwnerEmail(d.id) && !isLockedOwnerEmail(d.email))
    .map((d) => d.id);
}

export function matchAccountWaiterIds(
  email: string,
  waiters: ReadonlyArray<Pick<WaiterRecord, 'id' | 'email'>>,
): string[] {
  const key = normalizeEmailLower(email);
  if (!key) return [];
  return waiters.filter((w) => normalizeEmailLower(w.email) === key).map((w) => w.id);
}

export function matchAccountRiderIds(
  email: string,
  riders: ReadonlyArray<Pick<RiderRecord, 'id' | 'email'>>,
): string[] {
  const key = normalizeEmailLower(email);
  if (!key) return [];
  return riders.filter((r) => normalizeEmailLower(r.email) === key).map((r) => r.id);
}

export interface RiderRecordSummary {
  rider: RiderRecord;
  totalAssigned: number;
  delivered: number;
  failedOrDeclined: number;
  codCollectedPkr: number;
  codPendingPkr: number;
  assignments: RiderAssignment[];
}

export interface UnifiedHistoryBuckets {
  riderSummaries: RiderRecordSummary[];
  allAssignments: RiderAssignment[];
  counterOrders: OrderRecord[];
  waiterOrders: OrderRecord[];
  counterTotalSalesPkr: number;
  waiterTotalSalesPkr: number;
}

function isCounterOrder(order: OrderRecord): boolean {
  const ch = String(order.channel || '').toLowerCase();
  const createdBy = String(order.createdByRole || '').toLowerCase();
  if (ch === 'waiter_app' || ch === 'waiter' || createdBy === 'waiter') return false;
  if (
    ch === 'pos_walkin' ||
    ch === 'counter_app' ||
    ch === 'phone_call' ||
    ch === 'pos' ||
    ch === 'counter' ||
    createdBy === 'counter' ||
    createdBy === 'cashier' ||
    createdBy === 'owner' ||
    createdBy === 'manager'
  ) {
    return true;
  }
  return order.orderType === 'takeaway' || (order.orderType === 'dine_in' && !order.serverName);
}

function isWaiterOrder(order: OrderRecord): boolean {
  const ch = String(order.channel || '').toLowerCase();
  const createdBy = String(order.createdByRole || '').toLowerCase();
  return (
    ch === 'waiter_app' ||
    ch === 'waiter' ||
    createdBy === 'waiter' ||
    (order.orderType === 'dine_in' && Boolean(order.serverName))
  );
}

export function buildUnifiedHistoryBuckets(input: {
  orders: readonly OrderRecord[];
  riders: readonly RiderRecord[];
  waiters: readonly WaiterRecord[];
  riderAssignments: readonly RiderAssignment[];
}): UnifiedHistoryBuckets {
  const riderSummaries: RiderRecordSummary[] = input.riders.map((rider) => {
    const matched = input.riderAssignments.filter(
      (a) => a.riderId === rider.id || (a.riderPhone && rider.phone && a.riderPhone === rider.phone),
    );
    let delivered = 0;
    let failedOrDeclined = 0;
    let codCollectedPkr = 0;
    let codPendingPkr = 0;
    for (const a of matched) {
      const st = String(a.status || '').toLowerCase();
      if (st === 'delivered') {
        delivered += 1;
        codCollectedPkr += Math.max(0, Math.round(Number(a.collectedCashPkr ?? a.totalPkr) || 0));
      } else if (st === 'failed' || st === 'declined' || st === 'cancelled' || st === 'returned') {
        failedOrDeclined += 1;
      } else {
        codPendingPkr += Math.max(0, Math.round(Number(a.totalPkr) || 0));
      }
    }
    return {
      rider,
      totalAssigned: matched.length,
      delivered,
      failedOrDeclined,
      codCollectedPkr,
      codPendingPkr,
      assignments: matched,
    };
  });

  const counterOrders = input.orders.filter(isCounterOrder);
  const waiterOrders = input.orders.filter(isWaiterOrder);

  const counterTotalSalesPkr = counterOrders
    .filter((o) => o.status !== 'cancelled')
    .reduce((sum, o) => sum + Math.max(0, Math.round(Number(o.totalPkr) || 0)), 0);

  const waiterTotalSalesPkr = waiterOrders
    .filter((o) => o.status !== 'cancelled')
    .reduce((sum, o) => sum + Math.max(0, Math.round(Number(o.totalPkr) || 0)), 0);

  return {
    riderSummaries,
    allAssignments: [...input.riderAssignments],
    counterOrders,
    waiterOrders,
    counterTotalSalesPkr,
    waiterTotalSalesPkr,
  };
}
