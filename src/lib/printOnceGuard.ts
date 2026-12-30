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

export function isOrderSlipPrinted(params: {
  orderId: string;
  slipType: CounterSlipType;
  orderRevision?: number | null;
  kitchenPrintCount?: number | null;
  customerPrintCount?: number | null;
  kitchenPrintedRevision?: number | null;
  customerPrintedRevision?: number | null;
  lastAddOnId?: string | null;
  notes?: string | null;
  storage?: Pick<Storage, 'getItem'> | null;
}): boolean {
  const rev = Math.max(1, Math.floor(Number(params.orderRevision) || 1));
  const printedRev =
    params.slipType === 'kitchen'
      ? Number(params.kitchenPrintedRevision || 0)
      : Number(params.customerPrintedRevision || 0);
  if (printedRev > 0) {
    return printedRev >= rev;
  }
  const addOnId =
    params.slipType === 'kitchen' &&
    params.lastAddOnId &&
    String(params.notes || '').includes('ADD-ON')
      ? params.lastAddOnId
      : undefined;
  return shouldBlockDuplicatePrint({
    target: {
      orderId: params.orderId,
      slipType: params.slipType,
      orderRevision: rev,
      addOnId,
    },
    kitchenPrintCount: params.kitchenPrintCount,
    customerPrintCount: params.customerPrintCount,
    storage: params.storage,
  });
}

const inFlightPrintLocks = new Set<string>();

export function acquireInFlightPrintLock(key: string): boolean {
  const clean = String(key || '').trim();
  if (!clean) return false;
  if (inFlightPrintLocks.has(clean)) return false;
  inFlightPrintLocks.add(clean);
  return true;
}

export function releaseInFlightPrintLock(key: string): void {
  const clean = String(key || '').trim();
  if (clean) inFlightPrintLocks.delete(clean);
}

export function isInFlightPrintLock(key: string): boolean {
  const clean = String(key || '').trim();
  return Boolean(clean && inFlightPrintLocks.has(clean));
}

export function hasRevisedOrderSincePrint(params: {
  orderRevision?: number | null;
  customerPrintedRevision?: number | null;
  customerPrintCount?: number | null;
}): boolean {
  const rev = Math.max(1, Math.floor(Number(params.orderRevision) || 1));
  const printedRev = Math.max(0, Math.floor(Number(params.customerPrintedRevision) || 0));
  if (printedRev > 0) {
    return rev > printedRev;
  }
  return rev > 1 && Number(params.customerPrintCount || 0) > 0;
}

