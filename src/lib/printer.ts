import QRCode from 'qrcode';
import type {OrderRecord, PrintJob, ReceiptSectionKey, ReceiptTemplateConfig, RestaurantSettings} from '../types';
import {formatKarachiTime, formatPkr} from './format';
import {computeOrderPaymentSummary} from './paymentLedger';
import {getApiBaseUrl} from './apiClient';

export type PaperWidthOption = '56mm' | '58mm' | '80mm' | 'custom';
export type PrinterConnectionMode =
  | 'rawbt'
  | 'bluetooth_ble'
  | 'usb_serial'
  | 'wifi_lan_tcp'
  | 'local_bridge'
  | 'browser';

export const PAPER_WIDTH_COLUMNS: Record<'56mm' | '58mm' | '80mm', number> = {
  '56mm': 30,
  '58mm': 32,
  '80mm': 46,
};

export function clampCustomPaperCols(customCols?: number): number {
  const numeric = Number(customCols);
  if (!Number.isFinite(numeric) || numeric <= 0) return 32;
  return Math.min(64, Math.max(24, Math.round(numeric)));
}

export function resolvePaperColumns(paperWidth?: PaperWidthOption | string, customCols?: number): number {
  if (paperWidth === '56mm') return PAPER_WIDTH_COLUMNS['56mm'];
  if (paperWidth === '58mm') return PAPER_WIDTH_COLUMNS['58mm'];
  if (paperWidth === '80mm') return PAPER_WIDTH_COLUMNS['80mm'];
  if (paperWidth === 'custom') return clampCustomPaperCols(customCols);
  return PAPER_WIDTH_COLUMNS['80mm'];
}

export const DEFAULT_RECEIPT_TEMPLATE: ReceiptTemplateConfig = {
  headerTitle: 'DERA SHANWARI',
  headerUrduName: 'دیره شنوار',
  headerSubtitle: 'Restaurant & Fast Food',
  headerPhone: '',
  topBannerText: 'Bismillah-ir-Rahman-ir-Rahim',
  kitchenHeaderTitle: 'KITCHEN TOKEN / PARCHI',
  preItemsNote: '',
  postTotalNote: '',
  footerText: 'Thank you for dining with Dera Shanwari!',
  urduGreeting: 'خوش آمدید - شکریہ',
  showBrandHeader: true,
  showAddress: true,
  showPhone: true,
  showOrderNumber: true,
  showOrderType: true,
  showChannel: true,
  showTableAndGuests: true,
  showDateTime: true,
  showCustomerName: true,
  showCustomerPhone: true,
  showCustomerAddress: true,
  showItemNotes: true,
  showItemModifiers: true,
  showItemPricesOnCustomer: true,
  showItemPricesOnKitchen: false,
  showSubtotalBreakdown: true,
  showPaymentMethod: true,
  showRiderDetails: true,
  showUrduGreeting: false,
  showTopBanner: false,
  showPreItemsNote: false,
  showPostTotalNote: false,
  showFooter: true,
  printKitchenBeforeCustomer: true,
  sectionOrder: [
    'topBanner',
    'orderMeta',
    'customerInfo',
    'items',
    'totals',
    'paymentInfo',
    'riderInfo',
    'bottomNote',
  ],
};

export function mergeReceiptTemplate(settings: RestaurantSettings): ReceiptTemplateConfig {
  return {
    ...DEFAULT_RECEIPT_TEMPLATE,
    headerTitle: settings.name ? settings.name.toUpperCase() : DEFAULT_RECEIPT_TEMPLATE.headerTitle,
    headerUrduName: settings.urduName || DEFAULT_RECEIPT_TEMPLATE.headerUrduName,
    headerSubtitle: settings.descriptor || DEFAULT_RECEIPT_TEMPLATE.headerSubtitle,
    headerPhone: settings.phone || settings.officialWhatsApp || '',
    footerText: settings.receiptFooter || DEFAULT_RECEIPT_TEMPLATE.footerText,
    ...(settings.receiptTemplate || {}),
    sectionOrder:
      settings.receiptTemplate?.sectionOrder && settings.receiptTemplate.sectionOrder.length > 0
        ? settings.receiptTemplate.sectionOrder
        : DEFAULT_RECEIPT_TEMPLATE.sectionOrder,
  };
}

export function formatReceiptText(
  order: OrderRecord,
  settings: RestaurantSettings,
  jobType: PrintJob['jobType'],
  isDuplicate = false,
  options?: {
    paperWidth?: PaperWidthOption;
    customCols?: number;
    cashierName?: string;
    cashReceivedPkr?: number;
    changePkr?: number;
  },
): string {
  const tpl = mergeReceiptTemplate(settings);
  const width = resolvePaperColumns(options?.paperWidth || settings.printerPaperWidth, options?.customCols);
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

  const isKitchenAddOn = jobType === 'kitchen_addon_ticket';
  const isKitchen = jobType === 'kitchen_ticket' || isKitchenAddOn;
  const isWaiterOrder = jobType === 'waiter_table_order';
  const isRiderSlip = jobType === 'rider_delivery_slip';
  const isCounterPos = jobType === 'counter_pos_receipt';
  const out: string[] = [];

  if (tpl.showBrandHeader) {
    if (tpl.headerTitle) out.push(center(tpl.headerTitle.toUpperCase()));
    if (tpl.headerSubtitle && !isKitchen && !isWaiterOrder) out.push(center(tpl.headerSubtitle));
    if (tpl.headerUrduName && !isKitchen && !isWaiterOrder && !isRiderSlip) out.push(center(tpl.headerUrduName));
  }
  if (tpl.showAddress && settings.address && !isKitchen && !isWaiterOrder) {
    out.push(center(settings.address));
  }
  const phoneToShow = tpl.headerPhone || settings.phone || settings.officialWhatsApp;
  if (tpl.showPhone && phoneToShow && !isKitchen) {
    out.push(center(`Tel: ${phoneToShow}`));
  }

  out.push(line);
  if (isDuplicate || jobType === 'duplicate_receipt') {
    out.push(center('*** DUPLICATE COPY ***'));
    out.push(line);
  }
  if (isKitchenAddOn) {
    out.push(center('*** ADDED ITEMS - KITCHEN TICKET ***'));
    out.push(center('NEW ITEMS ONLY (DO NOT RECOOK OLD)'));
  } else if (isKitchen) {
    out.push(center(tpl.kitchenHeaderTitle || 'KITCHEN TICKET / TOKEN'));
  } else if (isWaiterOrder) {
    out.push(center('WAITER TABLE ORDER'));
  } else if (isRiderSlip) {
    out.push(center('RIDER DELIVERY / COD SLIP'));
  } else if (isCounterPos) {
    out.push(center('COUNTER POS RECEIPT'));
  } else {
    out.push(center('CUSTOMER RECEIPT'));
  }
  out.push(line);

  const renderSection = (section: ReceiptSectionKey) => {
    if (section === 'topBanner') {
      if (!isKitchen && !isWaiterOrder && !isRiderSlip && tpl.showTopBanner && tpl.topBannerText.trim()) {
        out.push(center(tpl.topBannerText.trim()));
        out.push(line);
      }
      return;
    }

    if (section === 'orderMeta') {
      const metaLines: string[] = [];
      const orderTypeLabel = String(order.orderType || 'delivery').replace(/_/g, ' ').toUpperCase();
      const orderNumLabel = String(order.orderNumber || order.id || '');
      if (tpl.showOrderNumber && tpl.showOrderType) {
        metaLines.push(row(`Order: ${orderNumLabel}`, orderTypeLabel));
      } else if (tpl.showOrderNumber) {
        metaLines.push(`Order: ${orderNumLabel}`);
      } else if (tpl.showOrderType) {
        metaLines.push(`Type:  ${orderTypeLabel}`);
      }
      if (tpl.showChannel) {
        metaLines.push(`Channel: ${String(order.channel || 'pos_walkin').replace(/_/g, ' ').toUpperCase()}`);
      }
      if (tpl.showDateTime) {
        metaLines.push(`Time:  ${formatKarachiTime(order.createdAt)}`);
      }
      if (tpl.showTableAndGuests && (order.tableLabel || order.guestCount)) {
        const tbl = order.tableLabel || 'Table';
        const g = order.guestCount ? ` · ${order.guestCount} Guests` : '';
        metaLines.push(`Table: ${tbl}${g}`);
      }
      if (isWaiterOrder && order.serverName) {
        metaLines.push(`Waiter: ${order.serverName}`);
      }
      if (isCounterPos && (options?.cashierName || order.serverName)) {
        metaLines.push(`Cashier: ${options?.cashierName || order.serverName}`);
      }
      if (metaLines.length > 0) {
        out.push(...metaLines);
        out.push(line);
      }
      return;
    }

    if (section === 'customerInfo') {
      if (isKitchen || isWaiterOrder) return;
      const custLines: string[] = [];
      if (tpl.showCustomerName && order.customerName) {
        custLines.push(`Customer: ${order.customerName}`);
      }
      if (tpl.showCustomerPhone && order.customerPhone) {
        custLines.push(`Phone:    ${order.customerPhone}`);
      }
      if (tpl.showCustomerAddress && order.deliveryAddress) {
        custLines.push(`Address:  ${order.deliveryAddress}`);
      }
      if (tpl.showCustomerAddress && order.deliveryInstructions) {
        custLines.push(`Note:     ${order.deliveryInstructions}`);
      }
      if (custLines.length > 0) {
        out.push(...custLines);
        out.push(line);
      }
      return;
    }

    if (section === 'items') {
      if (tpl.showPreItemsNote && tpl.preItemsNote.trim()) {
        out.push(center(tpl.preItemsNote.trim()));
      }
      // Kitchen tickets and waiter table orders NEVER print prices
      const showPrice = isKitchen || isWaiterOrder ? false : tpl.showItemPricesOnCustomer;
      const itemsToPrint =
        isKitchenAddOn && order.lastAddOnItems && order.lastAddOnItems.length > 0
          ? order.lastAddOnItems
          : order.items || [];
      for (const item of itemsToPrint) {
        const prefix = isKitchenAddOn ? '+ ' : '';
        if (showPrice) {
          out.push(row(`${prefix}${item.quantity}x ${item.name}`, formatPkr(item.lineTotalPkr)));
        } else {
          out.push(`${prefix}${item.quantity}x ${item.name}`);
        }
        if (tpl.showItemModifiers && item.modifiers?.length) {
          out.push(`   + ${item.modifiers.map((m) => m.name).join(', ')}`);
        }
        if (tpl.showItemNotes && item.note) {
          out.push(`   * ${item.note}`);
        }
      }
      if (order.notes) {
        out.push(`ORDER NOTE: ${order.notes}`);
      }
      out.push(line);
      return;
    }

    if (section === 'totals') {
      if (isKitchen || isWaiterOrder) return;
      const summary = computeOrderPaymentSummary(order);
      if (isRiderSlip) {
        out.push(row('TOTAL BILL', formatPkr(summary.totalBillPkr)));
        out.push(row('PAID', formatPkr(summary.totalValidPaidPkr)));
        out.push(row('AMOUNT TO COLLECT', formatPkr(summary.remainingBalancePkr)));
        out.push(line);
        return;
      }
      if (tpl.showSubtotalBreakdown) {
        out.push(row('Subtotal', formatPkr(order.subtotalPkr)));
        if (order.discountPkr > 0) out.push(row('Discount', `-${formatPkr(order.discountPkr)}`));
        if (order.taxPkr > 0) out.push(row('Tax', formatPkr(order.taxPkr)));
        if (order.deliveryFeePkr > 0) out.push(row('Delivery Fee', formatPkr(order.deliveryFeePkr)));
        if (order.extraChargesPkr > 0) out.push(row('Extra Charges', formatPkr(order.extraChargesPkr)));
        out.push(line);
      }
      out.push(row('TOTAL BILL', formatPkr(summary.totalBillPkr)));
      out.push(row('Amount Received', formatPkr(options?.cashReceivedPkr ?? summary.totalValidPaidPkr)));
      if (summary.methodBreakdown.length > 1) {
        for (const m of summary.methodBreakdown) {
          out.push(row(`  - ${m.method}`, formatPkr(m.amountPkr)));
        }
      }
      if (summary.creditTransferredPkr > 0) {
        out.push(row('Transferred to Khata', formatPkr(summary.creditTransferredPkr)));
      }
      if (summary.totalRefundedPkr > 0) {
        out.push(row('Refunded / Reversed', `-${formatPkr(summary.totalRefundedPkr)}`));
      }
      if (typeof options?.changePkr === 'number' && options.changePkr > 0) {
        out.push(row('Change Returned', formatPkr(options.changePkr)));
      }
      out.push(row('Remaining Balance', formatPkr(summary.remainingBalancePkr)));
      out.push(line);
      return;
    }

    if (section === 'paymentInfo') {
      if (isKitchen || isWaiterOrder || !tpl.showPaymentMethod) return;
      const summary = computeOrderPaymentSummary(order);
      const statusText = String(summary.paymentStatusNormalized || 'unpaid').replace(/_/g, ' ');
      const methodLabel =
        summary.methodBreakdown.length > 1
          ? summary.methodBreakdown.map((m) => m.method).join(' + ')
          : order.paymentMethod || 'Cash';
      out.push(row('Payment Status', statusText));
      out.push(row('Method(s)', methodLabel));
      if (order.paymentVerificationStatus && order.paymentVerificationStatus !== 'not_required') {
        out.push(`Verification: ${String(order.paymentVerificationStatus).replace(/_/g, ' ').toUpperCase()}`);
      }
      if (order.transactionId) {
        out.push(`TID: ${order.transactionId}`);
      }
      out.push(line);
      return;
    }

    if (section === 'riderInfo') {
      if (isKitchen || isWaiterOrder) return;
      if (!tpl.showRiderDetails || (!order.riderName && !order.riderPhone)) return;
      out.push(`Rider: ${order.riderName || ''}${order.riderPhone ? ` (${order.riderPhone})` : ''}`.trim());
      out.push(line);
      return;
    }

    if (section === 'bottomNote') {
      if (tpl.showPostTotalNote && tpl.postTotalNote.trim()) {
        out.push(center(tpl.postTotalNote.trim()));
      }
      if (!isKitchen && !isWaiterOrder && !isRiderSlip && tpl.showUrduGreeting && tpl.urduGreeting.trim()) {
        out.push(center(tpl.urduGreeting.trim()));
      }
      if (!isKitchen && !isWaiterOrder && tpl.showFooter && (tpl.footerText || settings.receiptFooter)) {
        out.push(center((tpl.footerText || settings.receiptFooter).trim()));
      }
      if (!isKitchen && !isWaiterOrder && !isRiderSlip) {
        out.push(line);
        out.push(center('ONLINE TRACKING & QR DETAILS'));
        out.push(center(`https://derashanwariss.cc.cd/order/${order.id}`));
        out.push(center('(Scan QR to view full order details & info)'));
      }
    }
  };

  for (const section of tpl.sectionOrder) {
    renderSection(section);
  }

  return out.join('\n');
}

export async function checkLocalPrintBridge(bridgeUrl: string): Promise<{online: boolean; printer?: string; error?: string}> {
  if (!bridgeUrl) return {online: false, error: 'Bridge URL not set'};
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const res = await fetch(`${bridgeUrl.replace(/\/$/, '')}/status`, {signal: controller.signal});
    clearTimeout(timer);
    if (!res.ok) return {online: false, error: `HTTP ${res.status}`};
    const data = (await res.json()) as {ok?: boolean; printer?: string};
    return {online: Boolean(data.ok), printer: data.printer};
  } catch (err) {
    return {online: false, error: err instanceof Error ? err.message : 'Unreachable'};
  }
}

export async function sendToLocalPrintBridge(
  bridgeUrl: string,
  jobId: string,
  text: string,
): Promise<{ok: boolean; error?: string}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const res = await fetch(`${bridgeUrl.replace(/\/$/, '')}/print`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({jobId, text}),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const data = (await res.json()) as {ok?: boolean; error?: string};
    return {ok: Boolean(res.ok && data.ok), error: data.error};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'Local bridge unreachable'};
  }
}

// ---------------------------------------------------------------------------
// Wi-Fi / LAN TCP Thermal Printer (Port 9100 via Authenticated /api/print/tcp)
// ---------------------------------------------------------------------------
export function isValidLanHost(host: string): boolean {
  const trimmed = String(host || '').trim();
  if (!trimmed) return false;
  if (trimmed === 'localhost' || trimmed === '127.0.0.1') return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function validatePrinterPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export async function sendToWifiLanPrinter(params: {
  host: string;
  port?: number;
  base64EscPos: string;
  idToken?: string;
  apiBaseUrl?: string;
}): Promise<{ok: boolean; bytesSent?: number; error?: string}> {
  const host = String(params.host || '').trim();
  const port = params.port ?? 9100;
  if (!isValidLanHost(host)) {
    return {ok: false, error: 'Enter a valid private local Wi-Fi/LAN printer IP (e.g. 192.168.1.100 or 10.x.x.x).'};
  }
  if (!validatePrinterPort(port)) {
    return {ok: false, error: 'Enter a valid TCP printer port (1-65535, default 9100).'};
  }
  if (!params.base64EscPos) {
    return {ok: false, error: 'Missing ESC/POS base64 payload.'};
  }

  try {
    const base = (params.apiBaseUrl ?? getApiBaseUrl()).replace(/\/$/, '');
    const endpoint = `${base}/api/print/tcp`;
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (params.idToken) {
      headers.Authorization = `Bearer ${params.idToken}`;
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({host, port, payloadBase64: params.base64EscPos}),
    });
    const data = (await res.json().catch(() => ({}))) as {ok?: boolean; bytesSent?: number; error?: string};
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.error || `Wi-Fi printer unreachable (${host}:${port}, HTTP ${res.status})`,
      };
    }
    return {ok: true, bytesSent: data.bytesSent};
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Wi-Fi printer network error',
    };
  }
}

// ---------------------------------------------------------------------------
// Web Bluetooth BLE Thermal Printer (Ported from Dera-web-counter)
// ---------------------------------------------------------------------------
const BLE_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
];

const BLE_PRINTER_CHARACTERISTICS = [
  '00002af1-0000-1000-8000-00805f9b34fb',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  '0000ff02-0000-1000-8000-00805f9b34fb',
];

interface BlePrinterHandle {
  deviceName: string;
  characteristic: {
    writeValue: (data: BufferSource) => Promise<void>;
    writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  };
  connected: () => boolean;
  disconnect: () => void;
}

let activeBlePrinter: BlePrinterHandle | null = null;

export function supportsWebBluetooth(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function getConnectedBluetoothName(): string | null {
  if (activeBlePrinter && activeBlePrinter.connected()) {
    return activeBlePrinter.deviceName;
  }
  return null;
}

export function getBluetoothPrinterStatus(): {connected: boolean; name: string | null; supported: boolean} {
  const connected = Boolean(activeBlePrinter && activeBlePrinter.connected());
  return {
    connected,
    name: connected ? activeBlePrinter!.deviceName : null,
    supported: supportsWebBluetooth(),
  };
}

export function disconnectBluetoothPrinter(): void {
  if (activeBlePrinter) {
    try {
      activeBlePrinter.disconnect();
    } catch {
      // ignore disconnect errors
    }
    activeBlePrinter = null;
  }
}

export async function pairBluetoothPrinter(): Promise<{ok: boolean; deviceName?: string; error?: string}> {
  if (!supportsWebBluetooth()) {
    return {
      ok: false,
      error: 'Web Bluetooth is not supported in this browser. Use RawBT on Android for Classic Bluetooth thermal printers.',
    };
  }

  try {
    const navBt = (
      navigator as unknown as {
        bluetooth: {
          requestDevice: (opts: unknown) => Promise<{
            name?: string;
            gatt?: {
              connected: boolean;
              connect: () => Promise<{
                getPrimaryService: (uuid: string) => Promise<{
                  getCharacteristic: (uuid: string) => Promise<{
                    writeValue: (data: BufferSource) => Promise<void>;
                    writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
                  }>;
                  getCharacteristics: () => Promise<
                    Array<{
                      properties?: {write?: boolean; writeWithoutResponse?: boolean};
                      writeValue: (data: BufferSource) => Promise<void>;
                      writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
                    }>
                  >;
                }>;
              }>;
              disconnect: () => void;
            };
          }>;
        };
      }
    ).bluetooth;

    const device = await navBt.requestDevice({
      acceptAllDevices: true,
      optionalServices: BLE_PRINTER_SERVICES,
    });

    if (!device.gatt) {
      return {ok: false, error: 'Selected Bluetooth device does not expose GATT.'};
    }

    const server = await device.gatt.connect();
    let writableChar: BlePrinterHandle['characteristic'] | null = null;

    for (const serviceUuid of BLE_PRINTER_SERVICES) {
      try {
        const service = await server.getPrimaryService(serviceUuid);
        for (const charUuid of BLE_PRINTER_CHARACTERISTICS) {
          try {
            writableChar = await service.getCharacteristic(charUuid);
            if (writableChar) break;
          } catch {
            // try next characteristic
          }
        }
        if (!writableChar) {
          const allChars = await service.getCharacteristics();
          const candidate = allChars.find((c) => c.properties?.write || c.properties?.writeWithoutResponse);
          if (candidate) writableChar = candidate;
        }
        if (writableChar) break;
      } catch {
        // try next service UUID
      }
    }

    if (!writableChar) {
      device.gatt.disconnect();
      return {
        ok: false,
        error: 'Device connected, but no ESC/POS BLE write characteristic was found. Use RawBT for Classic Bluetooth printers.',
      };
    }

    const deviceName = device.name || 'Bluetooth Thermal Printer';
    activeBlePrinter = {
      deviceName,
      characteristic: writableChar,
      connected: () => Boolean(device.gatt?.connected),
      disconnect: () => device.gatt?.disconnect(),
    };

    return {ok: true, deviceName};
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Bluetooth pairing cancelled';
    return {ok: false, error: msg};
  }
}

export async function sendToBluetoothPrinter(bytes: Uint8Array): Promise<{ok: boolean; deviceName?: string; error?: string}> {
  if (!activeBlePrinter || !activeBlePrinter.connected()) {
    return {ok: false, error: 'No BLE thermal printer connected. Pair a BLE printer first or switch to RawBT.'};
  }

  try {
    const chunkSize = 100;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const slice = bytes.slice(offset, offset + chunkSize);
      if (activeBlePrinter.characteristic.writeValueWithoutResponse) {
        await activeBlePrinter.characteristic.writeValueWithoutResponse(slice);
      } else {
        await activeBlePrinter.characteristic.writeValue(slice);
      }
    }
    return {ok: true, deviceName: activeBlePrinter.deviceName};
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Bluetooth BLE write failed',
    };
  }
}

// ---------------------------------------------------------------------------
// Offline QR Code & Browser System Print Fallback
// ---------------------------------------------------------------------------
function createOfflineQrSvgElement(doc: Document, content: string): SVGSVGElement | null {
  try {
    const qr = QRCode.create(content, {errorCorrectionLevel: 'M'});
    const size = qr.modules.size;
    const margin = 2;
    const fullSize = size + margin * 2;
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${fullSize} ${fullSize}`);
    svg.setAttribute('width', '112');
    svg.setAttribute('height', '112');
    svg.setAttribute('shape-rendering', 'crispEdges');

    const bg = doc.createElementNS(svgNS, 'rect');
    bg.setAttribute('width', String(fullSize));
    bg.setAttribute('height', String(fullSize));
    bg.setAttribute('fill', '#ffffff');
    svg.appendChild(bg);

    let d = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (qr.modules.get(r, c)) {
          d += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    const path = doc.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#000000');
    svg.appendChild(path);
    return svg;
  } catch {
    return null;
  }
}

export function createOfflineQrSvgDataUri(content: string): string {
  try {
    const qr = QRCode.create(content, {errorCorrectionLevel: 'M'});
    const size = qr.modules.size;
    const margin = 2;
    const fullSize = size + margin * 2;
    let d = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (qr.modules.get(r, c)) {
          d += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fullSize} ${fullSize}" width="128" height="128" shape-rendering="crispEdges"><rect width="${fullSize}" height="${fullSize}" fill="#ffffff"/><path d="${d}" fill="#000000"/></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  } catch {
    return '';
  }
}

export function triggerSystemPrintWindow(
  receiptText: string,
  paperWidth: PaperWidthOption,
  title: string,
  orderId?: string,
  customCols?: number,
) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return false;
  }

  const cssWidth =
    paperWidth === 'custom'
      ? `${Math.min(110, Math.max(48, Math.round(resolvePaperColumns('custom', customCols) * 1.75)))}mm`
      : paperWidth;
  const fontSize = paperWidth === '56mm' ? '10.5px' : paperWidth === '58mm' ? '11px' : '12px';

  const html = doc.createElement('html');
  const head = doc.createElement('head');
  const titleEl = doc.createElement('title');
  titleEl.textContent = title;
  const style = doc.createElement('style');
  style.textContent = `@page { margin: 3mm; size: ${cssWidth} auto; } body { font-family: 'Courier New', monospace; font-size: ${fontSize}; width: ${cssWidth}; margin: 0 auto; color: #000; text-align: center; } pre { white-space: pre-wrap; word-break: break-word; margin: 0; line-height: 1.32; text-align: left; } .qr-wrap { margin-top: 8px; text-align: center; } .qr-wrap svg { width: 110px; height: 110px; display: inline-block; }`;
  head.appendChild(titleEl);
  head.appendChild(style);

  const body = doc.createElement('body');
  const pre = doc.createElement('pre');
  pre.textContent = receiptText;
  body.appendChild(pre);

  if (orderId) {
    const qrWrap = doc.createElement('div');
    qrWrap.className = 'qr-wrap';
    const trackUrl = `https://derashanwariss.cc.cd/order/${orderId}`;
    const qrSvg = createOfflineQrSvgElement(doc, trackUrl);
    if (qrSvg) {
      qrWrap.appendChild(qrSvg);
      const qrText = doc.createElement('div');
      qrText.style.fontSize = '9px';
      qrText.style.marginTop = '3px';
      qrText.textContent = 'Scan to View Order Details & Status';
      qrWrap.appendChild(qrText);
      body.appendChild(qrWrap);
    }
  }

  html.appendChild(head);
  html.appendChild(body);
  doc.open();
  doc.appendChild(html);
  doc.close();

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 800);
  };

  try {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  } finally {
    cleanup();
  }
  return true;
}

// ---------------------------------------------------------------------------
// Direct USB / Web Serial Thermal Printer
// ---------------------------------------------------------------------------
interface SerialPortLike {
  open: (options: {baudRate: number}) => Promise<void>;
  close: () => Promise<void>;
  writable?: WritableStream<Uint8Array> | null;
  getInfo?: () => {usbVendorId?: number; usbProductId?: number};
}

let activeSerialPort: SerialPortLike | null = null;
let activeSerialName: string | null = null;

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function getSerialPrinterStatus(): {connected: boolean; name: string | null; supported: boolean} {
  return {
    connected: Boolean(activeSerialPort && activeSerialPort.writable),
    name: activeSerialName,
    supported: isWebSerialSupported(),
  };
}

export async function connectSerialPrinter(baudRate = 9600): Promise<{ok: boolean; name?: string; error?: string}> {
  if (!isWebSerialSupported()) {
    return {ok: false, error: 'Direct USB/Serial printing requires Chrome/Edge on desktop or Android.'};
  }
  try {
    const serialApi = (navigator as unknown as {serial: {requestPort: () => Promise<SerialPortLike>}}).serial;
    const port = await serialApi.requestPort();
    await port.open({baudRate});
    activeSerialPort = port;
    const info = port.getInfo?.();
    activeSerialName = info?.usbVendorId
      ? `USB Thermal (${info.usbVendorId.toString(16).toUpperCase()})`
      : 'Connected Thermal Printer';
    return {ok: true, name: activeSerialName};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'Printer pairing cancelled'};
  }
}

export async function disconnectSerialPrinter(): Promise<void> {
  try {
    if (activeSerialPort) {
      await activeSerialPort.close();
    }
  } catch {
    // ignore close errors
  } finally {
    activeSerialPort = null;
    activeSerialName = null;
  }
}

export async function sendToSerialPrinter(input: string | Uint8Array): Promise<{ok: boolean; error?: string}> {
  if (!activeSerialPort || !activeSerialPort.writable) {
    return {ok: false, error: 'No direct thermal printer connected'};
  }
  try {
    const writer = activeSerialPort.writable.getWriter();
    let packet: Uint8Array;
    if (input instanceof Uint8Array) {
      packet = input;
    } else {
      const encoder = new TextEncoder();
      const initBytes = new Uint8Array([0x1b, 0x40]);
      const bodyBytes = encoder.encode(`${input}\n\n\n\n`);
      const cutBytes = new Uint8Array([0x1d, 0x56, 0x42, 0x00]);
      packet = new Uint8Array(initBytes.length + bodyBytes.length + cutBytes.length);
      packet.set(initBytes, 0);
      packet.set(bodyBytes, initBytes.length);
      packet.set(cutBytes, initBytes.length + bodyBytes.length);
    }
    await writer.write(packet);
    writer.releaseLock();
    return {ok: true};
  } catch (err) {
    activeSerialPort = null;
    activeSerialName = null;
    return {ok: false, error: err instanceof Error ? err.message : 'Serial write error'};
  }
}
