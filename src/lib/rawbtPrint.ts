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
import {sendToLocalPrintBridge, sendToSerialPrinter, triggerSystemPrintWindow} from './printer';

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
  channel: 'rawbt' | 'usb_serial' | 'local_bridge' | 'browser';
  message: string;
}

export interface RawBtAvailabilityStatus {
  hasNativePlugin: boolean;
  rawbtInstalled: boolean;
  isAndroidBrowser: boolean;
  packageName: string;
  summary: string;
}

const PRINTED_SIGNATURE_STORE_KEY = 'dera_printed_job_signatures_v1';
const PAPER_WIDTH_STORE_KEY = 'dera_rawbt_paper_width_v1';

export function getPaperWidthSetting(): '58mm' | '80mm' {
  try {
    const raw = localStorage.getItem(PAPER_WIDTH_STORE_KEY);
    return raw === '58mm' ? '58mm' : '80mm';
  } catch {
    return '80mm';
  }
}

export function setPaperWidthSetting(width: '58mm' | '80mm'): void {
  try {
    localStorage.setItem(PAPER_WIDTH_STORE_KEY, width);
  } catch {
    // ignore storage errors
  }
}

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
    const map = readPrintedSignatures();
    map[signature] = {jobId, printedAt: new Date().toISOString()};
    const entries = Object.entries(map);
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
          : 'RawBT Android app (ru.a402d.rawbtprinter) is NOT installed on this device. Install RawBT or use Browser Print.',
      };
    } catch {
      return {
        hasNativePlugin: true,
        rawbtInstalled: false,
        isAndroidBrowser: androidWeb,
        packageName: 'ru.a402d.rawbtprinter',
        summary: 'Native bridge present, RawBT check failed — fallback print paths remain active.',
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
      : 'Desktop / Browser mode: uses USB Serial Thermal, Local Print Bridge, or Browser Print Dialog.',
  };
}

/**
 * Formats a clean thermal Kitchen Ticket (KOT) — intentionally omits customer phone/address PII
 * and focuses on order #, type, table/guests, items, add-on marker, and kitchen notes.
 */
export function formatThermalKitchenTicket(
  order: OrderRecord,
  paperWidth: '58mm' | '80mm',
  options?: {isReprint?: boolean; isAddOnOnly?: boolean},
): string {
  const width = paperWidth === '58mm' ? 32 : 46;
  const line = '-'.repeat(width);
  const center = (text: string) => {
    const clean = text.slice(0, width);
    const pad = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(pad) + clean;
  };
  const out: string[] = [];

  out.push(center('DERA SHANWARI'));
  out.push(center(options?.isAddOnOnly ? '*** ADD-ON KITCHEN TICKET ***' : 'KITCHEN TICKET / KOT'));
  if (options?.isReprint) {
    out.push(center('*** REPRINT COPY ***'));
  }
  if (order.offlinePriceSnapshot || order.pendingSync) {
    out.push(center('[OFFLINE QUEUED — SYNC PENDING]'));
  }
  out.push(line);
  out.push(`Order:   #${order.orderNumber}`);
  out.push(`Type:    ${order.orderType.replace('_', ' ').toUpperCase()}`);
  out.push(`Source:  ${order.channel.replace('_', ' ').toUpperCase()}`);
  out.push(`Time:    ${formatKarachiTime(order.createdAt)}`);
  if (order.tableLabel) {
    out.push(`Table:   ${order.tableLabel}${order.guestCount ? ` (${order.guestCount} Guests)` : ''}`);
  }
  if (order.serverName) {
    out.push(`Staff:   ${order.serverName}`);
  }
  out.push(line);

  const itemsToPrint =
    options?.isAddOnOnly && order.lastAddOnItems && order.lastAddOnItems.length > 0
      ? order.lastAddOnItems
      : order.items || [];

  for (const item of itemsToPrint) {
    const prefix = options?.isAddOnOnly ? '+ ' : '';
    out.push(`${prefix}${item.quantity}x ${item.name}`);
    if (item.modifiers?.length) {
      out.push(`   + ${item.modifiers.map((m) => m.name).join(', ')}`);
    }
    if (item.note) {
      out.push(`   * ${item.note}`);
    }
  }

  if (order.notes) {
    out.push(line);
    out.push(`NOTE: ${order.notes}`);
  }
  out.push(line);
  out.push(center(`Rev ${order.orderRevision || 1} · ${new Date().toLocaleTimeString('en-PK', {hour: '2-digit', minute: '2-digit'})}`));
  return out.join('\n');
}

/**
 * Formats a clean thermal Customer Receipt for Counter App / RawBT.
 */
export function formatThermalCustomerReceipt(
  order: OrderRecord,
  settings: RestaurantSettings,
  options?: {isReprint?: boolean},
): string {
  const width = (settings.printerPaperWidth || '80mm') === '58mm' ? 32 : 46;
  const line = '-'.repeat(width);
  const center = (text: string) => {
    const clean = text.slice(0, width);
    const pad = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(pad) + clean;
  };
  const row = (left: string, right: string) => {
    const maxL = Math.max(4, width - right.length - 1);
    const l = left.slice(0, maxL);
    const gap = Math.max(1, width - l.length - right.length);
    return l + ' '.repeat(gap) + right;
  };

  const out: string[] = [];
  out.push(center((settings.name || 'DERA SHANWARI').toUpperCase()));
  if (settings.address) out.push(center(settings.address));
  if (settings.phone || settings.officialWhatsApp) {
    out.push(center(`Tel: ${settings.phone || settings.officialWhatsApp}`));
  }
  out.push(line);
  out.push(center(options?.isReprint ? '*** REPRINT RECEIPT ***' : 'CUSTOMER RECEIPT'));
  out.push(line);
  out.push(row(`Order: #${order.orderNumber}`, order.orderType.replace('_', ' ').toUpperCase()));
  out.push(`Time:  ${formatKarachiTime(order.createdAt)}`);
  if (order.tableLabel) {
    out.push(`Table: ${order.tableLabel}${order.guestCount ? ` · ${order.guestCount} Guests` : ''}`);
  }
  if (order.customerName) out.push(`Customer: ${order.customerName}`);
  if (order.customerPhone) out.push(`Phone:    ${order.customerPhone}`);
  if (order.deliveryAddress) out.push(`Address:  ${order.deliveryAddress}`);
  out.push(line);

  for (const item of order.items || []) {
    out.push(row(`${item.quantity}x ${item.name}`, formatPkr(item.lineTotalPkr)));
    if (item.note) out.push(`   * ${item.note}`);
  }
  out.push(line);
  out.push(row('Subtotal', formatPkr(order.subtotalPkr)));
  if (order.discountPkr > 0) out.push(row('Discount', `-${formatPkr(order.discountPkr)}`));
  if (order.taxPkr > 0) out.push(row('Tax', formatPkr(order.taxPkr)));
  if (order.deliveryFeePkr > 0) out.push(row('Delivery Fee', formatPkr(order.deliveryFeePkr)));
  if (order.extraChargesPkr > 0) out.push(row('Extra Charges', formatPkr(order.extraChargesPkr)));
  out.push(line);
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
  if (order.offlinePriceSnapshot) {
    out.push(center('Offline Menu Price Snapshot'));
  }
  out.push(line);
  out.push(center(settings.receiptFooter || 'Thank you for dining with Dera Shanwari!'));
  return out.join('\n');
}

export function formatCustomerKhataStatementText(params: {
  customer: CustomerRecord;
  transactions: KhataTransaction[];
  settings: RestaurantSettings;
  paperWidth: '58mm' | '80mm';
  fromDate?: string;
  toDate?: string;
}): string {
  const width = params.paperWidth === '58mm' ? 32 : 46;
  const line = '-'.repeat(width);
  const center = (text: string) => {
    const clean = text.slice(0, width);
    const pad = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(pad) + clean;
  };
  const row = (left: string, right: string) => {
    const maxL = Math.max(4, width - right.length - 1);
    const l = left.slice(0, maxL);
    const gap = Math.max(1, width - l.length - right.length);
    return l + ' '.repeat(gap) + right;
  };

  const out: string[] = [];
  out.push(center((params.settings.name || 'DERA SHANWARI').toUpperCase()));
  out.push(center('CUSTOMER KHATA / UDHAAR STATEMENT'));
  out.push(line);
  out.push(`Customer: ${params.customer.name}`);
  out.push(`Phone:    ${params.customer.phone || '—'}`);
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
      out.push(row(`${formatKarachiTime(tx.createdAt).slice(0, 12)} ${label}${orderTag}`, `${sign}${formatPkr(tx.amountPkr)}`));
      out.push(row(`  Bal: ${formatPkr(tx.balanceAfterPkr)}`, tx.paymentMethod || ''));
    }
  }
  out.push(line);
  out.push(center(params.settings.receiptFooter || 'Thank you for dining with Dera Shanwari!'));
  return out.join('\n');
}

export function buildEscPosBase64(plainText: string): string {
  const encoder = new TextEncoder();
  const initBytes = new Uint8Array([0x1b, 0x40]); // ESC @ initialize printer
  const bodyBytes = encoder.encode(`${plainText}\n\n\n\n`);
  const cutBytes = new Uint8Array([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 partial cut
  const packet = new Uint8Array(initBytes.length + bodyBytes.length + cutBytes.length);
  packet.set(initBytes, 0);
  packet.set(bodyBytes, initBytes.length);
  packet.set(cutBytes, initBytes.length + bodyBytes.length);

  let binary = '';
  for (let i = 0; i < packet.length; i++) {
    binary += String.fromCharCode(packet[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(packet).toString('base64');
}

export async function dispatchRawBtTextPrint(params: {
  plainText: string;
  paperWidth: '58mm' | '80mm';
  title: string;
  jobId?: string;
  qrOrderId?: string;
  settings?: RestaurantSettings;
}): Promise<{
  ok: boolean;
  honestStatus: 'sent_to_rawbt' | 'printed' | 'failed';
  channel: 'rawbt' | 'usb_serial' | 'local_bridge' | 'browser';
  message: string;
  lastError?: string;
}> {
  const jobId = params.jobId || `pj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const base64Payload = buildEscPosBase64(params.plainText);

  let honestStatus: 'sent_to_rawbt' | 'printed' | 'failed' = 'failed';
  let channel: 'rawbt' | 'usb_serial' | 'local_bridge' | 'browser' = 'rawbt';
  let lastError: string | undefined;
  let message = '';

  // 1. Native Capacitor RawBT Android Bridge (`RawBtPrintPlugin.java`: `printBase64`)
  const capPlugin = getCapacitorRawBtPlugin();
  if (capPlugin) {
    try {
      if (capPlugin.printBase64) {
        const res = await capPlugin.printBase64({base64: base64Payload, printJobId: jobId});
        if (res.status === 'sent_to_rawbt') {
          honestStatus = 'sent_to_rawbt';
          channel = 'rawbt';
          message = 'Sent to RawBT — confirm paper output on thermal printer.';
        } else {
          lastError = res.error || 'RawBT Android app not installed or rejected print intent.';
        }
      } else if (capPlugin.printEscPos) {
        const res = await capPlugin.printEscPos({base64Payload, plainText: params.plainText, printJobId: jobId});
        if (res.sent) {
          honestStatus = 'sent_to_rawbt';
          channel = 'rawbt';
          message = 'Sent to RawBT — confirm paper output on thermal printer.';
        } else {
          lastError = res.error || 'RawBT bridge rejected print job.';
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'RawBT native plugin dispatch failed.';
    }
  }

  // 2. Android Browser RawBT URI Scheme (`rawbt:base64,...`)
  if (honestStatus === 'failed' && !capPlugin && isAndroidBrowser() && typeof window !== 'undefined') {
    try {
      const uri = `rawbt:base64,${base64Payload}`;
      const link = document.createElement('a');
      link.href = uri;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      honestStatus = 'sent_to_rawbt';
      channel = 'rawbt';
      message = 'Handed off to RawBT Android app.';
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'RawBT URI handoff failed.';
    }
  }

  // 3. Direct USB/Serial Thermal Printer (Desktop/Android Chrome Web Serial)
  if (honestStatus === 'failed') {
    const serialRes = await sendToSerialPrinter(params.plainText);
    if (serialRes.ok) {
      honestStatus = 'printed';
      channel = 'usb_serial';
      lastError = undefined;
      message = 'Printed directly via connected USB thermal printer.';
    }
  }

  // 4. Local Print Bridge (if configured)
  if (honestStatus === 'failed' && params.settings?.localBridgeUrl) {
    const bridgeRes = await sendToLocalPrintBridge(params.settings.localBridgeUrl, jobId, params.plainText);
    if (bridgeRes.ok) {
      honestStatus = 'printed';
      channel = 'local_bridge';
      lastError = undefined;
      message = 'Printed via Local Print Bridge.';
    }
  }

  // 5. Fallback System Print Dialog (works offline in browser previews / non-RawBT tablets)
  if (honestStatus === 'failed' && typeof document !== 'undefined') {
    const ok = triggerSystemPrintWindow(
      params.plainText,
      params.paperWidth,
      params.title,
      params.qrOrderId,
    );
    if (ok) {
      honestStatus = 'sent_to_rawbt';
      channel = 'browser';
      lastError = undefined;
      message = 'Opened system print dialog (install RawBT on Android for direct Bluetooth/USB thermal printing).';
    } else {
      lastError = lastError || 'No RawBT app, USB printer, or print dialog available.';
      message = lastError;
    }
  }

  return {
    ok: honestStatus !== 'failed',
    honestStatus,
    channel,
    message: message || lastError || 'Print failed',
    lastError,
  };
}

export async function dispatchRawBtTestPrint(params: {
  paperWidth: '58mm' | '80mm';
  settings: RestaurantSettings;
  appLabel: string;
}) {
  const width = params.paperWidth === '58mm' ? 32 : 46;
  const line = '-'.repeat(width);
  const center = (text: string) => {
    const clean = text.slice(0, width);
    const pad = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(pad) + clean;
  };
  const plainText = [
    center((params.settings.name || 'DERA SHANWARI').toUpperCase()),
    center('RAWBT THERMAL TEST PRINT'),
    line,
    `Source App:  ${params.appLabel}`,
    `Paper Width: ${params.paperWidth} (${width} cols)`,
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
    title: `RawBT-Test-${params.paperWidth}`,
    settings: params.settings,
  });
}

/**
 * Triggers RawBT Android app via native Capacitor plugin (`RawBtPrint.printBase64`)
 * or official `rawbt:base64,...` URI scheme on Android browsers.
 * Honestly reports `sent_to_rawbt` — never falsely claims physical paper came out
 * unless a direct bridge/serial confirmation is returned.
 */
export async function dispatchRawBtPrint(params: {
  order: OrderRecord;
  settings: RestaurantSettings;
  jobType: PrintJob['jobType'];
  paperWidth?: '58mm' | '80mm';
  requestedByRole: AdminRole;
  requestedByUserId?: string;
  requestedByEmail?: string;
  requestedByName?: string;
  deviceId?: string;
  explicitReprint?: boolean;
}): Promise<RawBtPrintResult> {
  const orderRevision = params.order.orderRevision || 1;
  const signature = getPrintSignature(params.order.id, orderRevision, params.jobType);
  const alreadyPrinted = hasAlreadyPrintedRevision(params.order.id, orderRevision, params.jobType);
  const effectivePaperWidth = params.paperWidth || params.settings.printerPaperWidth || '80mm';
  const effectiveDeviceId = params.deviceId || 'unknown_device';

  if (alreadyPrinted && !params.explicitReprint) {
    const nowIso = new Date().toISOString();
    const blockedJob: PrintJob = {
      id: `pj_blocked_${Date.now()}`,
      idempotencyKey: signature,
      orderId: params.order.id,
      orderNumber: params.order.orderNumber,
      orderRevision,
      jobType: params.jobType,
      paperWidth: effectivePaperWidth,
      printerTarget: 'RawBT Thermal Printer',
      channel: 'rawbt',
      status: 'sent_to_rawbt',
      isDuplicate: true,
      isReprint: false,
      requestedByRole: params.requestedByRole,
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
      channel: 'rawbt',
      message: `Already printed revision ${orderRevision} for #${params.order.orderNumber}. Tap "Reprint" explicitly to print another copy.`,
    };
  }

  const isReprint = Boolean(params.explicitReprint || alreadyPrinted);
  const paperWidth = effectivePaperWidth;
  const effectiveSettings = {...params.settings, printerPaperWidth: paperWidth};
  const payloadText =
    params.jobType === 'kitchen_ticket' || params.jobType === 'kitchen_addon_ticket'
      ? formatThermalKitchenTicket(params.order, paperWidth, {
          isReprint,
          isAddOnOnly: params.jobType === 'kitchen_addon_ticket',
        })
      : formatThermalCustomerReceipt(params.order, effectiveSettings, {isReprint});

  const nowIso = new Date().toISOString();
  const jobId = `pj_${params.requestedByRole}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const idempotencyKey = isReprint ? `${signature}:reprint:${Date.now()}` : signature;

  const dispatchRes = await dispatchRawBtTextPrint({
    plainText: payloadText,
    paperWidth,
    title: `${params.order.orderNumber}-${params.jobType}`,
    jobId,
    qrOrderId:
      params.jobType === 'customer_receipt' || params.jobType === 'duplicate_receipt'
        ? params.order.id
        : undefined,
    settings: params.settings,
  });

  if (dispatchRes.ok) {
    recordPrintedSignature(signature, jobId);
  }

  const job: PrintJob = {
    id: jobId,
    idempotencyKey,
    orderId: params.order.id,
    orderNumber: params.order.orderNumber,
    orderRevision,
    jobType: params.jobType,
    paperWidth,
    printerTarget:
      dispatchRes.channel === 'rawbt'
        ? 'RawBT Thermal Printer'
        : dispatchRes.channel === 'usb_serial'
          ? 'USB Serial Thermal'
          : dispatchRes.channel === 'local_bridge'
            ? 'Local Print Bridge'
            : 'Browser Print Dialog',
    channel: dispatchRes.channel,
    status: dispatchRes.honestStatus,
    isDuplicate: isReprint,
    isReprint,
    requestedByRole: params.requestedByRole,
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
