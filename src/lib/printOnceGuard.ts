export type CounterSlipType = 'kitchen' | 'bill';

const PRINT_ONCE_STORAGE_KEY = 'dera_counter_printed_once_v1';
const MAX_STORED_KEYS = 800;

export interface PrintOnceTarget {
  orderId: string;
  slipType: CounterSlipType;
  orderRevision?: number | null;
  addOnId?: string | null;
}

export function buildPrintOnceKey(target: PrintOnceTarget): string {
  const safeOrderId = String(target.orderId || '').trim();
  const safeAddOn = String(target.addOnId || '').trim();
  if (safeAddOn) {
    return `${safeOrderId}:addon:${target.slipType}:${safeAddOn}`;
  }
  const rev = Math.max(1, Math.floor(Number(target.orderRevision) || 1));
  return `${safeOrderId}:${target.slipType}:r${rev}`;
}

function readPrintedKeyList(storage?: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return [];
    const raw = store.getItem(PRINT_ONCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writePrintedKeyList(keys: string[], storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    store.setItem(PRINT_ONCE_STORAGE_KEY, JSON.stringify(keys.slice(-MAX_STORED_KEYS)));
  } catch {
    // Ignore storage quota or restricted WebView errors
  }
}

export function hasSlipPrintedOnce(
  target: PrintOnceTarget,
  storage?: Pick<Storage, 'getItem'> | null,
): boolean {
  if (!target.orderId) return false;
  const key = buildPrintOnceKey(target);
  return readPrintedKeyList(storage).includes(key);
}

export function markSlipPrintedOnce(
  target: PrintOnceTarget,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): string {
  const key = buildPrintOnceKey(target);
  if (!target.orderId) return key;
  const existing = readPrintedKeyList(storage);
  if (!existing.includes(key)) {
    existing.push(key);
    writePrintedKeyList(existing, storage);
  }
  return key;
}

export function shouldBlockDuplicatePrint(params: {
  target: PrintOnceTarget;
  kitchenPrintCount?: number | null;
  customerPrintCount?: number | null;
  explicitReprint?: boolean;
  storage?: Pick<Storage, 'getItem'> | null;
}): boolean {
  if (params.explicitReprint) return false;
  if (hasSlipPrintedOnce(params.target, params.storage)) return true;
  if (params.target.addOnId) return false;
  const rev = Math.max(1, Math.floor(Number(params.target.orderRevision) || 1));
  if (rev > 1) return false;
  if (params.target.slipType === 'kitchen' && Number(params.kitchenPrintCount || 0) > 0) {
    return true;
  }
  if (params.target.slipType === 'bill' && Number(params.customerPrintCount || 0) > 0) {
    return true;
  }
  return false;
}
