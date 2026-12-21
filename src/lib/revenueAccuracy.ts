import type {OrderRecord, PaymentLedgerEntry} from '../types';
import {getKarachiDateKey, toSafeDate} from './format';

export interface AccurateDailyRevenueSummary {
  todayPktKey: string;
  /** Deduplicated orders belonging to today's PKT business cycle (including paid/settled today). */
  dailyOrders: OrderRecord[];
  /** Deduplicated active non-terminal orders plus dailyOrders. */
  visiblePipelineOrders: OrderRecord[];
  validOrdersCount: number;
  cancelledOrdersCount: number;
  /** Actual collected/settled revenue in PKR (excludes cancelled, unpaid, and duplicate entries). */
  verifiedRevenuePkr: number;
  cashCollectedPkr: number;
  onlineCollectedPkr: number;
  /** Unpaid open balances on non-cancelled orders (tracked separately, never counted as revenue). */
  pendingUnpaidPkr: number;
  pendingUnpaidCount: number;
}

const ACTIVE_STATUSES = new Set([
  'new',
  'pending',
  'accepted',
  'preparing',
  'ready',
  'dispatched',
]);

function isCashMethod(method?: string | null): boolean {
  const m = String(method || 'Cash').trim().toLowerCase();
  return m.includes('cash') || m.includes('cod');
}

function getOrderUniqueKey(order: OrderRecord): string {
  return String(order.id || order.firestoreDocId || order.orderNumber || '').trim();
}

function isLedgerEntryCountable(entry: PaymentLedgerEntry): boolean {
  const st = String(entry.status || '').trim().toLowerCase();
  if (st === 'reversed' || st === 'void' || st === 'failed' || st === 'cancelled' || st === 'refunded') {
    return false;
  }
  const act = String(entry.action || '').trim().toLowerCase();
  if (act === 'refund' || act === 'reversal') {
    return false;
  }
  const amt = Number(entry.amountPkr || 0);
  return Number.isFinite(amt) && amt > 0;
}

function isInCurrentPktDayOrCycle(
  isoValue: string | undefined | null,
  cycleStartMs: number,
  todayPktKey: string,
): boolean {
  if (!isoValue) return false;
  const d = toSafeDate(isoValue);
  if (!d) return false;
  if (getKarachiDateKey(d) === todayPktKey) return true;
  if (cycleStartMs > 0 && d.getTime() >= cycleStartMs) return true;
  return false;
}

/**
 * Pure PKT (Asia/Karachi) financial accuracy calculator.
 * - Deduplicates orders by ID/orderNumber and paymentLedger entries by entry ID.
 * - Strictly excludes cancelled, unpaid, refunded, and duplicate transactions from revenue.
 * - Never mixes UTC and PKT date strings.
 */
export function computeAccurateDailyRevenue(
  orders: readonly OrderRecord[],
  cycleStartIso: string | undefined | null,
  referenceNow: Date = new Date(),
): AccurateDailyRevenueSummary {
  const todayPktKey = getKarachiDateKey(referenceNow);
  const cycleStartMs = toSafeDate(cycleStartIso)?.getTime() ?? 0;

  // Deduplicate incoming orders preserving the newest updated record per unique key.
  const dedupedMap = new Map<string, OrderRecord>();
  for (const ord of orders) {
    const key = getOrderUniqueKey(ord);
    if (!key) continue;
    const prev = dedupedMap.get(key);
    if (!prev) {
      dedupedMap.set(key, ord);
      continue;
    }
    const prevMs = toSafeDate(prev.updatedAt || prev.createdAt)?.getTime() ?? 0;
    const nextMs = toSafeDate(ord.updatedAt || ord.createdAt)?.getTime() ?? 0;
    if (nextMs >= prevMs) {
      dedupedMap.set(key, ord);
    }
  }

  const dedupedOrders = Array.from(dedupedMap.values());

  const dailyOrders: OrderRecord[] = [];
  const visibleMap = new Map<string, OrderRecord>();

  for (const o of dedupedOrders) {
    const statusLower = String(o.status || '').toLowerCase();
    const payStatusLower = String(o.paymentStatus || '').toLowerCase();

    const createdInDay = isInCurrentPktDayOrCycle(o.createdAt, cycleStartMs, todayPktKey);
    const completedInDay = isInCurrentPktDayOrCycle(o.completedAt, cycleStartMs, todayPktKey);
    const verifiedInDay = isInCurrentPktDayOrCycle(o.paymentVerifiedAt, cycleStartMs, todayPktKey);
    const settledInDay =
      (payStatusLower === 'paid' || statusLower === 'completed') &&
      isInCurrentPktDayOrCycle(o.updatedAt, cycleStartMs, todayPktKey);

    const belongsToday = createdInDay || completedInDay || verifiedInDay || settledInDay;
    if (belongsToday) {
      dailyOrders.push(o);
      visibleMap.set(getOrderUniqueKey(o), o);
    } else if (ACTIVE_STATUSES.has(statusLower)) {
      visibleMap.set(getOrderUniqueKey(o), o);
    }
  }

  let validOrdersCount = 0;
  let cancelledOrdersCount = 0;
  let cashCollectedPkr = 0;
  let onlineCollectedPkr = 0;
  let pendingUnpaidPkr = 0;
  let pendingUnpaidCount = 0;

  const seenPaymentEntryIds = new Set<string>();

  for (const o of dailyOrders) {
    const statusLower = String(o.status || '').toLowerCase();
    if (statusLower === 'cancelled') {
      cancelledOrdersCount += 1;
      continue;
    }
    validOrdersCount += 1;

    const totalPkr = Math.max(0, Number(o.totalPkr || 0));
    const refundedPkr = Math.max(0, Number(o.refundedPkr || 0));
    const payStatusLower = String(o.paymentStatus || '').toLowerCase();

    let orderCollected = 0;
    const ledger = Array.isArray(o.paymentLedger) ? o.paymentLedger : [];
    const usableLedger = ledger.filter(isLedgerEntryCountable);

    if (usableLedger.length > 0) {
      for (const entry of usableLedger) {
        const eid = String(entry.id || `${getOrderUniqueKey(o)}_${entry.createdAt}_${entry.amountPkr}_${entry.method}`);
        if (seenPaymentEntryIds.has(eid)) continue;
        seenPaymentEntryIds.add(eid);

        const amt = Math.max(0, Number(entry.amountPkr || 0));
        const entryDateInDay =
          !entry.createdAt || isInCurrentPktDayOrCycle(entry.createdAt, cycleStartMs, todayPktKey);
        if (!entryDateInDay && !completedInDayFallback(o, cycleStartMs, todayPktKey)) continue;

        if (isCashMethod(entry.method)) {
          cashCollectedPkr += amt;
        } else {
          onlineCollectedPkr += amt;
        }
        orderCollected += amt;
      }
      if (refundedPkr > 0) {
        const netAdj = Math.min(orderCollected, refundedPkr);
        orderCollected -= netAdj;
        if (isCashMethod(o.paymentMethod)) {
          cashCollectedPkr = Math.max(0, cashCollectedPkr - netAdj);
        } else {
          onlineCollectedPkr = Math.max(0, onlineCollectedPkr - netAdj);
        }
      }
    } else if (Number(o.paidPkr || 0) > 0) {
      const paidNet = Math.max(0, Math.min(totalPkr || Number(o.paidPkr), Number(o.paidPkr)) - refundedPkr);
      if (isCashMethod(o.paymentMethod)) {
        cashCollectedPkr += paidNet;
      } else {
        onlineCollectedPkr += paidNet;
      }
      orderCollected = paidNet;
    } else if (payStatusLower === 'paid' && totalPkr > 0) {
      const settledNet = Math.max(0, totalPkr - refundedPkr);
      if (isCashMethod(o.paymentMethod)) {
        cashCollectedPkr += settledNet;
      } else {
        onlineCollectedPkr += settledNet;
      }
      orderCollected = settledNet;
    }

    const unpaidBalance = Math.max(0, totalPkr - refundedPkr - orderCollected);
    if (unpaidBalance > 0 && payStatusLower !== 'paid') {
      pendingUnpaidPkr += unpaidBalance;
      pendingUnpaidCount += 1;
    }
  }

  return {
    todayPktKey,
    dailyOrders,
    visiblePipelineOrders: Array.from(visibleMap.values()),
    validOrdersCount,
    cancelledOrdersCount,
    verifiedRevenuePkr: cashCollectedPkr + onlineCollectedPkr,
    cashCollectedPkr,
    onlineCollectedPkr,
    pendingUnpaidPkr,
    pendingUnpaidCount,
  };
}

function completedInDayFallback(
  order: OrderRecord,
  cycleStartMs: number,
  todayPktKey: string,
): boolean {
  return (
    isInCurrentPktDayOrCycle(order.completedAt, cycleStartMs, todayPktKey) ||
    isInCurrentPktDayOrCycle(order.paymentVerifiedAt, cycleStartMs, todayPktKey)
  );
}
