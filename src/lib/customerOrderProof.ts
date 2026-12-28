import type {LocalCustomerOrderSummary} from './customerStore';

export type ComplaintReasonKey = 'order_delayed' | 'missing_at_counter' | 'rider_delay';

const COMPLAINT_REASON_LABELS: Record<ComplaintReasonKey, string> = {
  order_delayed: 'Order Delayed / Running Late',
  missing_at_counter: 'Order Record Not Showing on Counter / Admin',
  rider_delay: 'Delivery / Rider Delayed',
};

function fnv1aHex(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).toUpperCase().padStart(8, '0');
}

function normalizeIsoTimestamp(raw: string): string {
  const trimmed = String(raw || '').trim();
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString();
  }
  return trimmed;
}

export function cleanOrderNumberLabel(orderNumber: string): string {
  return String(orderNumber || '').replace(/^#+/, '').trim() || 'ORDER';
}

export function computeOrderVerificationCode(params: {
  id: string;
  orderNumber: string;
  customerPhone?: string;
  createdAt: string;
  totalPkr: number;
}): string {
  const cleanNo = cleanOrderNumberLabel(params.orderNumber);
  const digitsPhone = String(params.customerPhone || '').replace(/\D+/g, '');
  const iso = normalizeIsoTimestamp(params.createdAt);
  const amt = Math.round(Number(params.totalPkr || 0));
  const payload = `${String(params.id || '').trim()}|${cleanNo}|${digitsPhone}|${iso}|${amt}`;
  const h1 = fnv1aHex(payload, 0x811c9dc5);
  const h2 = fnv1aHex(payload, 0x9e3779b9);
  return `DSV-${h1.slice(0, 4)}-${h2.slice(0, 4)}`;
}

export function formatVerifiedKarachiTimestamp(iso: string): string {
  const parsed = Date.parse(String(iso || '').trim());
  if (!Number.isFinite(parsed)) {
    return String(iso || '').trim() || 'Unknown time';
  }
  try {
    return `${new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(parsed))} PKT`;
  } catch {
    return new Date(parsed).toISOString();
  }
}

export function formatElapsedOrderWait(
  createdAtIso: string,
  nowMs: number = Date.now(),
): {elapsedMinutes: number; label: string} {
  const createdMs = Date.parse(String(createdAtIso || '').trim());
  const elapsedMinutes = Number.isFinite(createdMs)
    ? Math.max(0, Math.floor((nowMs - createdMs) / 60000))
    : 0;
  const hours = Math.floor(elapsedMinutes / 60);
  const minutes = elapsedMinutes % 60;

  try {
    const DurationFormatCtor = (
      Intl as unknown as {
        DurationFormat?: new (
          locale: string,
          opts: {style: 'short' | 'long' | 'narrow'},
        ) => {format: (duration: {hours?: number; minutes?: number}) => string};
      }
    ).DurationFormat;
    if (typeof DurationFormatCtor === 'function') {
      const formatter = new DurationFormatCtor('en-US', {style: 'short'});
      const formatted = formatter.format(hours > 0 ? {hours, minutes} : {minutes});
      if (formatted) {
        return {elapsedMinutes, label: formatted};
      }
    }
  } catch {
    // fallback below
  }

  return {
    elapsedMinutes,
    label: hours > 0 ? `${hours} hr ${minutes} min` : `${minutes} min`,
  };
}

export function resolveDefaultComplaintReason(
  order: Pick<LocalCustomerOrderSummary, 'syncStatus' | 'pendingSync' | 'status'>,
  elapsedMinutes: number,
  prepTargetMinutes = 25,
): ComplaintReasonKey {
  if (order.syncStatus === 'failed' || Boolean(order.pendingSync)) {
    return 'missing_at_counter';
  }
  if (order.status === 'dispatched' && elapsedMinutes >= prepTargetMinutes) {
    return 'rider_delay';
  }
  return 'order_delayed';
}

export function getComplaintReasonLabel(reason: ComplaintReasonKey): string {
  return COMPLAINT_REASON_LABELS[reason];
}

function buildOrderProofFields(params: {
  order: LocalCustomerOrderSummary;
  customerPhone?: string;
  customerName?: string;
  trackedStatus?: string;
  nowMs?: number;
}) {
  const nowMs = params.nowMs ?? Date.now();
  const order = params.order;
  const cleanNo = cleanOrderNumberLabel(order.orderNumber);
  const phone = String(params.customerPhone ?? order.customerPhone ?? '').trim();
  const name = String(params.customerName ?? order.customerName ?? '').trim();
  const placedIso = normalizeIsoTimestamp(order.createdAt);
  const placedPkt = formatVerifiedKarachiTimestamp(placedIso);
  const reportedPkt = formatVerifiedKarachiTimestamp(new Date(nowMs).toISOString());
  const wait = formatElapsedOrderWait(placedIso, nowMs);
  const verificationCode = computeOrderVerificationCode({
    id: order.id,
    orderNumber: cleanNo,
    customerPhone: phone,
    createdAt: placedIso,
    totalPkr: order.totalPkr,
  });
  const syncLabel =
    order.syncStatus === 'failed'
      ? 'failed'
      : order.pendingSync
        ? 'pending'
        : 'synced';
  const statusLabel = String(params.trackedStatus || order.status || 'pending');
  const itemsLines = (order.items || []).map((li) => {
    const modText =
      li.modifiers && li.modifiers.length > 0
        ? ` [${li.modifiers.map((m) => m.name).join(', ')}]`
        : '';
    return `- ${li.quantity}x ${li.name}${modText} = Rs ${Math.round(li.lineTotalPkr || 0)}`;
  });

  return {
    cleanNo,
    phone,
    name,
    placedIso,
    placedPkt,
    reportedPkt,
    wait,
    verificationCode,
    syncLabel,
    statusLabel,
    itemsLines,
  };
}

export function buildWhatsAppOrderComplaintMessage(params: {
  order: LocalCustomerOrderSummary;
  customerPhone?: string;
  customerName?: string;
  reason?: ComplaintReasonKey;
  customerNote?: string;
  trackedStatus?: string;
  nowMs?: number;
  prepTargetMinutes?: number;
}): string {
  const fields = buildOrderProofFields(params);
  const reason =
    params.reason ||
    resolveDefaultComplaintReason(
      params.order,
      fields.wait.elapsedMinutes,
      params.prepTargetMinutes ?? 25,
    );
  const order = params.order;
  const note = String(params.customerNote || '').trim();

  const lines = [
    '*DERA SHANWARI — ORDER DELAY / MISSING ORDER COMPLAINT*',
    `*Issue:* ${COMPLAINT_REASON_LABELS[reason]}`,
    `*Order Number:* #${fields.cleanNo}`,
    `*Order ID:* ${order.id}`,
    `*Customer Phone:* ${fields.phone || 'Not provided'}`,
    fields.name ? `*Customer Name:* ${fields.name}` : '',
    `*Verified Placed Time (PKT):* ${fields.placedPkt}`,
    `*Verified Timestamp (UTC):* ${fields.placedIso}`,
    `*Reported Time (PKT):* ${fields.reportedPkt}`,
    `*Waiting Time:* ${fields.wait.label}`,
    `*Verification Stamp:* ${fields.verificationCode}`,
    `*Current Status:* ${fields.statusLabel} (Sync: ${fields.syncLabel})`,
    `*Order Type:* ${String(order.orderType || 'delivery').toUpperCase()}${
      order.tableLabel ? ` (${order.tableLabel})` : ''
    }`,
    order.deliveryAddress ? `*Address:* ${order.deliveryAddress}` : '',
    '',
    '*Items:*',
    ...(fields.itemsLines.length > 0 ? fields.itemsLines : ['- (No item details cached)']),
    '',
    `*Total:* Rs ${Math.round(order.totalPkr || 0)} (${order.paymentMethod || 'Cash'}${
      order.transactionId ? ` | TID: ${order.transactionId}` : ''
    })`,
    note ? `*Customer Note:* ${note}` : '',
    '',
    '_Please verify this Order Number, Phone, and Verification Stamp on Counter/Admin immediately and update me._',
  ].filter((line, idx, arr) => {
    if (line !== '') return true;
    return idx > 0 && arr[idx - 1] !== '';
  });

  return lines.join('\n');
}

export function buildCustomerOrderExportText(params: {
  order: LocalCustomerOrderSummary;
  customerPhone?: string;
  customerName?: string;
  trackedStatus?: string;
  nowMs?: number;
}): string {
  const fields = buildOrderProofFields(params);
  const order = params.order;

  const lines = [
    '========================================',
    'DERA SHANWARI — VERIFIED ORDER PROOF',
    '========================================',
    `Order Number: #${fields.cleanNo}`,
    `Order ID: ${order.id}`,
    `Verification Stamp: ${fields.verificationCode}`,
    `Customer Phone: ${fields.phone || 'Not provided'}`,
    fields.name ? `Customer Name: ${fields.name}` : '',
    `Verified Placed Time (PKT): ${fields.placedPkt}`,
    `Verified Timestamp (UTC): ${fields.placedIso}`,
    `Exported Time (PKT): ${fields.reportedPkt}`,
    `Waiting Time: ${fields.wait.label}`,
    `Current Status: ${fields.statusLabel} (Sync: ${fields.syncLabel})`,
    `Order Type: ${String(order.orderType || 'delivery').toUpperCase()}${
      order.tableLabel ? ` (${order.tableLabel})` : ''
    }`,
    order.deliveryAddress ? `Delivery Address: ${order.deliveryAddress}` : '',
    order.lastError ? `Sync Note: ${order.lastError}` : '',
    '',
    'Items:',
    ...(fields.itemsLines.length > 0 ? fields.itemsLines : ['- (No item details cached)']),
    '',
    `Total: Rs ${Math.round(order.totalPkr || 0)}`,
    `Payment Method: ${order.paymentMethod || 'Cash'}${
      order.transactionId ? ` (TID: ${order.transactionId})` : ''
    }`,
    '========================================',
  ].filter((line) => line !== '');

  return lines.join('\n');
}

export function buildCustomerOrdersBatchExportText(
  orders: LocalCustomerOrderSummary[],
  fallbackProfile?: {name?: string; phone?: string},
  nowMs: number = Date.now(),
): string {
  const header = [
    'DERA SHANWARI — CUSTOMER ORDERS PROOF EXPORT',
    `Total Orders: ${orders.length}`,
    `Exported Time (PKT): ${formatVerifiedKarachiTimestamp(new Date(nowMs).toISOString())}`,
    '',
  ].join('\n');

  if (orders.length === 0) {
    return `${header}No orders saved on this device.\n`;
  }

  const blocks = orders.map((order) =>
    buildCustomerOrderExportText({
      order,
      customerPhone: order.customerPhone || fallbackProfile?.phone,
      customerName: order.customerName || fallbackProfile?.name,
      nowMs,
    }),
  );

  return `${header}${blocks.join('\n\n')}\n`;
}

export function downloadOrderProofTextFile(filename: string, content: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
