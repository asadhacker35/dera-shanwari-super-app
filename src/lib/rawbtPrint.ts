import type {
  AdminRole,
  CustomerRecord,
  KhataTransaction,
  OrderRecord,
  PrintJob,
  RestaurantSettings,
} from '../types';
import {formatKarachiTime, formatPkr} from './format';
import {computeOrderPaymentSummary} from './paymentLedger';
import {
  clampCustomPaperCols,
  resolvePaperColumns,
  sendToBluetoothPrinter,
  sendToLocalPrintBridge,
  sendToSerialPrinter,
  sendToWifiLanPrinter,
  triggerSystemPrintWindow,
  type PaperWidthOption,
  type PrinterConnectionMode,
} from './printer';

export type {PaperWidthOption, PrinterConnectionMode};

export interface RawBtPluginInterface {
  isAvailable?: () => Promise<{available: boolean; packageName?: string}>;
  printBase64?: (options: {
    base64: string;
    printJobId?: string;
  }) => Promise<{status: 'sent_to_rawbt' | 'failed'; printJobId?: string; error?: string}>;
  // Optional legacy mock signature kept for backward compatibility in custom bridges
  printEscPos?: (options: {
    base64Payload: string;
    plainText: string;
    printJobId: string;
  }) => Promise<{sent: boolean; channel: string; error?: string}>;
}

export interface RawBtPrintResult {
  job: PrintJob;
  ok: boolean;
  duplicateBlocked?: boolean;
  honestStatus: 'sent_to_rawbt' | 'printed' | 'failed';
  channel: PrinterConnectionMode;
  message: string;
}

export interface RawBtAvailabilityStatus {
  hasNativePlugin: boolean;
  rawbtInstalled: boolean;
  isAndroidBrowser: boolean;
  packageName: string;
  summary: string;
}

export interface WifiPrinterConfig {
  host: string;
  port: number;
}

// ---------------------------------------------------------------------------
// Storage Keys & IndexedDB Print History (`dera_shanwari_print_history_v1`)
// ---------------------------------------------------------------------------
const PRINTED_SIGNATURE_STORE_KEY = 'dera_printed_job_signatures_v1';
const PAPER_WIDTH_STORE_KEY = 'dera_rawbt_paper_width_v1';
const CUSTOM_COLS_STORE_KEY = 'dera_rawbt_custom_cols_v1';
const CONNECTION_MODE_STORE_KEY = 'dera_printer_connection_mode_v1';
const RAWBT_TRANSPORT_MODE_KEY = 'dera_rawbt_mode_v1';
const WIFI_PRINTER_CONFIG_KEY = 'dera_printer_wifi_config_v1';
export const RAWBT_WIFI_LOCAL_WS_URL = 'ws://localhost:40213/';
export type RawBtTransportMode = 'auto' | 'wifi' | 'bluetooth';
export const PRINT_HISTORY_DB_NAME = 'dera_shanwari_print_history_v1';
const PRINT_HISTORY_STORE_NAME = 'print_jobs';
const PRINT_HISTORY_LOCAL_FALLBACK_KEY = 'dera_shanwari_print_history_v1';

// ---------------------------------------------------------------------------
// Role-Based Print Access Control
// ---------------------------------------------------------------------------
export const ALLOWED_PRINT_ROLES = new Set<string>([
  'owner',
  'manager',
  'counter',
  'cashier',
  'waiter',
  'kitchen',
]);

export function canRolePrint(role?: string | null): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  if (!normalized || normalized === 'customer' || normalized === 'rider') {
    return false;
  }
  return ALLOWED_PRINT_ROLES.has(normalized);
}

export function assertRoleCanPrint(role?: string | null): void {
  const normalized = String(role || '').trim().toLowerCase();
  if (!canRolePrint(normalized)) {
    throw new Error(
      `Role "${normalized || 'unknown'}" is not permitted to print. Thermal printing is restricted to owner, manager, counter, cashier, waiter, and kitchen staff.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Paper Width & Connection Preferences (Backward-Compatible)
// ---------------------------------------------------------------------------
export function getPaperWidthSetting(): '58mm' | '80mm' {
  try {
    const raw = localStorage.getItem(PAPER_WIDTH_STORE_KEY);
    return raw === '58mm' || raw === '56mm' ? '58mm' : '80mm';
  } catch {
    return '80mm';
  }
}

export function setPaperWidthSetting(width: PaperWidthOption): void {
  try {
    localStorage.setItem(PAPER_WIDTH_STORE_KEY, width);
  } catch {
    // ignore storage errors
  }
}

export function getExtendedPaperWidthSetting(): {paperWidth: PaperWidthOption; customCols: number} {
  try {
    const raw = localStorage.getItem(PAPER_WIDTH_STORE_KEY);
    const paperWidth: PaperWidthOption =
      raw === '56mm' || raw === '58mm' || raw === '80mm' || raw === 'custom' ? raw : '80mm';
    const colsRaw = Number(localStorage.getItem(CUSTOM_COLS_STORE_KEY));
    const customCols = clampCustomPaperCols(colsRaw || 32);
    return {paperWidth, customCols};
  } catch {
    return {paperWidth: '80mm', customCols: 32};
  }
}

export function setExtendedPaperWidthSetting(paperWidth: PaperWidthOption, customCols?: number): void {
  try {
    localStorage.setItem(PAPER_WIDTH_STORE_KEY, paperWidth);
    if (typeof customCols === 'number') {
      localStorage.setItem(CUSTOM_COLS_STORE_KEY, String(clampCustomPaperCols(customCols)));
    }
  } catch {
    // ignore storage errors
  }
}

export function getPrinterConnectionMode(): PrinterConnectionMode {
  try {
    const raw = localStorage.getItem(CONNECTION_MODE_STORE_KEY);
    if (
      raw === 'rawbt' ||
      raw === 'bluetooth_ble' ||
      raw === 'usb_serial' ||
      raw === 'wifi_lan_tcp' ||
      raw === 'local_bridge' ||
      raw === 'browser'
    ) {
      return raw;
    }
    return 'rawbt';
  } catch {
    return 'rawbt';
  }
}

export function setPrinterConnectionMode(mode: PrinterConnectionMode): void {
  try {
    localStorage.setItem(CONNECTION_MODE_STORE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function getRawBtTransportSetting(): RawBtTransportMode {
  try {
    const raw = localStorage.getItem(RAWBT_TRANSPORT_MODE_KEY);
    if (raw === 'wifi' || raw === 'bluetooth' || raw === 'auto') {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function setRawBtTransportSetting(mode: RawBtTransportMode): void {
  try {
    localStorage.setItem(RAWBT_TRANSPORT_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function getWifiPrinterConfig(): WifiPrinterConfig {
  try {
    const raw = localStorage.getItem(WIFI_PRINTER_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WifiPrinterConfig>;
      return {
        host: typeof parsed.host === 'string' && parsed.host.trim() ? parsed.host.trim() : '192.168.1.100',
        port: Number.isInteger(Number(parsed.port)) && Number(parsed.port) > 0 ? Number(parsed.port) : 9100,
      };
    }
  } catch {
    // ignore
  }
  return {host: '192.168.1.100', port: 9100};
}

export function setWifiPrinterConfig(config: WifiPrinterConfig): void {
  try {
    localStorage.setItem(
      WIFI_PRINTER_CONFIG_KEY,
      JSON.stringify({host: String(config.host || '').trim(), port: Number(config.port) || 9100}),
    );
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// IndexedDB Print History with LocalStorage Fallback
// ---------------------------------------------------------------------------
function openPrintHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PRINT_HISTORY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PRINT_HISTORY_STORE_NAME)) {
          const store = db.createObjectStore(PRINT_HISTORY_STORE_NAME, {keyPath: 'id'});
          store.createIndex('createdAt', 'createdAt', {unique: false});
          store.createIndex('orderId', 'orderId', {unique: false});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function savePrintHistoryLocalFallback(job: PrintJob): void {
  try {
    const raw = localStorage.getItem(PRINT_HISTORY_LOCAL_FALLBACK_KEY);
    const list: PrintJob[] = raw ? (JSON.parse(raw) as PrintJob[]) : [];
    const safeList = Array.isArray(list) ? list : [];
    const next = [job, ...safeList.filter((j) => j.id !== job.id)].slice(0, 200);
    localStorage.setItem(PRINT_HISTORY_LOCAL_FALLBACK_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function loadPrintHistoryLocalFallback(limit: number): PrintJob[] {
  try {
    const raw = localStorage.getItem(PRINT_HISTORY_LOCAL_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PrintJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, limit);
  } catch {
    return [];
  }
}

export async function savePrintHistoryRecord(job: PrintJob): Promise<void> {
  savePrintHistoryLocalFallback(job);
  const db = await openPrintHistoryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PRINT_HISTORY_STORE_NAME, 'readwrite');
      tx.objectStore(PRINT_HISTORY_STORE_NAME).put(job);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadPrintHistoryRecords(limit = 50): Promise<PrintJob[]> {
  const db = await openPrintHistoryDb();
  if (!db) {
    return loadPrintHistoryLocalFallback(limit);
  }
  return new Promise<PrintJob[]>((resolve) => {
    try {
      const tx = db.transaction(PRINT_HISTORY_STORE_NAME, 'readonly');
      const req = tx.objectStore(PRINT_HISTORY_STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        const rows = Array.isArray(req.result) ? (req.result as PrintJob[]) : [];
        rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        resolve(rows.slice(0, limit));
      };
      req.onerror = () => {
        db.close();
        resolve(loadPrintHistoryLocalFallback(limit));
      };
    } catch {
      db.close();
      resolve(loadPrintHistoryLocalFallback(limit));
    }
  });
}

export async function clearPrintHistoryRecords(): Promise<void> {
  try {
    localStorage.removeItem(PRINT_HISTORY_LOCAL_FALLBACK_KEY);
  } catch {
    // ignore
  }
  const db = await openPrintHistoryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PRINT_HISTORY_STORE_NAME, 'readwrite');
      tx.objectStore(PRINT_HISTORY_STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// Duplicate Print Guard Signatures
// ---------------------------------------------------------------------------
function readPrintedSignatures(): Record<string, {jobId: string; printedAt: string}> {
  try {
    const raw = localStorage.getItem(PRINTED_SIGNATURE_STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function recordPrintedSignature(signature: string, jobId: string): void {
  try {
    const map = readPrintedSignatures() ?? {};
    map[signature] = {jobId, printedAt: new Date().toISOString()};
    const entries = Object.entries(map ?? {});
    const trimmed = entries.length > 500 ? Object.fromEntries(entries.slice(-400)) : map;
    localStorage.setItem(PRINTED_SIGNATURE_STORE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

export function getPrintSignature(
  orderId: string,
  orderRevision: number,
  jobType: PrintJob['jobType'],
): string {
  return `${orderId}:rev${orderRevision}:${jobType}`;
}

export function hasAlreadyPrintedRevision(
  orderId: string,
  orderRevision: number,
  jobType: PrintJob['jobType'],
): boolean {
  const sig = getPrintSignature(orderId, orderRevision, jobType);
  return Boolean(readPrintedSignatures()[sig]);
}

// ---------------------------------------------------------------------------
// RawBT Native & Android Browser Detection
// ---------------------------------------------------------------------------
export function getCapacitorRawBtPlugin(): RawBtPluginInterface | null {
  try {
    const win = window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {RawBtPrint?: RawBtPluginInterface};
      };
    };
    if (win.Capacitor?.Plugins?.RawBtPrint) {
      return win.Capacitor.Plugins.RawBtPrint;
    }
  } catch {
    // non-browser or non-Capacitor context
  }
  return null;
}

export function isAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export async function checkRawBtAvailability(): Promise<RawBtAvailabilityStatus> {
  const plugin = getCapacitorRawBtPlugin();
  const androidWeb = isAndroidBrowser();
  if (plugin?.isAvailable) {
    try {
      const res = await plugin.isAvailable();
      return {
        hasNativePlugin: true,
        rawbtInstalled: Boolean(res.available),
        isAndroidBrowser: androidWeb,
        packageName: res.packageName || 'ru.a402d.rawbtprinter',
        summary: res.available
          ? 'RawBT Android app detected via native bridge (ready for Bluetooth/USB thermal printing).'
          : 'RawBT Android app (ru.a402d.rawbtprinter) is NOT installed on this device. Install RawBT or choose another printer mode.',
      };
    } catch {
      return {
        hasNativePlugin: true,
        rawbtInstalled: false,
        isAndroidBrowser: androidWeb,
        packageName: 'ru.a402d.rawbtprinter',
        summary: 'Native bridge present, RawBT check failed — verify RawBT app installation.',
      };
    }
  }
  return {
    hasNativePlugin: false,
    rawbtInstalled: androidWeb,
    isAndroidBrowser: androidWeb,
    packageName: 'ru.a402d.rawbtprinter',
    summary: androidWeb
      ? 'Android Web mode: RawBT URI intent (rawbt:base64,...) will launch RawBT when printing.'
      : 'Desktop / Browser mode: supports Bluetooth BLE, USB Serial, Wi-Fi LAN TCP, Local Print Bridge, or Browser Print.',
  };
}

// ---------------------------------------------------------------------------
// Thermal Layout Helpers & ASCII-Safe Sanitization
// ---------------------------------------------------------------------------
export function sanitizeEscPosAscii(text: string): string {
  return String(text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00B7|\u2022/g, '|')
    .replace(/\u00D7/g, 'x')
    .replace(/[^\x0A\x20-\x7E]/g, ' ');
}

function makeLayoutHelpers(paperWidth?: PaperWidthOption, customCols?: number) {
  const width = resolvePaperColumns(paperWidth, customCols);
  const line = '-'.repeat(width);
  const doubleLine = '='.repeat(width);
  const center = (text: string) => {
    const clean = sanitizeEscPosAscii(text).trim().slice(0, width);
    const pad = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(pad) + clean;
  };
  const row = (left: string, right: string) => {
    const cleanRight = sanitizeEscPosAscii(right).trim();
    const maxL = Math.max(4, width - cleanRight.length - 1);
    const cleanLeft = sanitizeEscPosAscii(left).trim().slice(0, maxL);
    const gap = Math.max(1, width - cleanLeft.length - cleanRight.length);
    return cleanLeft + ' '.repeat(gap) + cleanRight;
  };
  const wrap = (text: string, prefix = ''): string[] => {
    const clean = sanitizeEscPosAscii(text).trim();
    if (!clean) return [];
    const maxW = Math.max(8, width - prefix.length);
    const words = clean.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word.slice(0, maxW);
      } else if (current.length + 1 + word.length <= maxW) {
        current += ` ${word}`;
      } else {
        lines.push(`${prefix}${current}`);
        current = word.slice(0, maxW);
      }
    }
    if (current) lines.push(`${prefix}${current}`);
    return lines;
  };
  return {width, line, doubleLine, center, row, wrap};
}

// ---------------------------------------------------------------------------
// 5 Professional Thermal Receipt Templates
// ---------------------------------------------------------------------------

/**
 * Template 2: Kitchen Order Ticket (KOT / Add-On KOT)
 * Strictly omits ALL prices, PKR values, discounts, and financial totals.
 * Intentionally omits customer phone/address PII.
 */
export function formatThermalKitchenTicket(
  order: OrderRecord,
  paperWidth: PaperWidthOption,
  options?: {isReprint?: boolean; isAddOnOnly?: boolean; customCols?: number},
): string {
  const {line, doubleLine, center, wrap} = makeLayoutHelpers(paperWidth, options?.customCols);
  const out: string[] = [];

  out.push(center('DERA SHANWARI'));
  out.push(center(options?.isAddOnOnly ? '*** ADD-ON KITCHEN TICKET ***' : 'KITCHEN TICKET / KOT'));
  if (options?.isReprint) {
    out.push(center('*** REPRINT COPY ***'));
  }
  if (order.offlinePriceSnapshot || order.pendingSync) {
    out.push(center('[OFFLINE QUEUED - SYNC PENDING]'));
  }
  out.push(doubleLine);
  out.push(`Order:  #${String(order.orderNumber || order.id || '')}`);
  out.push(`Type:   ${String(order.orderType || 'delivery').replace(/_/g, ' ').toUpperCase()}`);
  out.push(`Source: ${String(order.channel || 'pos_walkin').replace(/_/g, ' ').toUpperCase()}`);
  out.push(`Time:   ${formatKarachiTime(order.createdAt)}`);
  if (order.tableLabel) {
    out.push(`Table:  ${order.tableLabel}${order.guestCount ? ` (${order.guestCount} Guests)` : ''}`);
  }
  const cleanServerName = String(order.serverName || '').trim();
  const isGenericCounterStaff =
    !cleanServerName ||
    /counter\s*(lead|operator|staff|cashier)/i.test(cleanServerName) ||
    order.channel === 'counter_app' ||
    order.channel === 'pos_walkin';
  if (!isGenericCounterStaff) {
    out.push(`Staff:  ${cleanServerName}`);
  }
  out.push(line);

  const itemsToPrint =
    options?.isAddOnOnly && order.lastAddOnItems && order.lastAddOnItems.length > 0
      ? order.lastAddOnItems
      : order.items || [];

  const isDrinkBarLine = (name: string, dept?: string) =>
    dept === 'Bar Food' ||
    /\b(drink|cold drink|beverage|shake|juice|tea|chai|coffee|lassi|water|mineral|pepsi|coke|coca|sprite|7up|fanta|dew|sting|marinda|bottle|soda|fresh lime|margarita|raita|salad|bar)\b/i.test(
      name,
    );

  const drinkItems = itemsToPrint.filter((item) =>
    isDrinkBarLine(String(item.name || ''), (item as unknown as {department?: string}).department),
  );
  const kitchenItems = itemsToPrint.filter(
    (item) => !isDrinkBarLine(String(item.name || ''), (item as unknown as {department?: string}).department),
  );

  const printTicketItem = (item: (typeof itemsToPrint)[number]) => {
    const prefix = options?.isAddOnOnly ? '+ ' : '';
    out.push(...wrap(`${prefix}${item.quantity}x ${item.name}`));
    if (item.modifiers?.length) {
      out.push(...wrap(item.modifiers.map((m) => m.name).join(', '), '  + '));
    }
    if (item.note) {
      out.push(...wrap(item.note, '  * '));
    }
  };

  if (drinkItems.length > 0 && kitchenItems.length > 0) {
    out.push(center('[ DRINKS / BAR ]'));
    drinkItems.forEach(printTicketItem);
    out.push(line);
    out.push(center('[ KITCHEN ]'));
    kitchenItems.forEach(printTicketItem);
  } else {
    if (drinkItems.length > 0 && kitchenItems.length === 0) {
      out.push(center('[ DRINKS / BAR TICKET ]'));
    }
    for (const item of itemsToPrint) {
      printTicketItem(item);
    }
  }

  if (order.notes) {
    out.push(line);
    out.push(...wrap(`PREP NOTE: ${order.notes}`));
  }
  if (order.deliveryInstructions && order.orderType === 'takeaway') {
    out.push(...wrap(`NOTE: ${order.deliveryInstructions}`));
  }
  out.push(line);
  out.push(
    center(
      `Rev ${order.orderRevision || 1} | ${new Date().toLocaleTimeString('en-PK', {
        hour: '2-digit',
        minute: '2-digit',
      })}`,
    ),
  );
  return out.join('\n');
}

/**
 * Template 1: Customer Bill (`customer_receipt`)
 */
export function formatThermalCustomerReceipt(
  order: OrderRecord,
  settings: RestaurantSettings,
  options?: {
    isReprint?: boolean;
    paperWidth?: PaperWidthOption;
    customCols?: number;
    branchName?: string;
  },
): string {
  const effectiveWidth = options?.paperWidth || (settings.printerPaperWidth as PaperWidthOption) || '80mm';
  const {line, doubleLine, center, row, wrap} = makeLayoutHelpers(effectiveWidth, options?.customCols);

  const out: string[] = [];
  out.push(center((settings.name || 'DERA SHANWARI').toUpperCase()));
  if (options?.branchName) {
    out.push(center(options.branchName));
  }
  if (settings.address) {
    out.push(...wrap(settings.address).map((l) => center(l)));
  }
  if (settings.phone || settings.officialWhatsApp) {
    out.push(center(`Tel: ${settings.phone || settings.officialWhatsApp}`));
  }
  out.push(doubleLine);
  const billRev = Math.max(1, Math.floor(Number(order.orderRevision) || 1));
  const billTitle = options?.isReprint
    ? '*** REPRINT RECEIPT ***'
    : billRev > 1
      ? `CUSTOMER BILL (REVISED Rev #${billRev})`
      : 'CUSTOMER BILL';
  out.push(center(billTitle));
  out.push(line);
  out.push(row(`Order: #${String(order.orderNumber || order.id || '')}`, String(order.orderType || 'delivery').replace(/_/g, ' ').toUpperCase()));
  const createdMs = new Date(order.createdAt || Date.now()).getTime();
  const safeDate = Number.isFinite(createdMs) ? new Date(createdMs) : new Date();
  const karachiDate = safeDate.toLocaleDateString('en-PK', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
  out.push(`Date:   ${karachiDate}`);
  out.push(`Time:   ${formatKarachiTime(order.createdAt)}`);
  out.push(`Source: ${String(order.channel || 'pos_walkin').replace(/_/g, ' ').toUpperCase()}`);
  if (order.tableLabel) {
    out.push(`Table:  ${order.tableLabel}${order.guestCount ? ` | ${order.guestCount} Guests` : ''}`);
  }
  if (order.customerName) out.push(`Customer: ${order.customerName}`);
  if (order.customerPhone) out.push(`Phone:    ${order.customerPhone}`);
  if (order.deliveryAddress) out.push(...wrap(`Address:  ${order.deliveryAddress}`));
  out.push(line);

  for (const item of order.items || []) {
    const label = `${item.quantity}x ${item.name}`;
    const priceStr = formatPkr(item.lineTotalPkr);
    const unitPriceNote =
      item.unitPricePkr > 0
        ? item.quantity > 1
          ? `   @ ${formatPkr(item.unitPricePkr)} each`
          : `   @ ${formatPkr(item.unitPricePkr)} unit`
        : '';
    if (label.length + priceStr.length + 1 <= line.length) {
      out.push(row(label, priceStr));
      if (unitPriceNote) {
        out.push(unitPriceNote);
      }
    } else {
      out.push(...wrap(label));
      const unitInfo = unitPriceNote ? unitPriceNote.trimStart() : '  ';
      out.push(row(unitInfo, priceStr));
    }
    if (item.modifiers?.length) {
      out.push(...wrap(item.modifiers.map((m) => m.name).join(', '), '   + '));
    }
    if (item.note) {
      out.push(...wrap(item.note, '   * '));
    }
  }

  out.push(line);
  out.push(row('Subtotal', formatPkr(order.subtotalPkr)));
  if (order.discountPkr > 0) out.push(row('Discount', `-${formatPkr(order.discountPkr)}`));
  if (order.taxPkr > 0) out.push(row('Tax', formatPkr(order.taxPkr)));
  if (order.deliveryFeePkr > 0) out.push(row('Delivery Fee', formatPkr(order.deliveryFeePkr)));
  if (order.extraChargesPkr > 0) out.push(row('Extra Charges', formatPkr(order.extraChargesPkr)));
  out.push(doubleLine);

  const summary = computeOrderPaymentSummary(order);
  out.push(row('TOTAL BILL', formatPkr(summary.totalBillPkr)));
  out.push(row('Amount Received', formatPkr(summary.totalValidPaidPkr)));
  if (summary.methodBreakdown.length > 1) {
    for (const m of summary.methodBreakdown) {
      out.push(row(`  - ${m.method}`, formatPkr(m.amountPkr)));
    }
  }
  if (summary.creditTransferredPkr > 0) {
    out.push(row('Khata / Udhaar', formatPkr(summary.creditTransferredPkr)));
  }
  out.push(row('Remaining Balance', formatPkr(summary.remainingBalancePkr)));
  const statusLabel = summary.paymentStatusNormalized.replace(/_/g, ' ');
  const methodsSummary =
    summary.methodBreakdown.length > 1
      ? summary.methodBreakdown.map((m) => m.method).join('+')
      : order.paymentMethod || 'Cash';
  out.push(row('Payment', `${methodsSummary} (${statusLabel})`));

  if (order.deliveryInstructions || order.notes) {
    out.push(line);
    if (order.notes) out.push(...wrap(`Note: ${order.notes}`));
    if (order.deliveryInstructions) out.push(...wrap(`Instructions: ${order.deliveryInstructions}`));
  }
  if (order.offlinePriceSnapshot) {
    out.push(center('Offline Menu Price Snapshot'));
  }
  out.push(line);
  out.push(...wrap(settings.receiptFooter || 'Thank you for dining with Dera Shanwari!').map((l) => center(l)));
  return out.join('\n');
}

/**
 * Template 3: Waiter Table Order (`waiter_table_order`)
 */
export function formatThermalWaiterTableOrder(
  order: OrderRecord,
  paperWidth: PaperWidthOption,
  options?: {isReprint?: boolean; customCols?: number; waiterName?: string},
): string {
  const {line, doubleLine, center, wrap} = makeLayoutHelpers(paperWidth, options?.customCols);
  const waiterLabel = options?.waiterName || order.serverName || 'Waiter';
  const out: string[] = [];

  out.push(center('DERA SHANWARI'));
  out.push(center('WAITER TABLE ORDER'));
  if (options?.isReprint) {
    out.push(center('*** REPRINT COPY ***'));
  }
  out.push(doubleLine);
  out.push(`Order:  #${order.orderNumber}`);
  out.push(`Waiter: ${waiterLabel}`);
  out.push(`Table:  ${order.tableLabel || 'Dine-In'}${order.guestCount ? ` (${order.guestCount} Guests)` : ''}`);
  out.push(`Time:   ${formatKarachiTime(order.createdAt)}`);
  out.push(line);

  for (const item of order.items || []) {
    out.push(...wrap(`${item.quantity}x ${item.name}`));
    if (item.modifiers?.length) {
      out.push(...wrap(item.modifiers.map((m) => m.name).join(', '), '  + '));
    }
    if (item.note) {
      out.push(...wrap(item.note, '  * '));
    }
  }

  if (order.notes) {
    out.push(line);
    out.push(...wrap(`ORDER NOTE: ${order.notes}`));
  }
  out.push(line);
  out.push(center(`Rev ${order.orderRevision || 1} | Table Order Slip`));
  return out.join('\n');
}

/**
 * Template 4: Counter POS Receipt (`counter_pos_receipt`)
 */
export function formatThermalCounterPosReceipt(
  order: OrderRecord,
  settings: RestaurantSettings,
  options?: {
    isReprint?: boolean;
    paperWidth?: PaperWidthOption;
    customCols?: number;
    cashierName?: string;
    counterLabel?: string;
    cashReceivedPkr?: number;
    changePkr?: number;
    branchName?: string;
  },
): string {
  const effectiveWidth = options?.paperWidth || (settings.printerPaperWidth as PaperWidthOption) || '80mm';
  const {line, doubleLine, center, row, wrap} = makeLayoutHelpers(effectiveWidth, options?.customCols);
  const summary = computeOrderPaymentSummary(order);
  const cashReceived =
    typeof options?.cashReceivedPkr === 'number' ? options.cashReceivedPkr : summary.totalValidPaidPkr;
  const computedChange =
    typeof options?.changePkr === 'number'
      ? Math.max(0, options.changePkr)
      : Math.max(0, cashReceived - summary.totalBillPkr);

  const out: string[] = [];
  out.push(center((settings.name || 'DERA SHANWARI').toUpperCase()));
  if (options?.branchName) out.push(center(options.branchName));
  if (settings.address) out.push(...wrap(settings.address).map((l) => center(l)));
  if (settings.phone || settings.officialWhatsApp) {
    out.push(center(`Tel: ${settings.phone || settings.officialWhatsApp}`));
  }
  out.push(doubleLine);
  out.push(center(options?.isReprint ? '*** REPRINT POS RECEIPT ***' : 'COUNTER POS RECEIPT'));
  out.push(line);
  out.push(row(`Order: #${String(order.orderNumber || order.id || '')}`, String(order.orderType || 'delivery').replace(/_/g, ' ').toUpperCase()));
  out.push(`Time:    ${formatKarachiTime(order.createdAt)}`);
  out.push(`Counter: ${options?.counterLabel || 'Main Counter'}`);
  out.push(`Cashier: ${options?.cashierName || order.serverName || 'Counter Staff'}`);
  if (order.tableLabel) {
    out.push(`Table:   ${order.tableLabel}${order.guestCount ? ` (${order.guestCount} Guests)` : ''}`);
  }
  if (order.customerName) out.push(`Customer: ${order.customerName}`);
  if (order.customerPhone) out.push(`Phone:    ${order.customerPhone}`);
  out.push(line);

  for (const item of order.items || []) {
    const label = `${item.quantity}x ${item.name}`;
    const priceStr = formatPkr(item.lineTotalPkr);
    if (label.length + priceStr.length + 1 <= line.length) {
      out.push(row(label, priceStr));
      if (item.quantity > 1 && item.unitPricePkr > 0) {
        out.push(`   @ ${formatPkr(item.unitPricePkr)} each`);
      }
    } else {
      out.push(...wrap(label));
      const unitInfo = item.quantity > 1 && item.unitPricePkr > 0 ? `  @ ${formatPkr(item.unitPricePkr)} ea` : '  ';
      out.push(row(unitInfo, priceStr));
    }
    if (item.modifiers?.length) {
      out.push(...wrap(item.modifiers.map((m) => m.name).join(', '), '   + '));
    }
    if (item.note) {
      out.push(...wrap(item.note, '   * '));
    }
  }

  out.push(line);
  out.push(row('Subtotal', formatPkr(order.subtotalPkr)));
  if (order.discountPkr > 0) out.push(row('Discount', `-${formatPkr(order.discountPkr)}`));
  if (order.taxPkr > 0) out.push(row('Tax', formatPkr(order.taxPkr)));
  if (order.deliveryFeePkr > 0) out.push(row('Delivery Fee', formatPkr(order.deliveryFeePkr)));
  if (order.extraChargesPkr > 0) out.push(row('Extra Charges', formatPkr(order.extraChargesPkr)));
  out.push(doubleLine);
  out.push(row('GRAND TOTAL', formatPkr(summary.totalBillPkr)));
  out.push(line);

  if (summary.methodBreakdown.length > 0) {
    for (const m of summary.methodBreakdown) {
      out.push(row(`Paid (${m.method})`, formatPkr(m.amountPkr)));
    }
  }
  out.push(row('Cash Received', formatPkr(cashReceived)));
  if (computedChange > 0) {
    out.push(row('Change Returned', formatPkr(computedChange)));
  }
  if (summary.creditTransferredPkr > 0) {
    out.push(row('Khata / Udhaar', formatPkr(summary.creditTransferredPkr)));
  }
  out.push(row('Remaining Balance', formatPkr(summary.remainingBalancePkr)));
  out.push(
    row(
      'Payment Status',
      `${order.paymentMethod || 'Cash'} (${summary.paymentStatusNormalized.replace(/_/g, ' ')})`,
    ),
  );
  out.push(line);
  out.push(...wrap(settings.receiptFooter || 'Thank you for dining with Dera Shanwari!').map((l) => center(l)));
  return out.join('\n');
}

/**
 * Template 5: Rider Delivery / Cash Collection Slip (`rider_delivery_slip`)
 */
export function formatThermalRiderDeliverySlip(
  order: OrderRecord,
  settings: RestaurantSettings,
  options?: {
    isReprint?: boolean;
    paperWidth?: PaperWidthOption;
    customCols?: number;
    riderName?: string;
    riderPhone?: string;
  },
): string {
  const effectiveWidth = options?.paperWidth || (settings.printerPaperWidth as PaperWidthOption) || '80mm';
  const {line, doubleLine, center, row, wrap} = makeLayoutHelpers(effectiveWidth, options?.customCols);
  const summary = computeOrderPaymentSummary(order);
  const amountToCollect =
    typeof order.codExpectedPkr === 'number' && order.codExpectedPkr >= 0
      ? order.codExpectedPkr
      : summary.remainingBalancePkr;
  const riderName = options?.riderName || order.riderName || 'Unassigned Rider';
  const riderPhone = options?.riderPhone || order.riderPhone || '';
  const paymentStatusLabel =
    amountToCollect <= 0
      ? 'PREPAID / PAID'
      : `COD (${summary.paymentStatusNormalized.replace(/_/g, ' ')})`;

  const out: string[] = [];
  out.push(center((settings.name || 'DERA SHANWARI').toUpperCase()));
  out.push(center('RIDER DELIVERY / COD SLIP'));
  if (options?.isReprint) {
    out.push(center('*** REPRINT COPY ***'));
  }
  out.push(doubleLine);
  out.push(row(`Order: #${order.orderNumber}`, 'DELIVERY'));
  out.push(`Time:  ${formatKarachiTime(order.createdAt)}`);
  out.push(`Rider: ${riderName}${riderPhone ? ` (${riderPhone})` : ''}`);
  out.push(line);
  out.push(`Customer: ${order.customerName || 'Walk-in Customer'}`);
  out.push(`Phone:    ${order.customerPhone || 'N/A'}`);
  if (order.deliveryAddress) {
    out.push(...wrap(`Address:  ${order.deliveryAddress}`));
  }
  if (order.deliveryInstructions) {
    out.push(...wrap(`Instructions: ${order.deliveryInstructions}`));
  }
  out.push(line);
  for (const item of order.items || []) {
    out.push(...wrap(`${item.quantity}x ${item.name}`));
  }
  out.push(line);
  out.push(row('Payment Method', order.paymentMethod || 'Cash'));
  out.push(row('Payment Status', paymentStatusLabel));
  out.push(row('Total Bill', formatPkr(summary.totalBillPkr)));
  out.push(row('Already Paid', formatPkr(summary.totalValidPaidPkr)));
  out.push(doubleLine);
  out.push(row('AMOUNT TO COLLECT', formatPkr(amountToCollect)));
  out.push(doubleLine);
  out.push(center('Verify cash & handover at Counter'));
  return out.join('\n');
}

export function formatThermalTemplate(params: {
  order: OrderRecord;
  settings: RestaurantSettings;
  jobType: PrintJob['jobType'];
  paperWidth?: PaperWidthOption;
  customCols?: number;
  isReprint?: boolean;
  waiterName?: string;
  cashierName?: string;
  counterLabel?: string;
  cashReceivedPkr?: number;
  changePkr?: number;
  riderName?: string;
  riderPhone?: string;
  branchName?: string;
}): string {
  const effectivePaperWidth: PaperWidthOption =
    params.paperWidth || (params.settings.printerPaperWidth as PaperWidthOption) || '80mm';

  switch (params.jobType) {
    case 'kitchen_ticket':
      return formatThermalKitchenTicket(params.order, effectivePaperWidth, {
        isReprint: params.isReprint,
        isAddOnOnly: false,
        customCols: params.customCols,
      });
    case 'kitchen_addon_ticket':
      return formatThermalKitchenTicket(params.order, effectivePaperWidth, {
        isReprint: params.isReprint,
        isAddOnOnly: true,
        customCols: params.customCols,
      });
    case 'waiter_table_order':
      return formatThermalWaiterTableOrder(params.order, effectivePaperWidth, {
        isReprint: params.isReprint,
        customCols: params.customCols,
        waiterName: params.waiterName,
      });
    case 'counter_pos_receipt':
      return formatThermalCounterPosReceipt(params.order, params.settings, {
        isReprint: params.isReprint,
        paperWidth: effectivePaperWidth,
        customCols: params.customCols,
        cashierName: params.cashierName,
        counterLabel: params.counterLabel,
        cashReceivedPkr: params.cashReceivedPkr,
        changePkr: params.changePkr,
        branchName: params.branchName,
      });
    case 'rider_delivery_slip':
      return formatThermalRiderDeliverySlip(params.order, params.settings, {
        isReprint: params.isReprint,
        paperWidth: effectivePaperWidth,
        customCols: params.customCols,
        riderName: params.riderName,
        riderPhone: params.riderPhone,
      });
    case 'duplicate_receipt':
      return formatThermalCustomerReceipt(params.order, params.settings, {
        isReprint: true,
        paperWidth: effectivePaperWidth,
        customCols: params.customCols,
        branchName: params.branchName,
      });
    case 'customer_receipt':
    default:
      return formatThermalCustomerReceipt(params.order, params.settings, {
        isReprint: params.isReprint,
        paperWidth: effectivePaperWidth,
        customCols: params.customCols,
        branchName: params.branchName,
      });
  }
}

export function formatCustomerKhataStatementText(params: {
  customer: CustomerRecord;
  transactions: KhataTransaction[];
  settings: RestaurantSettings;
  paperWidth: PaperWidthOption;
  customCols?: number;
  fromDate?: string;
  toDate?: string;
}): string {
  const {line, center, row} = makeLayoutHelpers(params.paperWidth, params.customCols);

  const out: string[] = [];
  out.push(center((params.settings.name || 'DERA SHANWARI').toUpperCase()));
  out.push(center('CUSTOMER KHATA / UDHAAR STATEMENT'));
  out.push(line);
  out.push(`Customer: ${params.customer.name}`);
  out.push(`Phone:    ${params.customer.phone || '-'}`);
  if (params.fromDate || params.toDate) {
    out.push(`Period:   ${params.fromDate || 'Start'} to ${params.toDate || 'Today'}`);
  }
  out.push(`Printed:  ${formatKarachiTime(new Date().toISOString())}`);
  out.push(line);
  out.push(row('Credit Limit', params.customer.creditLimitPkr ? formatPkr(params.customer.creditLimitPkr) : 'Unset'));
  out.push(row('Total Udhaar Given', formatPkr(params.customer.totalCreditGivenPkr || 0)));
  out.push(row('Total Recovered', formatPkr(params.customer.totalRepaidPkr || 0)));
  out.push(row('CURRENT DUE BALANCE', formatPkr(params.customer.khataBalancePkr || 0)));
  out.push(line);

  if (params.transactions.length === 0) {
    out.push(center('No transactions in selected period'));
  } else {
    for (const tx of params.transactions) {
      const sign = tx.signedDeltaPkr >= 0 ? '+' : '-';
      const label = tx.type === 'credit_charge' ? 'Udhaar' : tx.type === 'repayment' ? 'Paid' : 'Adj';
      const orderTag = tx.orderNumber ? ` #${tx.orderNumber}` : '';
      out.push(
        row(`${formatKarachiTime(tx.createdAt).slice(0, 12)} ${label}${orderTag}`, `${sign}${formatPkr(tx.amountPkr)}`),
      );
      out.push(row(`  Bal: ${formatPkr(tx.balanceAfterPkr)}`, tx.paymentMethod || ''));
    }
  }
  out.push(line);
  out.push(center(params.settings.receiptFooter || 'Thank you for dining with Dera Shanwari!'));
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Rich ESC/POS Binary Generator
// ---------------------------------------------------------------------------
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const ESCPOS_CMD = {
  INIT: [ESC, 0x40], // ESC @ initialize printer
  ALIGN_LEFT: [ESC, 0x61, 0x00],
  ALIGN_CENTER: [ESC, 0x61, 0x01],
  ALIGN_RIGHT: [ESC, 0x61, 0x02],
  BOLD_ON: [ESC, 0x45, 0x01],
  BOLD_OFF: [ESC, 0x45, 0x00],
  SIZE_NORMAL: [GS, 0x21, 0x00],
  SIZE_DOUBLE: [GS, 0x21, 0x11], // Double width + double height
  SIZE_DOUBLE_H: [GS, 0x21, 0x01], // Double height
  FEED_4: [ESC, 0x64, 0x04],
  PARTIAL_CUT: [GS, 0x56, 0x42, 0x00], // GS V B 0 partial cut
} as const;

function concatByteChunks(chunks: Array<readonly number[] | Uint8Array>): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function buildEscPosBytes(
  plainText: string,
  options?: {
    title?: string;
    subtitle?: string;
    align?: 'left' | 'center' | 'right';
    autoCut?: boolean;
    emphasizeHeader?: boolean;
    feedLines?: number;
  },
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Array<readonly number[] | Uint8Array> = [ESCPOS_CMD.INIT];

  if (options?.title) {
    chunks.push(
      ESCPOS_CMD.ALIGN_CENTER,
      ESCPOS_CMD.BOLD_ON,
      options.emphasizeHeader ? ESCPOS_CMD.SIZE_DOUBLE : ESCPOS_CMD.SIZE_DOUBLE_H,
      encoder.encode(sanitizeEscPosAscii(options.title)),
      [LF],
      ESCPOS_CMD.SIZE_NORMAL,
      ESCPOS_CMD.BOLD_OFF,
    );
    if (options.subtitle) {
      chunks.push(
        ESCPOS_CMD.BOLD_ON,
        encoder.encode(sanitizeEscPosAscii(options.subtitle)),
        [LF],
        ESCPOS_CMD.BOLD_OFF,
      );
    }
  }

  const alignCmd =
    options?.align === 'center'
      ? ESCPOS_CMD.ALIGN_CENTER
      : options?.align === 'right'
        ? ESCPOS_CMD.ALIGN_RIGHT
        : ESCPOS_CMD.ALIGN_LEFT;
  chunks.push(alignCmd);

  const lines = String(plainText || '').split('\n');
  for (const rawLine of lines) {
    const line = sanitizeEscPosAscii(rawLine);
    const trimmed = line.trim();
    const isEmphasized =
      trimmed.startsWith('TOTAL BILL') ||
      trimmed.startsWith('GRAND TOTAL') ||
      trimmed.startsWith('AMOUNT TO COLLECT') ||
      trimmed.startsWith('Order:') ||
      trimmed.startsWith('ORDER NOTE:') ||
      trimmed.startsWith('PREP NOTE:') ||
      trimmed.startsWith('***');

    if (isEmphasized) {
      chunks.push(ESCPOS_CMD.BOLD_ON, encoder.encode(line), [LF], ESCPOS_CMD.BOLD_OFF);
    } else {
      chunks.push(encoder.encode(line), [LF]);
    }
  }

  const feedLines = typeof options?.feedLines === 'number' ? Math.max(0, Math.min(10, Math.round(options.feedLines))) : 4;
  chunks.push([ESC, 0x64, feedLines]);
  if (options?.autoCut !== false) {
    chunks.push(ESCPOS_CMD.PARTIAL_CUT);
  }

  return concatByteChunks(chunks);
}

export function buildEscPosBase64(
  plainText: string,
  options?: Parameters<typeof buildEscPosBytes>[1],
): string {
  const packet = buildEscPosBytes(plainText, options);
  return encodeBytesToBase64(packet);
}

// ---------------------------------------------------------------------------
// Dispatch Engine (RawBT Native -> RawBT URI -> BLE -> USB Serial -> Wi-Fi TCP -> Local Bridge -> Browser)
// ---------------------------------------------------------------------------
function triggerAndroidRawBtUri(base64Payload: string): {ok: boolean; error?: string} {
  if (typeof document === 'undefined') {
    return {ok: false, error: 'Document unavailable for RawBT URI handoff.'};
  }
  try {
    const uri = `rawbt:base64,${base64Payload}`;
    const link = document.createElement('a');
    link.href = uri;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return {ok: true};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'RawBT URI handoff failed.'};
  }
}

/**
 * Attempts direct ESC/POS delivery to RawBT's local Wi-Fi/WebSocket print server
 * running at ws://localhost:40213/ (used by RawBT Android Wi-Fi mode).
 */
export async function sendToRawBtWifiWebSocket(
  escPosBytes: Uint8Array,
  wsUrl: string = RAWBT_WIFI_LOCAL_WS_URL,
  timeoutMs = 2200,
): Promise<{ok: boolean; error?: string}> {
  if (typeof WebSocket === 'undefined') {
    return {ok: false, error: 'WebSocket API unavailable in this environment.'};
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: {ok: boolean; error?: string}) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let ws: WebSocket | null = null;
    const timer = setTimeout(() => {
      try {
        ws?.close();
      } catch {
        // ignore close errors
      }
      finish({ok: false, error: `RawBT Wi-Fi server (${wsUrl}) timed out.`});
    }, timeoutMs);

    try {
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        try {
          ws?.send(escPosBytes.slice());
          clearTimeout(timer);
          setTimeout(() => {
            try {
              ws?.close();
            } catch {
              // ignore
            }
          }, 180);
          finish({ok: true});
        } catch (err) {
          clearTimeout(timer);
          finish({ok: false, error: err instanceof Error ? err.message : 'RawBT Wi-Fi send failed.'});
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        finish({ok: false, error: `Could not reach RawBT Wi-Fi server at ${wsUrl}.`});
      };
      ws.onclose = (evt) => {
        if (!settled) {
          clearTimeout(timer);
          finish({
            ok: false,
            error: evt.reason || `RawBT Wi-Fi socket closed before sending (${evt.code}).`,
          });
        }
      };
    } catch (err) {
      clearTimeout(timer);
      finish({ok: false, error: err instanceof Error ? err.message : 'RawBT Wi-Fi connection failed.'});
    }
  });
}

export async function dispatchRawBtTextPrint(params: {
  plainText: string;
  paperWidth: PaperWidthOption;
  customCols?: number;
  title: string;
  jobId?: string;
  qrOrderId?: string;
  settings?: RestaurantSettings;
  connectionMode?: PrinterConnectionMode;
  wifiConfig?: WifiPrinterConfig;
  idToken?: string;
  escPosHeaderTitle?: string;
  escPosHeaderSubtitle?: string;
  allowBrowserFallback?: boolean;
}): Promise<{
  ok: boolean;
  honestStatus: 'sent_to_rawbt' | 'printed' | 'failed';
  channel: PrinterConnectionMode;
  message: string;
  lastError?: string;
}> {
  const jobId = params.jobId || `pj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const escPosBytes = buildEscPosBytes(params.plainText, {
    title: params.escPosHeaderTitle,
    subtitle: params.escPosHeaderSubtitle,
    autoCut: true,
  });
  const base64Payload = encodeBytesToBase64(escPosBytes);

  const explicitMode = params.connectionMode;

  // Helper to dispatch via real RawBT (Capacitor native plugin, Wi-Fi Local WS 40213, then Android URI intent)
  const tryRawBtDispatch = async (): Promise<{
    ok: boolean;
    honestStatus: 'sent_to_rawbt' | 'failed';
    message: string;
    lastError?: string;
  }> => {
    const rawbtTransport = getRawBtTransportSetting();
    const capPlugin = getCapacitorRawBtPlugin();
    let lastError: string | undefined;

    const tryCapacitorPlugin = async () => {
      if (!capPlugin) return null;
      try {
        if (capPlugin.printBase64) {
          const res = await capPlugin.printBase64({base64: base64Payload, printJobId: jobId});
          if (res.status === 'sent_to_rawbt') {
            return {
              ok: true as const,
              honestStatus: 'sent_to_rawbt' as const,
              message: 'Sent to RawBT — confirm paper output on thermal printer.',
            };
          }
          lastError = res.error || 'RawBT Android app (ru.a402d.rawbtprinter) not installed or rejected print intent.';
        } else if (capPlugin.printEscPos) {
          const res = await capPlugin.printEscPos({base64Payload, plainText: params.plainText, printJobId: jobId});
          if (res.sent) {
            return {
              ok: true as const,
              honestStatus: 'sent_to_rawbt' as const,
              message: 'Sent to RawBT — confirm paper output on thermal printer.',
            };
          }
          lastError = res.error || 'RawBT bridge rejected print job.';
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'RawBT native plugin dispatch failed.';
      }
      return {
        ok: false as const,
        honestStatus: 'failed' as const,
        message: lastError || 'RawBT native dispatch failed.',
        lastError,
      };
    };

    // Explicit Wi-Fi mode goes straight to ws://localhost:40213/ with full timeout
    if (rawbtTransport === 'wifi') {
      const wsRes = await sendToRawBtWifiWebSocket(escPosBytes);
      if (wsRes.ok) {
        return {
          ok: true,
          honestStatus: 'sent_to_rawbt',
          message: 'Sent via RawBT Wi-Fi Local (ws://localhost:40213/) — confirm paper output.',
        };
      }
      return {
        ok: false,
        honestStatus: 'failed',
        message: wsRes.error || 'RawBT Wi-Fi Local server (40213) unreachable.',
        lastError: wsRes.error,
      };
    }

    // 1. In 'auto' or 'bluetooth' mode, prefer Capacitor Native RawBT Plugin first (instant, no 2.2s WS stall)
    if (capPlugin) {
      const nativeRes = await tryCapacitorPlugin();
      if (nativeRes?.ok) return nativeRes;
      if (rawbtTransport === 'bluetooth' && nativeRes) return nativeRes;
    }

    // 2. Fallback: RawBT Wi-Fi Local WebSocket probe in 'auto' mode (fast 220ms probe + negative session cache)
    if (rawbtTransport === 'auto') {
      let skipWsProbe = false;
      try {
        const skipUntil = Number(window.sessionStorage.getItem('dera_rawbt_ws_skip_until') || '0');
        if (Number.isFinite(skipUntil) && skipUntil > Date.now()) {
          skipWsProbe = true;
        }
      } catch {
        // ignore storage errors
      }
      if (!skipWsProbe) {
        const wsRes = await sendToRawBtWifiWebSocket(escPosBytes, 'ws://localhost:40213/', 220);
        if (wsRes.ok) {
          return {
            ok: true,
            honestStatus: 'sent_to_rawbt',
            message: 'Sent via RawBT Wi-Fi Local (ws://localhost:40213/) — confirm paper output.',
          };
        }
        try {
          window.sessionStorage.setItem('dera_rawbt_ws_skip_until', String(Date.now() + 180_000));
        } catch {
          // ignore
        }
        lastError = lastError || wsRes.error;
      }
    }

    // If native plugin was attempted in 'auto' mode and WS probe also failed, return the native failure honestly
    if (capPlugin && lastError) {
      return {
        ok: false,
        honestStatus: 'failed',
        message: lastError,
        lastError,
      };
    }

    // 3. Android RawBT Bluetooth Intent URI
    if (isAndroidBrowser() && typeof window !== 'undefined') {
      const uriRes = triggerAndroidRawBtUri(base64Payload);
      if (uriRes.ok) {
        return {
          ok: true,
          honestStatus: 'sent_to_rawbt',
          message: 'Handed off to RawBT Android app (ru.a402d.rawbtprinter). Confirm paper output on printer.',
        };
      }
      return {
        ok: false,
        honestStatus: 'failed',
        message: uriRes.error || 'RawBT URI intent handoff failed.',
        lastError: uriRes.error,
      };
    }

    const notAvailableErr =
      'RawBT Android app (ru.a402d.rawbtprinter) is unavailable on this non-Android device. Connect Bluetooth BLE, USB Serial, or Wi-Fi LAN TCP printer instead.' +
      (lastError ? ` (Wi-Fi probe: ${lastError})` : '');
    return {
      ok: false,
      honestStatus: 'failed',
      message: notAvailableErr,
      lastError: notAvailableErr,
    };
  };

  // Explicit Mode Routing — NEVER substitute window.print() when RawBT, BLE, USB, or Wi-Fi TCP is selected!
  if (explicitMode === 'rawbt') {
    const res = await tryRawBtDispatch();
    return {...res, channel: 'rawbt'};
  }

  if (explicitMode === 'bluetooth_ble') {
    const bleRes = await sendToBluetoothPrinter(escPosBytes);
    if (bleRes.ok) {
      return {
        ok: true,
        honestStatus: 'printed',
        channel: 'bluetooth_ble',
        message: `Printed via Bluetooth BLE (${bleRes.deviceName || 'Thermal Printer'}).`,
      };
    }
    const err = bleRes.error || 'Bluetooth BLE print failed.';
    return {ok: false, honestStatus: 'failed', channel: 'bluetooth_ble', message: err, lastError: err};
  }

  if (explicitMode === 'usb_serial') {
    const serialRes = await sendToSerialPrinter(escPosBytes);
    if (serialRes.ok) {
      return {
        ok: true,
        honestStatus: 'printed',
        channel: 'usb_serial',
        message: 'Printed directly via connected USB Serial thermal printer.',
      };
    }
    const err = serialRes.error || 'USB Serial thermal printer not connected or write failed.';
    return {ok: false, honestStatus: 'failed', channel: 'usb_serial', message: err, lastError: err};
  }

  if (explicitMode === 'wifi_lan_tcp') {
    const cfg = params.wifiConfig || getWifiPrinterConfig();
    const tcpRes = await sendToWifiLanPrinter({
      host: cfg.host,
      port: cfg.port,
      base64EscPos: base64Payload,
      idToken: params.idToken,
    });
    if (tcpRes.ok) {
      return {
        ok: true,
        honestStatus: 'printed',
        channel: 'wifi_lan_tcp',
        message: `Printed via Wi-Fi/LAN TCP (${cfg.host}:${cfg.port}).`,
      };
    }
    const baseErr = tcpRes.error || `Wi-Fi/LAN printer unreachable at ${cfg.host}:${cfg.port}.`;
    const err = baseErr.includes('RawBT Wi-Fi mode')
      ? baseErr
      : `${baseErr.replace(/\.$/, '')}. Try RawBT Wi-Fi mode on the Counter phone.`;
    return {ok: false, honestStatus: 'failed', channel: 'wifi_lan_tcp', message: err, lastError: err};
  }

  if (explicitMode === 'local_bridge') {
    const bridgeUrl = params.settings?.localBridgeUrl || '';
    if (!bridgeUrl) {
      const err = 'Local Print Bridge URL is not configured.';
      return {ok: false, honestStatus: 'failed', channel: 'local_bridge', message: err, lastError: err};
    }
    const bridgeRes = await sendToLocalPrintBridge(bridgeUrl, jobId, params.plainText);
    if (bridgeRes.ok) {
      return {
        ok: true,
        honestStatus: 'printed',
        channel: 'local_bridge',
        message: 'Printed via Local Print Bridge.',
      };
    }
    const err = bridgeRes.error || 'Local Print Bridge unreachable.';
    return {ok: false, honestStatus: 'failed', channel: 'local_bridge', message: err, lastError: err};
  }

  if (explicitMode === 'browser') {
    if (typeof document !== 'undefined') {
      const ok = triggerSystemPrintWindow(
        params.plainText,
        params.paperWidth,
        params.title,
        params.qrOrderId,
        params.customCols,
      );
      if (ok) {
        return {
          ok: true,
          honestStatus: 'sent_to_rawbt',
          channel: 'browser',
          message: 'Opened browser print dialog.',
        };
      }
    }
    const err = 'Browser print dialog unavailable.';
    return {ok: false, honestStatus: 'failed', channel: 'browser', message: err, lastError: err};
  }

  // Default Auto-Waterfall (backward-compatible for callers not passing explicit connectionMode):
  // 1. RawBT native Capacitor / Android URI
  const rawbtRes = await tryRawBtDispatch();
  if (rawbtRes.ok) {
    return {...rawbtRes, channel: 'rawbt'};
  }
  let lastError = rawbtRes.lastError;

  // 2. Paired Bluetooth BLE Thermal Printer
  const bleRes = await sendToBluetoothPrinter(escPosBytes);
  if (bleRes.ok) {
    return {
      ok: true,
      honestStatus: 'printed',
      channel: 'bluetooth_ble',
      message: `Printed via Bluetooth BLE (${bleRes.deviceName || 'Thermal Printer'}).`,
    };
  }

  // 3. Direct USB/Serial Thermal Printer
  const serialRes = await sendToSerialPrinter(escPosBytes);
  if (serialRes.ok) {
    return {
      ok: true,
      honestStatus: 'printed',
      channel: 'usb_serial',
      message: 'Printed directly via connected USB thermal printer.',
    };
  }

  // 4. Local Print Bridge (if configured)
  if (params.settings?.localBridgeUrl) {
    const bridgeRes = await sendToLocalPrintBridge(params.settings.localBridgeUrl, jobId, params.plainText);
    if (bridgeRes.ok) {
      return {
        ok: true,
        honestStatus: 'printed',
        channel: 'local_bridge',
        message: 'Printed via Local Print Bridge.',
      };
    }
    lastError = bridgeRes.error || lastError;
  }

  // 5. Optional Fallback System Print Dialog (disabled when allowBrowserFallback === false)
  if (params.allowBrowserFallback !== false && typeof document !== 'undefined') {
    const ok = triggerSystemPrintWindow(
      params.plainText,
      params.paperWidth,
      params.title,
      params.qrOrderId,
      params.customCols,
    );
    if (ok) {
      return {
        ok: true,
        honestStatus: 'sent_to_rawbt',
        channel: 'browser',
        message: 'Opened system print dialog (install RawBT on Android for direct Bluetooth/USB thermal printing).',
      };
    }
  }

  const finalError = lastError || 'No RawBT app, BLE/USB/Wi-Fi printer, or print dialog available.';
  return {
    ok: false,
    honestStatus: 'failed',
    channel: 'rawbt',
    message: finalError,
    lastError: finalError,
  };
}

export async function dispatchRawBtTestPrint(params: {
  paperWidth: PaperWidthOption;
  customCols?: number;
  settings: RestaurantSettings;
  appLabel: string;
  connectionMode?: PrinterConnectionMode;
  wifiConfig?: WifiPrinterConfig;
  idToken?: string;
}) {
  const {width, line, center} = makeLayoutHelpers(params.paperWidth, params.customCols);
  const plainText = [
    center((params.settings.name || 'DERA SHANWARI').toUpperCase()),
    center('RAWBT THERMAL TEST PRINT'),
    line,
    `Source App:  ${params.appLabel}`,
    `Paper Width: ${params.paperWidth} (${width} cols)`,
    `Mode:        ${params.connectionMode || 'auto'}`,
    `Time:        ${formatKarachiTime(new Date().toISOString())}`,
    line,
    center('1234567890 ABCDEFGHIJKLMN'),
    center('Printer Alignment OK'),
    line,
    center('Thank you!'),
  ].join('\n');

  return dispatchRawBtTextPrint({
    plainText,
    paperWidth: params.paperWidth,
    customCols: params.customCols,
    title: `RawBT-Test-${params.paperWidth}`,
    settings: params.settings,
    connectionMode: params.connectionMode,
    wifiConfig: params.wifiConfig,
    idToken: params.idToken,
  });
}

const inFlightPrintSignatures = new Set<string>();

/**
 * Triggers thermal printing with strict role gating, duplicate-print guard,
 * in-flight race mutex, controlled reprint support, honest status reporting,
 * and IndexedDB print history.
 */
export async function dispatchRawBtPrint(params: {
  order: OrderRecord;
  settings: RestaurantSettings;
  jobType: PrintJob['jobType'];
  paperWidth?: PaperWidthOption;
  customCols?: number;
  requestedByRole: AdminRole | string;
  requestedByUserId?: string;
  requestedByEmail?: string;
  requestedByName?: string;
  deviceId?: string;
  explicitReprint?: boolean;
  connectionMode?: PrinterConnectionMode;
  wifiConfig?: WifiPrinterConfig;
  idToken?: string;
  cashReceivedPkr?: number;
  changePkr?: number;
  counterLabel?: string;
  branchName?: string;
}): Promise<RawBtPrintResult> {
  // Enforce strict role check (blocks customer & rider)
  assertRoleCanPrint(params.requestedByRole);

  const orderRevision = params.order.orderRevision || 1;
  const signature = getPrintSignature(params.order.id, orderRevision, params.jobType);
  const alreadyPrinted = hasAlreadyPrintedRevision(params.order.id, orderRevision, params.jobType);
  const inFlight = inFlightPrintSignatures.has(signature);
  const effectivePaperWidth: PaperWidthOption =
    params.paperWidth || (params.settings.printerPaperWidth as PaperWidthOption) || '80mm';
  const effectiveCustomCols =
    effectivePaperWidth === 'custom' ? clampCustomPaperCols(params.customCols) : undefined;
  const effectiveDeviceId = params.deviceId || 'unknown_device';
  const safeRole = params.requestedByRole as AdminRole;

  if ((alreadyPrinted && !params.explicitReprint) || inFlight) {
    const nowIso = new Date().toISOString();
    const blockedJob: PrintJob = {
      id: `pj_blocked_${Date.now()}`,
      idempotencyKey: signature,
      orderId: params.order.id,
      orderNumber: params.order.orderNumber,
      orderRevision,
      jobType: params.jobType,
      paperWidth: effectivePaperWidth,
      ...(effectiveCustomCols ? {customCols: effectiveCustomCols} : {}),
      printerTarget: 'RawBT Thermal Printer',
      channel: params.connectionMode || 'rawbt',
      status: 'sent_to_rawbt',
      isDuplicate: true,
      isReprint: false,
      requestedByRole: safeRole,
      requestedByUserId: params.requestedByUserId,
      requestedByEmail: params.requestedByEmail,
      requestedByName: params.requestedByName,
      deviceId: effectiveDeviceId,
      payloadText: '',
      attempts: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return {
      job: blockedJob,
      ok: false,
      duplicateBlocked: true,
      honestStatus: 'sent_to_rawbt',
      channel: params.connectionMode || 'rawbt',
      message: inFlight
        ? `Print job already sending for #${params.order.orderNumber}. Please wait a moment.`
        : `Already printed revision ${orderRevision} for #${params.order.orderNumber}. Tap "Reprint" explicitly to print another copy.`,
    };
  }

  const isReprint = Boolean(params.explicitReprint || alreadyPrinted);
  const payloadText = formatThermalTemplate({
    order: params.order,
    settings: params.settings,
    jobType: params.jobType,
    paperWidth: effectivePaperWidth,
    customCols: effectiveCustomCols,
    isReprint,
    waiterName: params.requestedByName || params.order.serverName,
    cashierName: params.requestedByName || params.order.serverName,
    counterLabel: params.counterLabel,
    cashReceivedPkr: params.cashReceivedPkr,
    changePkr: params.changePkr,
    branchName: params.branchName,
  });

  const nowIso = new Date().toISOString();
  const jobId = `pj_${safeRole}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const idempotencyKey = isReprint ? `${signature}:reprint:${Date.now()}` : signature;

  inFlightPrintSignatures.add(signature);
  let dispatchRes: Awaited<ReturnType<typeof dispatchRawBtTextPrint>>;
  try {
    dispatchRes = await dispatchRawBtTextPrint({
      plainText: payloadText,
      paperWidth: effectivePaperWidth,
      customCols: effectiveCustomCols,
      title: `${params.order.orderNumber}-${params.jobType}`,
      jobId,
      qrOrderId:
        params.jobType === 'customer_receipt' ||
        params.jobType === 'duplicate_receipt' ||
        params.jobType === 'counter_pos_receipt'
          ? params.order.id
          : undefined,
      settings: params.settings,
      connectionMode: params.connectionMode,
      wifiConfig: params.wifiConfig,
      idToken: params.idToken,
    });
  } finally {
    inFlightPrintSignatures.delete(signature);
  }

  if (dispatchRes.ok) {
    recordPrintedSignature(signature, jobId);
  }

  const printerTargetLabel =
    dispatchRes.channel === 'rawbt'
      ? 'RawBT Thermal Printer'
      : dispatchRes.channel === 'bluetooth_ble'
        ? 'Bluetooth BLE Thermal'
        : dispatchRes.channel === 'usb_serial'
          ? 'USB Serial Thermal'
          : dispatchRes.channel === 'wifi_lan_tcp'
            ? 'Wi-Fi / LAN TCP Printer'
            : dispatchRes.channel === 'local_bridge'
              ? 'Local Print Bridge'
              : 'Browser Print Dialog';

  const job: PrintJob = {
    id: jobId,
    idempotencyKey,
    orderId: params.order.id,
    orderNumber: params.order.orderNumber,
    orderRevision,
    jobType: params.jobType,
    paperWidth: effectivePaperWidth,
    ...(effectiveCustomCols ? {customCols: effectiveCustomCols} : {}),
    printerTarget: printerTargetLabel,
    channel: dispatchRes.channel,
    status: dispatchRes.honestStatus,
    isDuplicate: isReprint,
    isReprint,
    requestedByRole: safeRole,
    requestedByUserId: params.requestedByUserId,
    requestedByEmail: params.requestedByEmail,
    requestedByName: params.requestedByName,
    deviceId: effectiveDeviceId,
    payloadText,
    attempts: 1,
    ...(dispatchRes.lastError ? {lastError: dispatchRes.lastError} : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  void savePrintHistoryRecord(job).catch(() => {});

  return {
    job,
    ok: dispatchRes.ok,
    honestStatus: dispatchRes.honestStatus,
    channel: dispatchRes.channel,
    message:
      dispatchRes.channel === 'rawbt' && dispatchRes.ok
        ? `Sent to RawBT (${isReprint ? 'Reprint' : 'Original'}) — confirm paper on thermal printer.`
        : dispatchRes.message,
  };
}
