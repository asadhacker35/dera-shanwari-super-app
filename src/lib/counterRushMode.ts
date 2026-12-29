// Team O: Counter rush mode + ghalti wapas (undo) + bill dobara sirf revised.
// Rush mode sirf button bare karta hai, order ka tareeqa nahi badalta.
import type {OrderLineItem} from '../types';

export const COUNTER_RUSH_STORAGE_KEY = 'dera_counter_rush_v1';

export function readCounterRushMode(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    return store?.getItem(COUNTER_RUSH_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveCounterRushMode(
  on: boolean,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(COUNTER_RUSH_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // Choice yaad na rahe to bhi Counter ka kaam nahi rukta.
  }
}

/** Cart ki purani haalat mehfooz karo, had ke andar, dohra snapshot nahi. */
export function pushCartHistory(
  history: readonly OrderLineItem[][],
  cart: readonly OrderLineItem[],
  limit = 20,
): OrderLineItem[][] {
  const snapshot = cart.map((line) => ({...line}));
  const last = history[history.length - 1];
  if (last && JSON.stringify(last) === JSON.stringify(snapshot)) return [...history];
  return [...history, snapshot].slice(-Math.max(1, limit));
}

/** Aakhri ghalti wapas. History khaali ho to null, farzi undo nahi. */
export function undoCart(
  history: readonly OrderLineItem[][],
): {cart: OrderLineItem[]; history: OrderLineItem[][]} | null {
  if (!history.length) return null;
  const cart = history[history.length - 1].map((line) => ({...line}));
  return {cart, history: history.slice(0, -1)};
}

/**
 * Bill dobara sirf tab jab order badla ho (revised) ya pehle print hi na hua ho.
 * Wahi revision dobara print karna duplicate bill hai, woh band hai.
 * Kagaz na nikla ho to woh print pending / confirm wala raasta hai, ye nahi.
 */
export function canPrintBillRevision(input: {
  orderRevision?: number | null;
  customerPrintedRevision?: number | null;
}): {allowed: boolean; revised: boolean; reason: 'never_printed' | 'revised' | 'same_revision'} {
  const printed = input.customerPrintedRevision;
  if (printed === undefined || printed === null) {
    return {allowed: true, revised: false, reason: 'never_printed'};
  }
  const current = Number(input.orderRevision || 0);
  if (current > Number(printed)) return {allowed: true, revised: true, reason: 'revised'};
  return {allowed: false, revised: false, reason: 'same_revision'};
}
