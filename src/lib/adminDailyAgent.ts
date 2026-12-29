import type {InventoryItem, OrderRecord} from '../types';
import {getKarachiDateKey} from './format';

// Admin daily sawal: jawab sirf asal local data se, Gemini ko kuch nahi jata.
// Sale aur inventory record sirf verified owner Admin ko milta hai.

export type AdminDailyQuestionKind =
  | 'today_sale'
  | 'late_orders'
  | 'fast_orders'
  | 'inventory'
  | 'shopping_list'
  | 'daily_summary';

export interface AdminDailyAnswer {
  kind: AdminDailyQuestionKind;
  allowed: boolean;
  text: string;
}

const ADMIN_ROLES = new Set(['owner', 'admin', 'super_admin']);

export function isAdminDailyAllowed(role: string, isOwner: boolean): boolean {
  const norm = String(role || '').toLowerCase().trim();
  return Boolean(isOwner) && ADMIN_ROLES.has(norm);
}

const ACTION_COMMAND =
  /\b(add|save|minus|ghatao|ghata|kam\s*kar|train|seekho|seekh|sikhao|delete|settle|hatao|hatado|pdf)\b|ایڈ|حذف/i;

export function detectAdminDailyQuestion(prompt: string): AdminDailyQuestionKind | null {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  // Recipe train, inventory add, minus, delete, pdf wale hukum daily sawal nahi,
  // woh apne flow ko jayenge.
  if (ACTION_COMMAND.test(lower)) return null;

  const shopping =
    /\b(lani|laani|lanay|laana|kharidna|kharid|mangwana|mangwao|shopping\s*list|purchase\s*list|low\s*stock|kam\s*stock|what\s+should\s+i\s+buy|what\s+to\s+buy)\b/.test(lower) ||
    /لانی|خریدنا|کم اسٹاک/.test(raw);
  if (shopping) return 'shopping_list';

  const inventory =
    /\b(inventory|stock)\b/.test(lower) ||
    /\bkya\s+para\s+hai\b/.test(lower) ||
    /انوینٹری|اسٹاک/.test(raw);
  if (inventory) return 'inventory';

  const late =
    /\b(late|der\s+se|der\s+wala|slow|zyada\s+waqt|sab\s+se\s+der)\b/.test(lower) ||
    /دیر سے|لیٹ/.test(raw);
  if (late && /\b(order|orders|khana|tayyar|tayar|bana|banay|aaj)\b/.test(lower)) {
    return 'late_orders';
  }

  const fast =
    /\b(jaldi\s+bana|jaldi\s+tayyar|jaldi\s+tayar|sab\s+se\s+jaldi|fastest|kam\s+waqt)\b/.test(lower) ||
    /جلدی بنا|جلدی تیار/.test(raw);
  if (fast) return 'fast_orders';

  if (
    /\b(aaj\s+ka\s+hisaab|aaj\s+ki\s+report|daily\s+report|roz\s+ka\s+hisaab|aaj\s+ka\s+summary)\b/.test(lower)
  ) {
    return 'daily_summary';
  }

  const sale =
    /\b(sale|sales|bikri|kamai)\b/.test(lower) ||
    /سیل|بکری/.test(raw);
  if (sale) return 'today_sale';

  return null;
}

function fmtRs(value: number): string {
  const rounded = Math.round(value);
  return `Rs ${rounded.toLocaleString('en-US')}`;
}

function fmtQty(value: number): string {
  if (!Number.isFinite(value)) return '?';
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function fmtMinutes(minutes: number): string {
  if (minutes < 1) {
    const seconds = Math.max(0, Math.round(minutes * 60));
    return `1 minute se kam (${seconds} second)`;
  }
  const rounded = Math.round(minutes * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} minute`;
}

function isCountableOrder(order: OrderRecord): boolean {
  const status = String(order.status || '').toLowerCase();
  return !order.deletedAt && status !== 'cancelled' && status !== 'rejected';
}

function todayOrders(orders: OrderRecord[], todayKey: string): OrderRecord[] {
  return (orders || []).filter(
    (o) => isCountableOrder(o) && getKarachiDateKey(o.createdAt ?? '') === todayKey,
  );
}

export interface TodaySaleSummary {
  orderCount: number;
  cancelledCount: number;
  grossPkr: number;
  refundedPkr: number;
  netPkr: number;
  paidPkr: number;
  remainingPkr: number;
  completedCount: number;
  runningCount: number;
}

export function computeTodaySale(orders: OrderRecord[], todayKey: string): TodaySaleSummary {
  const allToday = (orders || []).filter(
    (o) => !o.deletedAt && getKarachiDateKey(o.createdAt ?? '') === todayKey,
  );
  const counted = allToday.filter((o) => isCountableOrder(o));
  const grossPkr = counted.reduce((s, o) => s + Math.max(0, Number(o.totalPkr) || 0), 0);
  const refundedPkr = counted.reduce((s, o) => s + Math.max(0, Number(o.refundedPkr) || 0), 0);
  const paidPkr = counted.reduce((s, o) => s + Math.max(0, Number(o.paidPkr) || 0), 0);
  const remainingPkr = counted.reduce((s, o) => {
    if (typeof o.remainingBalancePkr === 'number' && Number.isFinite(o.remainingBalancePkr)) {
      return s + Math.max(0, o.remainingBalancePkr);
    }
    return s + Math.max(0, (Number(o.totalPkr) || 0) - (Number(o.paidPkr) || 0));
  }, 0);
  return {
    orderCount: counted.length,
    cancelledCount: allToday.length - counted.length,
    grossPkr,
    refundedPkr,
    netPkr: grossPkr - refundedPkr,
    paidPkr,
    remainingPkr,
    completedCount: counted.filter((o) => o.status === 'completed' || o.status === 'delivered').length,
    runningCount: counted.filter(
      (o) => !['completed', 'delivered'].includes(o.status),
    ).length,
  };
}

function saleText(orders: OrderRecord[], todayKey: string): string {
  const s = computeTodaySale(orders, todayKey);
  if (s.orderCount === 0) {
    return `Aaj (${todayKey}) data mein koi order nahi hai, is liye aaj ki sale ${fmtRs(0)} hai. Ye asal record se hai, andaza nahi.`;
  }
  const lines = [
    `Aaj (${todayKey}) ki sale: ${fmtRs(s.netPkr)}`,
    `Kul order: ${s.orderCount} (mukammal ${s.completedCount}, chal rahe ${s.runningCount})`,
    `Paid: ${fmtRs(s.paidPkr)}, baqi lena: ${fmtRs(s.remainingPkr)}`,
  ];
  if (s.refundedPkr > 0) {
    lines.push(`Kul bill ${fmtRs(s.grossPkr)} tha, refund ${fmtRs(s.refundedPkr)} ghata kar net sale upar wali hai.`);
  }
  if (s.cancelledCount > 0) {
    lines.push(`Cancel/reject order ${s.cancelledCount} sale mein shamil nahi kiye.`);
  }
  lines.push('Ye hisaab aaj ke asal order record se hai, cancel order shamil nahi.');
  return lines.join('\n');
}

export interface OrderTimingRow {
  orderNumber: string;
  tableLabel?: string;
  minutes: number;
  basis: 'ready' | 'completed';
  targetMinutes?: number;
  lateByMinutes?: number;
}

export interface OrderTimings {
  rows: OrderTimingRow[];
  missingTimeCount: number;
  waiting: Array<{orderNumber: string; tableLabel?: string; waitingMinutes: number; targetMinutes?: number}>;
}

function orderTargetMinutes(order: OrderRecord): number | undefined {
  const target = Number(order.preparationTargetMinutes ?? order.prepTargetMinutes);
  return Number.isFinite(target) && target > 0 ? target : undefined;
}

export function computeOrderTimings(
  orders: OrderRecord[],
  todayKey: string,
  now: Date = new Date(),
): OrderTimings {
  const counted = todayOrders(orders, todayKey);
  const rows: OrderTimingRow[] = [];
  const waiting: OrderTimings['waiting'] = [];
  let missingTimeCount = 0;

  for (const order of counted) {
    const createdMs = Date.parse(order.createdAt || '');
    if (!Number.isFinite(createdMs)) {
      missingTimeCount += 1;
      continue;
    }
    const endRaw = order.readyAt || order.completedAt;
    const endMs = endRaw ? Date.parse(endRaw) : NaN;
    const targetMinutes = orderTargetMinutes(order);
    if (Number.isFinite(endMs) && endMs >= createdMs) {
      const minutes = (endMs - createdMs) / 60_000;
      rows.push({
        orderNumber: order.orderNumber,
        tableLabel: order.tableLabel,
        minutes,
        basis: order.readyAt ? 'ready' : 'completed',
        targetMinutes,
        lateByMinutes:
          targetMinutes !== undefined && minutes > targetMinutes
            ? minutes - targetMinutes
            : undefined,
      });
    } else if (['new', 'pending', 'accepted', 'preparing'].includes(order.status)) {
      const waitingMinutes = (now.getTime() - createdMs) / 60_000;
      if (waitingMinutes >= 0) {
        waiting.push({
          orderNumber: order.orderNumber,
          tableLabel: order.tableLabel,
          waitingMinutes,
          targetMinutes,
        });
      }
    } else {
      // Ready/delivered/completed hai lekin ready ya completed time record nahi.
      missingTimeCount += 1;
    }
  }

  rows.sort((a, b) => b.minutes - a.minutes);
  waiting.sort((a, b) => b.waitingMinutes - a.waitingMinutes);
  return {rows, missingTimeCount, waiting};
}

function timingLine(row: OrderTimingRow): string {
  const table = row.tableLabel ? ` (${row.tableLabel})` : '';
  const basis = row.basis === 'ready' ? 'ready honay tak' : 'complete honay tak';
  const target =
    row.targetMinutes !== undefined
      ? `, target ${fmtMinutes(row.targetMinutes)} tha${
          row.lateByMinutes !== undefined ? `, ${fmtMinutes(row.lateByMinutes)} late` : ', late nahi'
        }`
      : ', is order ka target time set nahi tha';
  return `- Order #${row.orderNumber}${table}: ${fmtMinutes(row.minutes)} ${basis}${target}`;
}

function lateText(orders: OrderRecord[], todayKey: string, now: Date): string {
  const {rows, missingTimeCount, waiting} = computeOrderTimings(orders, todayKey, now);
  const lines: string[] = [];
  const lateRows = rows.filter((r) => r.lateByMinutes !== undefined);
  if (lateRows.length > 0) {
    lines.push(`Aaj target se late honay walay order ${lateRows.length} hain:`);
    lines.push(...lateRows.slice(0, 5).map(timingLine));
    if (lateRows.length > 5) lines.push(`... aur ${lateRows.length - 5} late order hain.`);
  } else if (rows.length > 0) {
    const withTarget = rows.filter((r) => r.targetMinutes !== undefined);
    if (withTarget.length > 0) {
      lines.push('Aaj jin order ka target time set tha, un mein koi late nahi hua.');
    }
    lines.push('Sab se zyada waqt lene walay order ye hain (asal createdAt se ready/complete time tak):');
    lines.push(...rows.slice(0, 5).map(timingLine));
    if (rows.some((r) => r.targetMinutes === undefined)) {
      lines.push('Jin order ka target time set nahi, unhein pakka late nahi kaha, sirf asal minute diye hain. Andaza nahi lagaya.');
    }
  } else {
    lines.push('Aaj kisi order ka ready ya complete time record mein nahi mila, is liye late ka hisaab nahi lag sakta. Andaza nahi lagaya.');
  }
  if (waiting.length > 0) {
    lines.push('Abhi chal rahe order, intezaar ka waqt:');
    for (const w of waiting.slice(0, 5)) {
      const table = w.tableLabel ? ` (${w.tableLabel})` : '';
      const target =
        w.targetMinutes !== undefined
          ? `, target ${fmtMinutes(w.targetMinutes)}${w.waitingMinutes > w.targetMinutes ? ', target guzar gaya hai' : ''}`
          : '';
      lines.push(`- Order #${w.orderNumber}${table}: ${fmtMinutes(w.waitingMinutes)} se chal raha hai${target}`);
    }
  }
  if (missingTimeCount > 0) {
    lines.push(`${missingTimeCount} order ka waqt record saaf nahi tha, un ka hisaab shamil nahi kiya.`);
  }
  return lines.join('\n');
}

function fastText(orders: OrderRecord[], todayKey: string, now: Date): string {
  const {rows, missingTimeCount} = computeOrderTimings(orders, todayKey, now);
  if (rows.length === 0) {
    return 'Aaj kisi order ka ready ya complete time record mein nahi mila, is liye jaldi banne wala order nahi bata sakta. Andaza nahi lagaya.';
  }
  const fastest = [...rows].sort((a, b) => a.minutes - b.minutes).slice(0, 5);
  const lines = [
    'Aaj sab se jaldi banne walay order (asal createdAt se ready/complete time tak):',
    ...fastest.map(timingLine),
  ];
  if (missingTimeCount > 0) {
    lines.push(`${missingTimeCount} order ka waqt record saaf nahi tha, un ka hisaab shamil nahi kiya.`);
  }
  return lines.join('\n');
}

interface StockRow {
  item: InventoryItem;
  stock: number;
  threshold: number | null;
  low: boolean;
}

function stockRows(inventoryItems: InventoryItem[]): {rows: StockRow[]; invalid: InventoryItem[]} {
  const rows: StockRow[] = [];
  const invalid: InventoryItem[] = [];
  for (const item of inventoryItems || []) {
    const stock = Number(item.currentStock);
    if (!Number.isFinite(stock)) {
      invalid.push(item);
      continue;
    }
    const rawThreshold = (item as {minThreshold?: unknown}).minThreshold;
    const threshold =
      typeof rawThreshold === 'number' && Number.isFinite(rawThreshold) && rawThreshold >= 0
        ? rawThreshold
        : null;
    rows.push({item, stock, threshold, low: threshold !== null && stock <= threshold});
  }
  rows.sort((a, b) => Number(b.low) - Number(a.low) || a.stock - b.stock);
  return {rows, invalid};
}

function inventoryText(inventoryItems: InventoryItem[]): string {
  const {rows, invalid} = stockRows(inventoryItems);
  if (rows.length === 0 && invalid.length === 0) {
    return 'Inventory record mein koi item nahi hai. Pehle inventory mein item add karo, phir asal stock bata sakunga.';
  }
  const lowCount = rows.filter((r) => r.low).length;
  const lines = [`Inventory mein kul ${rows.length + invalid.length} item hain, kam stock walay ${lowCount} hain:`];
  for (const row of rows.slice(0, 40)) {
    const unit = row.item.unit || 'unit';
    const threshold =
      row.threshold === null
        ? 'threshold set nahi'
        : `kam stock had ${fmtQty(row.threshold)} ${unit}`;
    const mark = row.low ? ' [KAM STOCK, lana hai]' : '';
    const negative = row.stock < 0 ? ' [stock minus mein hai, record check karo]' : '';
    lines.push(`- ${row.item.name}: ${fmtQty(row.stock)} ${unit} (${threshold})${mark}${negative}`);
  }
  if (rows.length > 40) lines.push(`... aur ${rows.length - 40} item inventory screen par hain.`);
  for (const item of invalid) {
    lines.push(`- ${item.name}: stock record saaf nahi hai, number nahi bata sakta.`);
  }
  return lines.join('\n');
}

export interface ShoppingRow {
  name: string;
  unit: string;
  stock: number;
  threshold: number;
  shortageToThreshold: number;
}

export function computeShoppingList(inventoryItems: InventoryItem[]): {
  rows: ShoppingRow[];
  noThresholdNames: string[];
  invalidNames: string[];
} {
  const {rows, invalid} = stockRows(inventoryItems);
  const shopping = rows
    .filter((r) => r.low && r.threshold !== null)
    .map((r) => ({
      name: r.item.name,
      unit: r.item.unit || 'unit',
      stock: r.stock,
      threshold: r.threshold as number,
      shortageToThreshold: Math.max(0, (r.threshold as number) - r.stock),
    }))
    .sort((a, b) => b.shortageToThreshold - a.shortageToThreshold);
  return {
    rows: shopping,
    noThresholdNames: rows.filter((r) => r.threshold === null).map((r) => r.item.name),
    invalidNames: invalid.map((i) => i.name),
  };
}

function shoppingText(inventoryItems: InventoryItem[]): string {
  const {rows, noThresholdNames, invalidNames} = computeShoppingList(inventoryItems);
  const lines: string[] = [];
  if (rows.length === 0) {
    lines.push('Aaj lani wali list khali hai: jin item ka kam stock threshold set hai, un mein koi threshold par ya us se neeche nahi hai.');
  } else {
    lines.push(`Aaj ye cheezen lani hain, kam stock threshold se hisaab karke (${rows.length} item):`);
    for (const row of rows) {
      if (row.shortageToThreshold > 0) {
        lines.push(
          `- ${row.name}: abhi ${fmtQty(row.stock)} ${row.unit} hai, had ${fmtQty(row.threshold)} ${row.unit} hai, had tak pohnchne ke liye kam se kam ${fmtQty(row.shortageToThreshold)} ${row.unit} aur lao.`,
        );
      } else {
        lines.push(
          `- ${row.name}: abhi ${fmtQty(row.stock)} ${row.unit} hai, bilkul had ${fmtQty(row.threshold)} ${row.unit} par hai, aaj la lo. Kitna lana hai ye data se tay nahi hota, andaza nahi lagaya.`,
        );
      }
    }
  }
  if (noThresholdNames.length > 0) {
    lines.push(
      `In item ka kam stock threshold set nahi hai, is liye andazay se list mein nahi dalay: ${noThresholdNames.join(', ')}. In ka threshold set kar do to list pakki ho jayegi.`,
    );
  }
  if (invalidNames.length > 0) {
    lines.push(`In item ka stock record saaf nahi hai, pehle theek karo: ${invalidNames.join(', ')}.`);
  }
  return lines.join('\n');
}

function summaryText(
  orders: OrderRecord[],
  inventoryItems: InventoryItem[],
  todayKey: string,
  now: Date,
): string {
  const sale = computeTodaySale(orders, todayKey);
  const {rows, waiting} = computeOrderTimings(orders, todayKey, now);
  const lateCount = rows.filter((r) => r.lateByMinutes !== undefined).length;
  const fastest = rows.length
    ? [...rows].sort((a, b) => a.minutes - b.minutes)[0]
    : undefined;
  const shopping = computeShoppingList(inventoryItems);
  const lines = [
    `Aaj (${todayKey}) ka hisaab, asal record se:`,
    `- Sale: ${fmtRs(sale.netPkr)}, kul order ${sale.orderCount}, paid ${fmtRs(sale.paidPkr)}, baqi ${fmtRs(sale.remainingPkr)}`,
    lateCount > 0
      ? `- Target se late order: ${lateCount}`
      : '- Target se late order: koi nahi, ya target set nahi tha (tafseel ke liye poochho: kaun sa order late hua)',
    fastest
      ? `- Sab se jaldi bana: Order #${fastest.orderNumber}, ${fmtMinutes(fastest.minutes)}`
      : '- Jaldi banne ka hisaab: ready time record nahi mila',
    waiting.length > 0
      ? `- Abhi chal rahe order: ${waiting.length}, sab se purana Order #${waiting[0].orderNumber} ${fmtMinutes(waiting[0].waitingMinutes)} se`
      : '- Abhi chal raha order: koi nahi',
    shopping.rows.length > 0
      ? `- Aaj lani wali cheezen: ${shopping.rows.map((r) => r.name).join(', ')}`
      : '- Aaj lani wali cheezen: kam stock list khali hai',
  ];
  if (shopping.noThresholdNames.length > 0) {
    lines.push(`- Threshold set nahi: ${shopping.noThresholdNames.join(', ')}`);
  }
  return lines.join('\n');
}

export function answerAdminDailyQuestion(params: {
  prompt: string;
  role: string;
  isOwner: boolean;
  orders: OrderRecord[];
  inventoryItems: InventoryItem[];
  todayKey: string;
  now?: Date;
}): AdminDailyAnswer | null {
  const kind = detectAdminDailyQuestion(params.prompt);
  if (!kind) return null;
  if (!isAdminDailyAllowed(params.role, params.isOwner)) {
    return {
      kind,
      allowed: false,
      text: 'Ye jawab sirf Admin ke liye hai. Sale aur inventory ka record Counter, Waiter, Kitchen ya Rider ko nahi milta.',
    };
  }
  const now = params.now ?? new Date();
  const text =
    kind === 'today_sale'
      ? saleText(params.orders, params.todayKey)
      : kind === 'late_orders'
        ? lateText(params.orders, params.todayKey, now)
        : kind === 'fast_orders'
          ? fastText(params.orders, params.todayKey, now)
          : kind === 'inventory'
            ? inventoryText(params.inventoryItems)
            : kind === 'shopping_list'
              ? shoppingText(params.inventoryItems)
              : summaryText(params.orders, params.inventoryItems, params.todayKey, now);
  return {kind, allowed: true, text};
}
