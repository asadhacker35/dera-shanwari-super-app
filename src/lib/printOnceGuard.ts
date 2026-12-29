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

// ---------------------------------------------------------------------------
// Bill print backend ke saath local guard (doosri hifazat, asal rok backend hai)
// Backend claim/confirm ka contract src/lib/billPrintClient.ts mein hai.
// Local guard sirf aik hi tab/device par double click aur backend band honay
// ki haalat mein kaam aata hai. Cross-device duplicate ye nahi rok sakta.
// ---------------------------------------------------------------------------

export type BillPrintUiState =
  | 'not_printed'
  | 'printing'
  | 'printed'
  | 'revised_pending'
  | 'failed';

export function buildBillPrintOnceKey(orderId: string, billHash: string): string {
  return `${String(orderId || '').trim()}:bill:hash:${String(billHash || '').trim()}`;
}

export function hasBillPrintedOnce(
  orderId: string,
  billHash: string,
  storage?: Pick<Storage, 'getItem'> | null,
): boolean {
  if (!orderId || !billHash) return false;
  return readPrintedKeyList(storage).includes(buildBillPrintOnceKey(orderId, billHash));
}

/** Sirf backend confirm ya staff ke pakke jawab ke baad bulao, print se pehle kabhi nahi. */
export function markBillPrintedOnce(
  orderId: string,
  billHash: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): string {
  const key = buildBillPrintOnceKey(orderId, billHash);
  if (!orderId || !billHash) return key;
  const existing = readPrintedKeyList(storage);
  if (!existing.includes(key)) {
    existing.push(key);
    writePrintedKeyList(existing, storage);
  }
  return key;
}

/** Print fail ho jaye to local nishan hatao taake controlled retry rukay nahi. */
export function clearSlipPrintedOnce(
  target: PrintOnceTarget,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): void {
  const key = buildPrintOnceKey(target);
  const existing = readPrintedKeyList(storage);
  if (existing.includes(key)) {
    writePrintedKeyList(
      existing.filter((k) => k !== key),
      storage,
    );
  }
}

export function clearBillPrintedOnce(
  orderId: string,
  billHash: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): void {
  const key = buildBillPrintOnceKey(orderId, billHash);
  const existing = readPrintedKeyList(storage);
  if (existing.includes(key)) {
    writePrintedKeyList(
      existing.filter((k) => k !== key),
      storage,
    );
  }
}

/**
 * Order par likhe billPrintStatus/hash se UI haalat nikalo.
 * currentBillHash backend status endpoint se aata hai. Hash badla ho aur
 * purana bill printed ho to revised_pending, BILL PRINTED nahi.
 */
export function deriveBillPrintUiState(params: {
  billPrintStatus?: string | null;
  billPrintHash?: string | null;
  currentBillHash?: string | null;
}): BillPrintUiState {
  const status = String(params.billPrintStatus || '').trim().toLowerCase();
  const printedHash = String(params.billPrintHash || '').trim();
  const currentHash = String(params.currentBillHash || '').trim();
  if (status === 'printing') return 'printing';
  if (status === 'failed') return 'failed';
  if (status === 'revised_pending') return 'revised_pending';
  if (status === 'printed') {
    if (currentHash && printedHash && currentHash !== printedHash) return 'revised_pending';
    return 'printed';
  }
  return 'not_printed';
}

export function billPrintUiLabel(state: BillPrintUiState): string {
  switch (state) {
    case 'printed':
      return 'BILL PRINTED';
    case 'printing':
      return 'BILL PRINT HO RAHA HAI';
    case 'revised_pending':
      return 'REVISED BILL PRINT KARO';
    case 'failed':
      return 'PRINT FAIL, RETRY KARO';
    default:
      return 'PRINT BILL';
  }
}

const billPrintInFlight = new Set<string>();

/**
 * Aik tab mein double click rok. Lock mile to release function, na mile to null.
 * Hamesha finally mein release bulao.
 */
export function acquireBillPrintLock(orderId: string): (() => void) | null {
  const key = String(orderId || '').trim();
  if (!key || billPrintInFlight.has(key)) return null;
  billPrintInFlight.add(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    billPrintInFlight.delete(key);
  };
}

export function isBillPrintInFlight(orderId: string): boolean {
  return billPrintInFlight.has(String(orderId || '').trim());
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

