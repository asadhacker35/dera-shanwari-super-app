import {buildPrintOnceKey, type CounterSlipType} from './printOnceGuard';
import type {OrderRecord} from '../types';

/**
 * Printer na ho to POS ruke nahi (Zahid hukum 27 Dec raat).
 * Print fail ho to bill/parchi is baqi list mein mehfooz rehti hai,
 * order, add item, clear table aur payment chalta rehta hai.
 * Printer wapas aaye to har entry aik dafa print hoti hai, duplicate nahi:
 * key maujooda print-once key hi hai aur drain kamyabi par entry hata deta hai.
 * Bill wali entry drain par maujooda backend claim raaste se hi jati hai,
 * ye list claim ko bypass nahi karti.
 */

export interface PrintPendingEntry {
  /** Print-once key, duplicate entry isi se rukti hai. */
  key: string;
  orderId: string;
  orderNumber: string;
  slipType: CounterSlipType;
  orderRevision: number;
  addOnId?: string;
  /** Bill claim ke liye table, kitchen parchi par khali ho sakta hai. */
  tableId?: string;
  /** 'bill_claim' drain par backend claim phir printer, 'slip' seedha printer. */
  kind: 'slip' | 'bill_claim';
  reason: string;
  createdAt: string;
  attempts: number;
  /**
   * Order ki sanitized copy. Table clear ya order complete ho kar Counter
   * list se nikal jaye to bhi bill isi snapshot se claim/print hota hai,
   * entry atki nahi rehti aur baqi print nahi rukte.
   */
  orderSnapshot?: OrderRecord;
}

/** Snapshot mein sirf bill/parchi ke liye lazmi field, proof/GPS/secret nahi. */
export function buildPrintOrderSnapshot(order: OrderRecord): OrderRecord {
  return {
    id: order.id,
    firestoreDocId: order.firestoreDocId,
    orderNumber: order.orderNumber,
    channel: order.channel,
    orderType: order.orderType,
    status: order.status,
    tableId: order.tableId,
    tableLabel: order.tableLabel,
    guestCount: order.guestCount,
    serverName: order.serverName,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress,
    deliveryInstructions: order.deliveryInstructions,
    items: Array.isArray(order.items) ? order.items : [],
    subtotalPkr: order.subtotalPkr,
    discountPkr: order.discountPkr,
    taxPkr: order.taxPkr,
    deliveryFeePkr: order.deliveryFeePkr,
    extraChargesPkr: order.extraChargesPkr,
    totalPkr: order.totalPkr,
    paidPkr: order.paidPkr,
    remainingBalancePkr: order.remainingBalancePkr,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    lastAddOnId: order.lastAddOnId,
    lastAddOnItems: order.lastAddOnItems,
    notes: order.notes,
    orderRevision: order.orderRevision,
    customerPrintCount: order.customerPrintCount,
    customerPrintedRevision: order.customerPrintedRevision,
    kitchenPrintCount: order.kitchenPrintCount,
    kitchenPrintedRevision: order.kitchenPrintedRevision,
    offlinePriceSnapshot: order.offlinePriceSnapshot,
    pendingSync: order.pendingSync,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

const STORAGE_KEY = 'dera_print_pending_v1';
const MAX_ENTRIES = 100;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage) return storage;
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function listPrintPending(storage?: StorageLike | null): PrintPendingEntry[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is PrintPendingEntry =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as PrintPendingEntry).key === 'string' &&
        typeof (entry as PrintPendingEntry).orderId === 'string',
    );
  } catch {
    return [];
  }
}

function writePrintPending(entries: PrintPendingEntry[], storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    // Storage band ho to bhi POS kaam nahi rukna chahiye.
  }
}

export function enqueuePrintPending(
  input: Omit<PrintPendingEntry, 'key' | 'createdAt' | 'attempts'> & {
    createdAt?: string;
  },
  storage?: StorageLike | null,
): PrintPendingEntry[] {
  const key = buildPrintOnceKey({
    orderId: input.orderId,
    slipType: input.slipType,
    orderRevision: input.orderRevision,
    addOnId: input.addOnId,
  });
  const entries = listPrintPending(storage);
  const existing = entries.find((entry) => entry.key === key);
  if (existing) {
    // Wahi parchi dobara fail ho to nayi entry nahi, sirf wajah/try taza.
    existing.reason = input.reason;
    existing.attempts += 1;
    if (input.tableId) existing.tableId = input.tableId;
    if (input.kind === 'bill_claim') existing.kind = 'bill_claim';
    if (input.orderSnapshot) existing.orderSnapshot = input.orderSnapshot;
  } else {
    entries.push({
      ...input,
      key,
      createdAt: input.createdAt || new Date().toISOString(),
      attempts: 1,
    });
  }
  writePrintPending(entries, storage);
  return entries;
}

export function removePrintPending(key: string, storage?: StorageLike | null): PrintPendingEntry[] {
  const entries = listPrintPending(storage).filter((entry) => entry.key !== key);
  writePrintPending(entries, storage);
  return entries;
}

/**
 * Baqi list aik aik karke print karo. Asal printer fail par ruk jao, printer
 * abhi bhi band hai, baqi entries mehfooz rahen gi. Kamyab entry foran
 * list se hat ti hai taake dobara drain par duplicate na nikle.
 * 'skipped' wali entry (order list mein nahi aur snapshot bhi nahi, purani
 * entry) baqi print nahi rokegi: woh list mein mehfooz rahegi, delete nahi
 * hogi, aur agli entry chalegi. printFn ko maujooda raasta dena hai: kitchen
 * slip ke liye triggerSlipPrint, bill ke liye backend claim wala handler.
 */
export async function drainPrintPending(params: {
  printEntry: (entry: PrintPendingEntry) => Promise<boolean | 'skipped'>;
  storage?: StorageLike | null;
}): Promise<{printedKeys: string[]; skippedKeys: string[]; remaining: PrintPendingEntry[]}> {
  const printedKeys: string[] = [];
  const skippedKeys: string[] = [];
  for (const entry of listPrintPending(params.storage)) {
    let ok: boolean | 'skipped' = false;
    try {
      ok = await params.printEntry(entry);
    } catch {
      ok = false;
    }
    if (ok === 'skipped') {
      skippedKeys.push(entry.key);
      continue;
    }
    if (!ok) {
      const entries = listPrintPending(params.storage);
      const failed = entries.find((item) => item.key === entry.key);
      if (failed) {
        failed.attempts += 1;
        writePrintPending(entries, params.storage);
      }
      break;
    }
    printedKeys.push(entry.key);
    removePrintPending(entry.key, params.storage);
  }
  return {printedKeys, skippedKeys, remaining: listPrintPending(params.storage)};
}

/** Screen par saaf English aur Urdu script, Roman Urdu nahi. */
export function printPendingBannerText(count: number): {en: string; ur: string} {
  return {
    en: `Print pending: ${count}. Work is not stopped. Orders, items and payments can continue.`,
    ur: `پرنٹ باقی ہے: ${count}۔ کام رکا نہیں ہے۔ آرڈر، آئٹم اور ادائیگی جاری رکھ سکتے ہیں۔`,
  };
}
