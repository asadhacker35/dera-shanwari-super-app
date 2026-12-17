import type {
  CashSession,
  DailyReportRecord,
  DiningTable,
  ExpenseRecord,
  OrderRecord,
  RestaurantSettings,
} from '../types';
import {toSafeDate} from './format';

const KARACHI_OFFSET_MS = 5 * 60 * 60 * 1000; // Asia/Karachi is fixed UTC+05:00 (no DST)

export interface BusinessCycleBounds {
  closingHour: number;
  closingMinute: number;
  closingTime24h: string;
  closingTimeLabel: string;
  effectiveStartIso: string;
  scheduledStartIso: string;
  nextClosingIso: string;
  cycleKey: string;
  cycleLabel: string;
  prevCycleStartIso: string;
  prevCycleEndIso: string;
  prevCycleKey: string;
  prevCycleLabel: string;
}

export interface CashDrawerSummary {
  validOrdersCount: number;
  cancelledOrdersCount: number;
  grossSalesPkr: number;
  discountsPkr: number;
  deliveryFeesPkr: number;
  netSalesPkr: number;
  cashSalesPkr: number;
  digitalSalesPkr: number;
  openingCashPkr: number;
  cashOutExpensesPkr: number;
  totalExpensesPkr: number;
  expectedCashInDrawerPkr: number;
}

export function parseClosingTimeHHMM(raw?: string): {
  hour: number;
  minute: number;
  time24h: string;
  label: string;
} {
  const match = /^(\d{1,2}):(\d{2})$/.exec((raw || '12:00').trim());
  const hour = match ? Math.min(23, Math.max(0, Number(match[1]))) : 12;
  const minute = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  const time24h = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return {
    hour,
    minute,
    time24h,
    label: formatTime12h(hour, minute),
  };
}

export function formatTime12h(hour: number, minute: number): string {
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function getKarachiDateParts(date: Date) {
  const shifted = new Date(date.getTime() + KARACHI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function addDaysToYmd(year: number, month: number, day: number, deltaDays: number) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function ymdToKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function karachiWallTimeToIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - KARACHI_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

function formatShortKarachiLabel(iso: string): string {
  const d = toSafeDate(iso);
  if (!d) return iso;
  try {
    return new Intl.DateTimeFormat('en-PK', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso;
  }
}

export function getBusinessCycleBounds(
  closingTimeHHMM?: string,
  lastDayClosedAt?: string,
  now = new Date(),
): BusinessCycleBounds {
  const {hour, minute, time24h, label} = parseClosingTimeHHMM(closingTimeHHMM);
  const kNow = getKarachiDateParts(now);

  const todayBoundaryIso = karachiWallTimeToIso(kNow.year, kNow.month, kNow.day, hour, minute);
  const nowIso = now.toISOString();

  let scheduledYmd: {year: number; month: number; day: number};
  let nextYmd: {year: number; month: number; day: number};
  let prevYmd: {year: number; month: number; day: number};

  if (nowIso >= todayBoundaryIso) {
    scheduledYmd = {year: kNow.year, month: kNow.month, day: kNow.day};
    nextYmd = addDaysToYmd(kNow.year, kNow.month, kNow.day, 1);
    prevYmd = addDaysToYmd(kNow.year, kNow.month, kNow.day, -1);
  } else {
    scheduledYmd = addDaysToYmd(kNow.year, kNow.month, kNow.day, -1);
    nextYmd = {year: kNow.year, month: kNow.month, day: kNow.day};
    prevYmd = addDaysToYmd(kNow.year, kNow.month, kNow.day, -2);
  }

  const scheduledStartIso = karachiWallTimeToIso(
    scheduledYmd.year,
    scheduledYmd.month,
    scheduledYmd.day,
    hour,
    minute,
  );
  const nextClosingIso = karachiWallTimeToIso(nextYmd.year, nextYmd.month, nextYmd.day, hour, minute);
  const prevCycleStartIso = karachiWallTimeToIso(
    prevYmd.year,
    prevYmd.month,
    prevYmd.day,
    hour,
    minute,
  );
  const prevCycleEndIso = scheduledStartIso;

  const manualCloseDate = toSafeDate(lastDayClosedAt);
  const manualCloseIso =
    manualCloseDate &&
    manualCloseDate.toISOString() > scheduledStartIso &&
    manualCloseDate.toISOString() <= nowIso
      ? manualCloseDate.toISOString()
      : null;

  const effectiveStartIso = manualCloseIso || scheduledStartIso;

  const cycleTag = `${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;
  const schedKey = ymdToKey(scheduledYmd.year, scheduledYmd.month, scheduledYmd.day);
  const prevKey = ymdToKey(prevYmd.year, prevYmd.month, prevYmd.day);

  return {
    closingHour: hour,
    closingMinute: minute,
    closingTime24h: time24h,
    closingTimeLabel: label,
    effectiveStartIso,
    scheduledStartIso,
    nextClosingIso,
    cycleKey: `${schedKey}_${cycleTag}${manualCloseIso ? `_m${manualCloseIso.slice(11, 19).replace(/:/g, '')}` : ''}`,
    cycleLabel: `${formatShortKarachiLabel(effectiveStartIso)} → ${formatShortKarachiLabel(nextClosingIso)}`,
    prevCycleStartIso,
    prevCycleEndIso,
    prevCycleKey: `${prevKey}_${cycleTag}`,
    prevCycleLabel: `${formatShortKarachiLabel(prevCycleStartIso)} → ${formatShortKarachiLabel(prevCycleEndIso)}`,
  };
}

export function isCashPaymentMethod(paymentMethod?: string): boolean {
  const m = (paymentMethod || 'cash').trim().toLowerCase();
  if (!m) return true;
  return m === 'cash' || m === 'cash on delivery' || m === 'cod';
}

export function isCashOutExpense(exp: ExpenseRecord): boolean {
  const src = (exp.paymentSource || 'Cash Drawer').trim().toLowerCase();
  return !src || src.includes('cash') || src.includes('drawer') || src.includes('daraj');
}

export function resolveOpeningCashPkr(settings: RestaurantSettings, cashSessions: CashSession[]): number {
  const openSession = cashSessions.find((s) => s.status === 'open');
  if (openSession && typeof openSession.openingBalancePkr === 'number') {
    return Math.max(0, openSession.openingBalancePkr);
  }
  return Math.max(0, Number(settings.openingCashPkr) || 0);
}

export function computeCashDrawerSummary(params: {
  orders: OrderRecord[];
  expenses: ExpenseRecord[];
  openingCashPkr: number;
}): CashDrawerSummary {
  const {orders, expenses, openingCashPkr} = params;
  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const cancelledOrdersCount = orders.length - validOrders.length;

  let grossSalesPkr = 0;
  let discountsPkr = 0;
  let deliveryFeesPkr = 0;
  let netSalesPkr = 0;
  let cashSalesPkr = 0;
  let digitalSalesPkr = 0;

  for (const o of validOrders) {
    const total = Number(o.totalPkr) || 0;
    grossSalesPkr += Number(o.subtotalPkr) || 0;
    discountsPkr += Number(o.discountPkr) || 0;
    deliveryFeesPkr += Number(o.deliveryFeePkr) || 0;
    netSalesPkr += total;
    if (isCashPaymentMethod(o.paymentMethod)) {
      cashSalesPkr += total;
    } else {
      digitalSalesPkr += total;
    }
  }

  let cashOutExpensesPkr = 0;
  let totalExpensesPkr = 0;
  for (const exp of expenses) {
    const amt = Number(exp.amountPkr) || 0;
    totalExpensesPkr += amt;
    if (isCashOutExpense(exp)) {
      cashOutExpensesPkr += amt;
    }
  }

  const safeOpening = Math.max(0, Number(openingCashPkr) || 0);
  const expectedCashInDrawerPkr = safeOpening + cashSalesPkr - cashOutExpensesPkr;

  return {
    validOrdersCount: validOrders.length,
    cancelledOrdersCount,
    grossSalesPkr,
    discountsPkr,
    deliveryFeesPkr,
    netSalesPkr,
    cashSalesPkr,
    digitalSalesPkr,
    openingCashPkr: safeOpening,
    cashOutExpensesPkr,
    totalExpensesPkr,
    expectedCashInDrawerPkr,
  };
}

export function buildDailyReportRecord(params: {
  cycleKey: string;
  businessDateLabel: string;
  cycleStartIso: string;
  cycleEndIso: string;
  closingTimeLabel: string;
  orders: OrderRecord[];
  expenses: ExpenseRecord[];
  tables: DiningTable[];
  openingCashPkr: number;
  triggerMode: 'auto_closing' | 'manual_close';
  pdfAutoGenerated: boolean;
  actorEmail: string;
}): DailyReportRecord {
  const {
    cycleKey,
    businessDateLabel,
    cycleStartIso,
    cycleEndIso,
    closingTimeLabel,
    orders,
    expenses,
    tables,
    openingCashPkr,
    triggerMode,
    pdfAutoGenerated,
    actorEmail,
  } = params;

  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const cashSummary = computeCashDrawerSummary({
    orders: validOrders,
    expenses,
    openingCashPkr,
  });

  const cancelledOrdersCount = orders.filter((o) => o.status === 'cancelled').length;
  const dineInGuests = validOrders
    .filter((o) => o.orderType === 'dine_in')
    .reduce((sum, o) => sum + (o.guestCount && o.guestCount > 0 ? o.guestCount : 1), 0);

  const dishMap = new Map<string, {name: string; qty: number; revPkr: number}>();
  for (const o of validOrders) {
    for (const li of o.items) {
      const prev = dishMap.get(li.name) || {name: li.name, qty: 0, revPkr: 0};
      prev.qty += li.quantity;
      prev.revPkr += li.lineTotalPkr;
      dishMap.set(li.name, prev);
    }
  }
  const topDishes = Array.from(dishMap.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 15);

  const tableMap = new Map<
    string,
    {tableLabel: string; floorName: string; guestsCount: number; ordersCount: number; salesPkr: number}
  >();
  for (const tb of tables) {
    tableMap.set(tb.id, {
      tableLabel: `Table ${tb.number}`,
      floorName: tb.floorName || 'Hall',
      guestsCount: 0,
      ordersCount: 0,
      salesPkr: 0,
    });
  }
  for (const o of validOrders) {
    if (o.orderType !== 'dine_in') continue;
    const key = o.tableId || o.tableLabel || 'walkin_table';
    const entry = tableMap.get(key) || {
      tableLabel: o.tableLabel || key,
      floorName: 'Hall',
      guestsCount: 0,
      ordersCount: 0,
      salesPkr: 0,
    };
    entry.ordersCount += 1;
    entry.guestsCount += o.guestCount && o.guestCount > 0 ? o.guestCount : 1;
    entry.salesPkr += o.totalPkr || 0;
    tableMap.set(key, entry);
  }
  const tableBreakdown = Array.from(tableMap.values()).filter((t) => t.ordersCount > 0);

  return {
    id: `daily_rep_${cycleKey.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}`,
    cycleKey,
    businessDateLabel,
    cycleStartIso,
    cycleEndIso,
    closingTimeLabel,
    totalOrders: validOrders.length,
    cancelledOrdersCount,
    dineInGuests,
    grossSalesPkr: cashSummary.grossSalesPkr,
    discountsPkr: cashSummary.discountsPkr,
    deliveryFeesPkr: cashSummary.deliveryFeesPkr,
    netSalesPkr: cashSummary.netSalesPkr,
    cashSalesPkr: cashSummary.cashSalesPkr,
    digitalSalesPkr: cashSummary.digitalSalesPkr,
    openingCashPkr: cashSummary.openingCashPkr,
    cashOutExpensesPkr: cashSummary.cashOutExpensesPkr,
    totalExpensesPkr: cashSummary.totalExpensesPkr,
    expectedCashInDrawerPkr: cashSummary.expectedCashInDrawerPkr,
    topDishes,
    tableBreakdown,
    ordersSnapshot: validOrders.slice(0, 250),
    expensesSnapshot: expenses.slice(0, 200),
    triggerMode,
    pdfAutoGenerated,
    createdAt: new Date().toISOString(),
    actorEmail,
  };
}
