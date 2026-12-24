import type {
  CashSession,
  CustomSaleCategory,
  CustomSalePaymentMethod,
  CustomSaleRecord,
  ExpenseRecord,
  OrderRecord,
  RestaurantSettings,
} from '../types';
import {getKarachiDateKey} from './format';

export const CUSTOM_SALE_CATEGORIES: readonly CustomSaleCategory[] = [
  'Opening Balance / Day Start',
  'Manual Sale',
  'Cash Top-Up',
  'Catering / Bulk Order',
  'Other Income',
];

export const CUSTOM_SALE_PAYMENT_METHODS: readonly CustomSalePaymentMethod[] = [
  'Cash',
  'JazzCash',
  'EasyPaisa',
  'Card / Bank',
];

export const MAX_CUSTOM_SALE_AMOUNT_PKR = 50_000_000;
export const MAX_OPENING_CASH_PKR = 50_000_000;

export function isCustomSaleCashMethod(paymentMethod?: string | null): boolean {
  const m = String(paymentMethod || 'Cash').trim().toLowerCase();
  if (!m) return true;
  return m === 'cash' || m === 'cod' || m === 'cash on delivery';
}

export function isDrawerCashExpense(exp: ExpenseRecord): boolean {
  const src = String(exp.paymentSource || 'Cash Drawer').trim().toLowerCase();
  return !src || src.includes('cash') || src.includes('drawer') || src.includes('daraj');
}

export function resolveEffectiveOpeningCashPkr(
  settings: Pick<RestaurantSettings, 'openingCashPkr'>,
  cashSessions: readonly CashSession[],
): number {
  const openSession = cashSessions.find((s) => s.status === 'open');
  if (openSession && typeof openSession.openingBalancePkr === 'number' && Number.isFinite(openSession.openingBalancePkr)) {
    return Math.max(0, Math.round(openSession.openingBalancePkr));
  }
  const fallback = Number(settings.openingCashPkr);
  return Number.isFinite(fallback) ? Math.max(0, Math.round(fallback)) : 0;
}

export interface CustomSaleValidationInput {
  title: string;
  amount: number | string;
  paymentMethod: CustomSalePaymentMethod;
  category: CustomSaleCategory;
  dateKey?: string;
  notes?: string;
}

export interface CustomSaleValidationResult {
  ok: boolean;
  error?: string;
  sanitized?: {
    title: string;
    amountPkr: number;
    paymentMethod: CustomSalePaymentMethod;
    category: CustomSaleCategory;
    dateKey: string;
    notes?: string;
  };
}

export function validateCustomSaleInput(
  input: CustomSaleValidationInput,
  fallbackDateKey: string = getKarachiDateKey(),
): CustomSaleValidationResult {
  const title = String(input.title || '').trim().slice(0, 120);
  if (!title) {
    return {ok: false, error: 'Enter a description or title for the custom sale.'};
  }

  const parsedAmount = Number(input.amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return {ok: false, error: 'Enter a valid PKR amount greater than 0.'};
  }
  if (parsedAmount > MAX_CUSTOM_SALE_AMOUNT_PKR) {
    return {
      ok: false,
      error: `Amount cannot exceed Rs ${MAX_CUSTOM_SALE_AMOUNT_PKR.toLocaleString('en-PK')}.`,
    };
  }

  const paymentMethod: CustomSalePaymentMethod = CUSTOM_SALE_PAYMENT_METHODS.includes(input.paymentMethod)
    ? input.paymentMethod
    : 'Cash';
  const category: CustomSaleCategory = CUSTOM_SALE_CATEGORIES.includes(input.category)
    ? input.category
    : 'Manual Sale';

  const rawDate = String(input.dateKey || '').trim();
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : fallbackDateKey;
  const trimmedNotes = String(input.notes || '').trim().slice(0, 300);

  return {
    ok: true,
    sanitized: {
      title,
      amountPkr: Math.round(parsedAmount),
      paymentMethod,
      category,
      dateKey,
      ...(trimmedNotes ? {notes: trimmedNotes} : {}),
    },
  };
}

export function validateOpeningCashInput(raw: number | string): {
  ok: boolean;
  error?: string;
  amountPkr?: number;
} {
  const str = String(raw ?? '').trim();
  if (str === '') {
    return {ok: false, error: 'Enter the opening cash amount in PKR.'};
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) {
    return {ok: false, error: 'Opening cash must be 0 or a positive PKR amount.'};
  }
  if (num > MAX_OPENING_CASH_PKR) {
    return {
      ok: false,
      error: `Opening cash cannot exceed Rs ${MAX_OPENING_CASH_PKR.toLocaleString('en-PK')}.`,
    };
  }
  return {ok: true, amountPkr: Math.round(num)};
}

export function filterCustomSalesByDate(
  customSales: readonly CustomSaleRecord[],
  dateKey: string,
): CustomSaleRecord[] {
  return customSales
    .filter((s) => {
      const key = s.dateKey || getKarachiDateKey(s.createdAt);
      return key === dateKey;
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export function sumCustomSales(customSales: readonly CustomSaleRecord[]): {
  cashPkr: number;
  digitalPkr: number;
  totalPkr: number;
  count: number;
} {
  let cashPkr = 0;
  let digitalPkr = 0;
  for (const s of customSales) {
    const amt = Math.max(0, Number(s.amountPkr) || 0);
    if (isCustomSaleCashMethod(s.paymentMethod)) {
      cashPkr += amt;
    } else {
      digitalPkr += amt;
    }
  }
  return {
    cashPkr: Math.round(cashPkr),
    digitalPkr: Math.round(digitalPkr),
    totalPkr: Math.round(cashPkr + digitalPkr),
    count: customSales.length,
  };
}

export interface MoneyDrawerBreakdown {
  dateKey: string;
  openingCashPkr: number;
  orderCashSalesPkr: number;
  orderDigitalSalesPkr: number;
  orderTotalSalesPkr: number;
  orderCount: number;
  customCashSalesPkr: number;
  customDigitalSalesPkr: number;
  customTotalSalesPkr: number;
  customSalesCount: number;
  totalCashSalesPkr: number;
  totalDigitalSalesPkr: number;
  totalSalesPkr: number;
  drawerExpensesPkr: number;
  totalExpensesPkr: number;
  /** Physical cash expected inside the drawer (Daraj): Opening + Cash Orders + Cash Custom Sales - Drawer Expenses. */
  cashInDrawerPkr: number;
  /** Total money across drawer cash + all digital sales for the day. */
  totalMoneyAllPkr: number;
  dayCustomSales: CustomSaleRecord[];
}

export function computeOrderCollectedPkrForDrawer(order: OrderRecord): number {
  const payStatus = String(order.paymentStatus || '').toLowerCase();
  const total = Math.max(0, Number(order.totalPkr) || 0);
  const refunded = Math.max(0, Number(order.refundedPkr) || 0);
  const paid = Math.max(0, Number(order.paidPkr) || 0);

  if (paid > 0) {
    return Math.max(0, paid - refunded);
  }
  if (payStatus === 'paid' && total > 0) {
    return Math.max(0, total - refunded);
  }
  // Unpaid or pending verification orders are not counted as collected drawer cash
  return 0;
}

export function computeMoneyDrawerBreakdown(params: {
  dateKey: string;
  orders: readonly OrderRecord[];
  customSales: readonly CustomSaleRecord[];
  expenses: readonly ExpenseRecord[];
  openingCashPkr: number;
}): MoneyDrawerBreakdown {
  const {dateKey, orders, customSales, expenses, openingCashPkr} = params;

  const safeOpening = Number.isFinite(openingCashPkr) ? Math.max(0, Math.round(openingCashPkr)) : 0;

  // Regular orders collected on this Karachi business date (exclude cancelled & deleted)
  let orderCashSalesPkr = 0;
  let orderDigitalSalesPkr = 0;
  let orderCount = 0;

  for (const o of orders) {
    if (o.deletedAt) continue;
    if (String(o.status || '').toLowerCase() === 'cancelled') continue;
    const oDateKey = getKarachiDateKey(o.createdAt);
    if (oDateKey !== dateKey) continue;
    orderCount += 1;

    const collected = computeOrderCollectedPkrForDrawer(o);
    if (collected <= 0) continue;
    if (isCustomSaleCashMethod(o.paymentMethod)) {
      orderCashSalesPkr += collected;
    } else {
      orderDigitalSalesPkr += collected;
    }
  }

  const dayCustomSales = filterCustomSalesByDate(customSales, dateKey);
  const customTotals = sumCustomSales(dayCustomSales);

  let drawerExpensesPkr = 0;
  let totalExpensesPkr = 0;
  for (const exp of expenses) {
    const eKey = exp.dateKey || getKarachiDateKey(exp.createdAt);
    if (eKey !== dateKey) continue;
    const amt = Math.max(0, Number(exp.amountPkr) || 0);
    totalExpensesPkr += amt;
    if (isDrawerCashExpense(exp)) {
      drawerExpensesPkr += amt;
    }
  }

  const orderTotalSalesPkr = Math.round(orderCashSalesPkr + orderDigitalSalesPkr);
  const totalCashSalesPkr = Math.round(orderCashSalesPkr + customTotals.cashPkr);
  const totalDigitalSalesPkr = Math.round(orderDigitalSalesPkr + customTotals.digitalPkr);
  const totalSalesPkr = Math.round(orderTotalSalesPkr + customTotals.totalPkr);
  const roundedDrawerExpenses = Math.round(drawerExpensesPkr);
  const cashInDrawerPkr = Math.round(safeOpening + totalCashSalesPkr - roundedDrawerExpenses);
  const totalMoneyAllPkr = Math.round(cashInDrawerPkr + totalDigitalSalesPkr);

  return {
    dateKey,
    openingCashPkr: safeOpening,
    orderCashSalesPkr: Math.round(orderCashSalesPkr),
    orderDigitalSalesPkr: Math.round(orderDigitalSalesPkr),
    orderTotalSalesPkr,
    orderCount,
    customCashSalesPkr: customTotals.cashPkr,
    customDigitalSalesPkr: customTotals.digitalPkr,
    customTotalSalesPkr: customTotals.totalPkr,
    customSalesCount: customTotals.count,
    totalCashSalesPkr,
    totalDigitalSalesPkr,
    totalSalesPkr,
    drawerExpensesPkr: roundedDrawerExpenses,
    totalExpensesPkr: Math.round(totalExpensesPkr),
    cashInDrawerPkr,
    totalMoneyAllPkr,
    dayCustomSales,
  };
}
