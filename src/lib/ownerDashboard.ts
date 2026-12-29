// Team O: Owner Dashboard hisaab. Sirf asal data, farzi number nahi.
// Jo data maujood nahi, wahan hasData=false aata hai taake screen saaf
// likhe "No data / ڈیٹا نہیں ہے", zero ko sach bana kar na dikhaye.
import type {
  AttendanceRecord,
  ExpenseRecord,
  InventoryItem,
  OrderRecord,
  RiderAssignment,
} from '../types';
import {getKarachiDateKey, toSafeDate} from './format';
import {computeAccurateDailyRevenue} from './revenueAccuracy';

/** Sari sale sirf Owner/Admin ko. Counter, Waiter, Rider, Kitchen ko nahi. */
export function canViewOwnerSales(input: {
  isOwner?: boolean;
  isAuthorizedAdmin?: boolean;
  role?: string | null;
}): boolean {
  if (input.isOwner || input.isAuthorizedAdmin) return true;
  const role = String(input.role || '').trim().toLowerCase();
  return role === 'owner' || role === 'admin' || role === 'superadmin' || role === 'super_admin';
}

export interface OwnerHourSale {
  hourPkt: number;
  collectedPkr: number;
  orders: number;
}
export interface OwnerTopDish {
  name: string;
  quantity: number;
  amountPkr: number;
}
export interface OwnerLateOrder {
  orderNumber: string;
  status: string;
  waitingMinutes: number;
  targetMinutes: number;
  lateByMinutes: number;
}
export interface OwnerRiderWork {
  riderName: string;
  active: number;
  deliveredToday: number;
  codHeldPkr: number;
}
export interface OwnerDashboardSummary {
  todayKey: string;
  yesterdayKey: string;
  todaySalePkr: number;
  todayOrders: number;
  yesterdaySalePkr: number;
  yesterdayOrders: number;
  /** null jab kal ka data hi nahi, farzi feesad nahi banta. */
  changeVsYesterdayPct: number | null;
  hourly: OwnerHourSale[];
  topDishes: OwnerTopDish[];
  lateOrders: OwnerLateOrder[];
  /** Target wala order hi late ginna hai, target na ho to andaza nahi. */
  lateHasTargetData: boolean;
  riderWork: OwnerRiderWork[];
  lowInventory: Array<{name: string; currentStock: number; minThreshold: number; unit: string}>;
  inventoryHasData: boolean;
  todayExpensesPkr: number;
  /** Sale minus kharcha. COGS data na ho to ye munafa nahi, sirf baqi raqam hai. */
  saleMinusExpensesPkr: number;
  attendanceToday: {present: number; late: number; halfDay: number; absent: number; total: number};
  attendanceHasData: boolean;
  repeatCustomersToday: number;
  repeatHasData: boolean;
}

const ACTIVE = new Set(['new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched']);

function karachiHour(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  return h % 24;
}

/** Aik order se asal wasool shuda raqam, ledger pehle, warna paidPkr. */
function collectedEntries(order: OrderRecord): Array<{amountPkr: number; at?: string}> {
  const ledger = (Array.isArray(order.paymentLedger) ? order.paymentLedger : []).filter((e) => {
    const st = String(e.status || '').toLowerCase();
    const act = String(e.action || '').toLowerCase();
    return (
      Number(e.amountPkr || 0) > 0 &&
      !['reversed', 'void', 'failed', 'cancelled', 'refunded'].includes(st) &&
      act !== 'refund' &&
      act !== 'reversal'
    );
  });
  if (ledger.length) {
    return ledger.map((e) => ({amountPkr: Math.max(0, Number(e.amountPkr || 0)), at: e.createdAt}));
  }
  const paid = Math.max(0, Number(order.paidPkr || 0));
  if (paid > 0) return [{amountPkr: paid, at: order.completedAt || order.createdAt}];
  if (String(order.paymentStatus).toLowerCase() === 'paid' && Number(order.totalPkr || 0) > 0) {
    return [{amountPkr: Math.max(0, Number(order.totalPkr) - Number(order.refundedPkr || 0)), at: order.completedAt || order.createdAt}];
  }
  return [];
}

export function computeOwnerDashboard(input: {
  orders: readonly OrderRecord[];
  expenses?: readonly ExpenseRecord[];
  inventoryItems?: readonly InventoryItem[];
  attendance?: readonly AttendanceRecord[];
  riderAssignments?: readonly RiderAssignment[];
  now?: Date;
}): OwnerDashboardSummary {
  const now = input.now || new Date();
  const orders = input.orders.filter((o) => !o.deletedAt);
  const today = computeAccurateDailyRevenue(orders, null, now);
  const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterday = computeAccurateDailyRevenue(orders, null, yesterdayDate);
  const todayKey = getKarachiDateKey(now);
  const yesterdayKey = getKarachiDateKey(yesterdayDate);

  // Ghanta war sale: wasool raqam jis ghante wasool hui, PKT ghanta.
  const hourMap = new Map<number, OwnerHourSale>();
  const dishMap = new Map<string, OwnerTopDish>();
  for (const order of today.dailyOrders) {
    if (String(order.status).toLowerCase() === 'cancelled') continue;
    for (const entry of collectedEntries(order)) {
      const at = toSafeDate(entry.at) || toSafeDate(order.createdAt);
      if (!at || getKarachiDateKey(at) !== todayKey) continue;
      const hour = karachiHour(at);
      const row = hourMap.get(hour) || {hourPkt: hour, collectedPkr: 0, orders: 0};
      row.collectedPkr += entry.amountPkr;
      row.orders += 1;
      hourMap.set(hour, row);
    }
    for (const item of order.items || []) {
      const name = String(item.name || '').trim();
      if (!name) continue;
      const row = dishMap.get(name) || {name, quantity: 0, amountPkr: 0};
      row.quantity += Math.max(0, Number(item.quantity || 0));
      row.amountPkr += Math.max(0, Number(item.lineTotalPkr || 0));
      dishMap.set(name, row);
    }
  }

  // Late order: sirf woh jis ka asal target likha hai.
  const lateOrders: OwnerLateOrder[] = [];
  let lateHasTargetData = false;
  for (const order of orders) {
    if (!ACTIVE.has(String(order.status).toLowerCase())) continue;
    const target = Number(order.preparationTargetMinutes ?? order.prepTargetMinutes);
    if (!Number.isFinite(target) || target <= 0) continue;
    lateHasTargetData = true;
    const start = toSafeDate(order.preparationStartedAt || order.prepStartedAt || order.createdAt);
    if (!start) continue;
    const waiting = Math.floor((now.getTime() - start.getTime()) / 60000);
    if (waiting > target) {
      lateOrders.push({
        orderNumber: String(order.orderNumber || order.id),
        status: String(order.status),
        waitingMinutes: waiting,
        targetMinutes: target,
        lateByMinutes: waiting - target,
      });
    }
  }
  lateOrders.sort((a, b) => b.lateByMinutes - a.lateByMinutes);

  // Rider kaam: aaj delivered, chal raha kaam, paas rakha COD.
  const riderMap = new Map<string, OwnerRiderWork>();
  for (const a of input.riderAssignments || []) {
    const name = String(a.riderName || '').trim() || 'Rider';
    const row = riderMap.get(name) || {riderName: name, active: 0, deliveredToday: 0, codHeldPkr: 0};
    const status = String(a.status || '').toLowerCase();
    if (['assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer'].includes(status)) row.active += 1;
    const deliveredAt = toSafeDate(a.deliveredAt || a.updatedAt);
    if (status === 'delivered' && deliveredAt && getKarachiDateKey(deliveredAt) === todayKey) {
      row.deliveredToday += 1;
    }
    if (['with_rider', 'submitted_by_rider', 'disputed'].includes(String(a.cashHandoverStatus || ''))) {
      row.codHeldPkr += Math.max(0, Number(a.collectedCashPkr ?? a.codDuePkr ?? 0));
    }
    riderMap.set(name, row);
  }

  const inventory = input.inventoryItems || [];
  const lowInventory = inventory
    .filter((i) => Number(i.minThreshold) > 0 && Number(i.currentStock) <= Number(i.minThreshold))
    .map((i) => ({
      name: i.name,
      currentStock: Number(i.currentStock || 0),
      minThreshold: Number(i.minThreshold || 0),
      unit: i.unit || '',
    }))
    .sort((a, b) => a.currentStock - b.currentStock);

  const todayExpensesPkr = (input.expenses || [])
    .filter((e) => (e.dateKey || getKarachiDateKey(e.createdAt)) === todayKey)
    .reduce((sum, e) => sum + Math.max(0, Number(e.amountPkr || 0)), 0);

  const attendanceTodayRows = (input.attendance || []).filter((a) => a.dateKey === todayKey);
  const attendanceToday = {
    present: attendanceTodayRows.filter((a) => a.status === 'present').length,
    late: attendanceTodayRows.filter((a) => a.status === 'late').length,
    halfDay: attendanceTodayRows.filter((a) => a.status === 'half_day').length,
    absent: attendanceTodayRows.filter((a) => a.status === 'absent').length,
    total: attendanceTodayRows.length,
  };

  // Dobara aaya customer: aaj ka customer jis ka pehle din bhi order tha.
  // Pehchan phone ya customerId se, naam se nahi (naam do logon ka aik ho sakta hai).
  const keyOf = (o: OrderRecord) =>
    String(o.customerPhone || '').replace(/\D/g, '') || String(o.customerId || o.customerUid || '').trim();
  const seenBefore = new Set<string>();
  for (const o of orders) {
    if (String(o.status).toLowerCase() === 'cancelled') continue;
    const created = toSafeDate(o.createdAt);
    const key = keyOf(o);
    if (key && created && getKarachiDateKey(created) < todayKey) seenBefore.add(key);
  }
  const repeatKeys = new Set<string>();
  let repeatHasData = false;
  for (const o of today.dailyOrders) {
    if (String(o.status).toLowerCase() === 'cancelled') continue;
    const key = keyOf(o);
    if (!key) continue;
    repeatHasData = true;
    if (seenBefore.has(key)) repeatKeys.add(key);
  }

  return {
    todayKey,
    yesterdayKey,
    todaySalePkr: today.verifiedRevenuePkr,
    todayOrders: today.validOrdersCount,
    yesterdaySalePkr: yesterday.verifiedRevenuePkr,
    yesterdayOrders: yesterday.validOrdersCount,
    changeVsYesterdayPct:
      yesterday.verifiedRevenuePkr > 0
        ? Math.round(((today.verifiedRevenuePkr - yesterday.verifiedRevenuePkr) / yesterday.verifiedRevenuePkr) * 1000) / 10
        : null,
    hourly: [...hourMap.values()].sort((a, b) => a.hourPkt - b.hourPkt),
    topDishes: [...dishMap.values()].sort((a, b) => b.quantity - a.quantity || b.amountPkr - a.amountPkr).slice(0, 5),
    lateOrders,
    lateHasTargetData,
    riderWork: [...riderMap.values()].sort((a, b) => b.deliveredToday - a.deliveredToday || b.active - a.active),
    lowInventory,
    inventoryHasData: inventory.length > 0,
    todayExpensesPkr,
    saleMinusExpensesPkr: today.verifiedRevenuePkr - todayExpensesPkr,
    attendanceToday,
    attendanceHasData: attendanceTodayRows.length > 0,
    repeatCustomersToday: repeatKeys.size,
    repeatHasData,
  };
}
