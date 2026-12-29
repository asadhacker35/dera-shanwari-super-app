// Team 3 Security/QA guards (29 Dec 2026).
// Pure faisla functions: server.ts inhein istemal karta hai, test seedha
// inhein chala kar trick sabit karta hai. Secret yahan nahi hai.

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function normalizePkPhoneDigits(raw: unknown): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('92') && digits.length === 12) return `0${digits.slice(2)}`;
  if (digits.startsWith('3') && digits.length === 10) return `0${digits}`;
  return digits;
}

// ---------------------------------------------------------------------------
// Payment proof resubmit: sirf order wala customer, sirf jab payment abhi
// pending/rejected ho. Verified ya paid order par farzi screenshot se
// payment wapas pending nahi hoga.
// ---------------------------------------------------------------------------
export type PaymentProofDecision =
  | {allowed: true}
  | {allowed: false; status: number; code: string; error: string};

export function decidePaymentProofSubmission(params: {
  order: Record<string, unknown>;
  callerUid?: string | null;
  customerPhone?: unknown;
}): PaymentProofDecision {
  const order = params.order;
  const status = String(order.status || '').trim().toLowerCase();
  if (['completed', 'delivered', 'cancelled', 'canceled', 'rejected'].includes(status)) {
    return {
      allowed: false,
      status: 409,
      code: 'order_closed',
      error: 'This order is closed. Payment proof cannot be changed. / یہ آرڈر بند ہو چکا ہے، ادائیگی کا ثبوت نہیں بدلا جا سکتا۔',
    };
  }
  const paymentStatus = String(order.paymentStatus || '').trim().toLowerCase();
  const verification = String(order.paymentVerificationStatus || '').trim().toLowerCase();
  if (paymentStatus === 'paid' || verification === 'verified' || verification === 'approved') {
    return {
      allowed: false,
      status: 409,
      code: 'payment_already_verified',
      error: 'Payment is already verified. Proof cannot be changed. / ادائیگی کی تصدیق ہو چکی ہے، ثبوت نہیں بدلا جا سکتا۔',
    };
  }
  const ownerUid = String(order.customerUid || '').trim();
  const callerUid = String(params.callerUid || '').trim();
  if (ownerUid && callerUid && ownerUid === callerUid) return {allowed: true};

  const orderPhone = normalizePkPhoneDigits(order.customerPhone);
  const givenPhone = normalizePkPhoneDigits(params.customerPhone);
  const phoneMatches =
    /^03\d{9}$/.test(orderPhone) && givenPhone.length > 0 && orderPhone === givenPhone;
  if (phoneMatches && !ownerUid) return {allowed: true};
  if (phoneMatches && ownerUid && !callerUid) return {allowed: true};

  return {
    allowed: false,
    status: 403,
    code: 'payment_proof_forbidden',
    error:
      'Only the customer who placed this order can submit payment proof. Sign in or enter the same mobile number used for the order. / صرف وہی گاہک ادائیگی کا ثبوت بھیج سکتا ہے جس نے آرڈر کیا تھا۔',
  };
}

export interface PaymentProofPayload {
  ok: boolean;
  error?: string;
  transactionId?: string;
  transactionIdNormalized?: string;
  paymentProofUrl?: string;
  paymentProofDataUrl?: string;
}

export function validatePaymentProofPayload(body: Record<string, unknown>): PaymentProofPayload {
  const rawTid = String(body.transactionId || '').trim().slice(0, 80);
  const normalized = rawTid.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (rawTid && normalized.length < 6) {
    return {ok: false, error: 'Transaction ID (TID) sahi likhein, kam az kam 6 harf/number lazmi hain.'};
  }
  const out: PaymentProofPayload = {ok: true};
  if (rawTid) {
    out.transactionId = rawTid;
    out.transactionIdNormalized = normalized.slice(0, 80);
  }
  const rawDataUrl = typeof body.paymentProofDataUrl === 'string' ? body.paymentProofDataUrl.trim() : '';
  const rawUrl = typeof body.paymentProofUrl === 'string' ? body.paymentProofUrl.trim() : '';
  // Client screenshot data URL paymentProofUrl mein bhejta tha aur server
  // use 500 harf par kaat deta tha. Data URL ko data URL ki jagah rakho.
  const dataUrl = rawDataUrl || (rawUrl.startsWith('data:') ? rawUrl : '');
  const url = rawUrl.startsWith('data:') ? '' : rawUrl;
  if (dataUrl) {
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > 450_000) {
      return {ok: false, error: 'Payment screenshot sahi image nahi hai. Dobara screenshot lagayen.'};
    }
    out.paymentProofDataUrl = dataUrl;
  }
  if (url) {
    if (!/^https:\/\/[^\s]{4,490}$/.test(url)) {
      return {ok: false, error: 'Payment screenshot link sahi nahi hai.'};
    }
    out.paymentProofUrl = url.slice(0, 500);
  }
  if (!out.transactionId && !out.paymentProofDataUrl && !out.paymentProofUrl) {
    return {ok: false, error: 'Order and TID or screenshot required.'};
  }
  return out;
}

// ---------------------------------------------------------------------------
// Merge add-item caller: owner customer, staff, ya usi table ka signed QR
// token. Sirf orderId + tableId jaanna kaafi nahi.
// ---------------------------------------------------------------------------
export function decideMergeCaller(params: {
  callerUid?: string | null;
  ownerUid?: string | null;
  callerIsStaff: boolean;
  qrTokenTableId?: string | null;
  tableId: string;
}): {allowed: boolean; via: 'owner' | 'staff' | 'qr' | 'none'} {
  const callerUid = String(params.callerUid || '').trim();
  const ownerUid = String(params.ownerUid || '').trim();
  if (callerUid && ownerUid && callerUid === ownerUid) return {allowed: true, via: 'owner'};
  if (params.callerIsStaff) return {allowed: true, via: 'staff'};
  if (params.qrTokenTableId && params.qrTokenTableId === params.tableId) {
    return {allowed: true, via: 'qr'};
  }
  return {allowed: false, via: 'none'};
}

// ---------------------------------------------------------------------------
// Waiter SQL order write: payment, discount, ledger, total ghataana, sab
// band. Waiter sirf apni table ka chal raha dine-in order, item sirf
// barhenge aur total ka izafa subtotal ke izafe ke barabar hoga.
// ---------------------------------------------------------------------------
const WAITER_ALLOWED_FIELDS = new Set([
  'id',
  'orderNumber',
  'orderType',
  'channel',
  'orderSource',
  'status',
  'operationalState',
  'tableId',
  'tableLabel',
  'guestCount',
  'serverName',
  'customerName',
  'customerPhone',
  'items',
  'subtotalPkr',
  'taxPkr',
  'extraChargesPkr',
  'totalPkr',
  'remainingBalancePkr',
  'notes',
  'deliveryInstructions',
  'isServed',
  'servedAt',
  'servedBy',
  'lastAddOnId',
  'lastAddOnAt',
  'lastAddOnItems',
  'orderRevision',
  'revision',
  'createdAt',
  'updatedAt',
  'updatedBy',
  'pendingSync',
  'source',
  'idempotencyKey',
  'dailySequence',
  'dailyDateKey',
]);

const WAITER_ACTIVE_STATUSES = new Set([
  'new',
  'pending',
  'accepted',
  'confirmed',
  'preparing',
  'ready',
  'served',
]);

export type WaiterWriteDecision =
  | {ok: true; clean: Record<string, unknown>}
  | {ok: false; status: number; error: string};

export function sanitizeWaiterOrderWrite(params: {
  existing: Record<string, unknown> | null;
  payload: Record<string, unknown>;
  waiterName?: string;
  isPatch: boolean;
}): WaiterWriteDecision {
  const {existing, payload} = params;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (WAITER_ALLOWED_FIELDS.has(key)) clean[key] = value;
  }
  // Payment wali har cheez waiter ke haath se bahir, payload mein ho tab bhi.
  clean.paymentStatus = existing ? String(existing.paymentStatus || 'unpaid') : 'unpaid';
  clean.paidPkr = existing ? num(existing.paidPkr) : 0;
  clean.discountPkr = existing ? num(existing.discountPkr) : 0;
  clean.deliveryFeePkr = existing ? num(existing.deliveryFeePkr) : 0;
  delete clean.paymentLedger;

  const targetType = String(existing?.orderType || payload.orderType || '');
  if (targetType !== 'dine_in') {
    return {ok: false, status: 403, error: 'Forbidden: Waiters can only manage dine-in orders.'};
  }

  if (!existing) {
    if (params.isPatch) {
      return {ok: false, status: 403, error: 'Forbidden: Waiters can only update dine-in orders.'};
    }
    // Naya waiter table order: Rs 0 aur farzi hisaab band.
    const items = Array.isArray(payload.items) ? payload.items.map(asRecord) : [];
    const subtotal = Math.round(num(payload.subtotalPkr));
    const total = Math.round(num(payload.totalPkr));
    if (items.length === 0 || !(subtotal > 0) || !(total > 0)) {
      return {ok: false, status: 400, error: 'Waiter order Rs 0 par nahi ban sakta. Item aur sahi total lazmi hai.'};
    }
    let lineSum = 0;
    for (const item of items) {
      const qty = Math.floor(num(item.quantity));
      const unit = Math.round(num(item.unitPricePkr));
      if (qty < 1 || qty > 99 || !(unit > 0)) {
        return {ok: false, status: 400, error: 'Waiter order mein har item ki quantity aur price Rs 0 se zyada lazmi hai.'};
      }
      lineSum += qty * unit;
    }
    if (Math.abs(lineSum - subtotal) > 1) {
      return {ok: false, status: 400, error: 'Waiter order ka subtotal item hisaab se match nahi karta.'};
    }
    const expectedTotal = subtotal + Math.round(num(payload.taxPkr)) + Math.round(num(payload.extraChargesPkr));
    if (Math.abs(expectedTotal - total) > 1) {
      return {ok: false, status: 400, error: 'Waiter order ka total hisaab se match nahi karta. Discount sirf Counter/Admin de sakta hai.'};
    }
    clean.remainingBalancePkr = total;
    return {ok: true, clean};
  }

  const existingStatus = String(existing.status || '').trim().toLowerCase();
  if (!WAITER_ACTIVE_STATUSES.has(existingStatus)) {
    return {ok: false, status: 403, error: 'Forbidden: Ye order chal raha nahi hai, Waiter isay nahi badal sakta.'};
  }
  const waiterName = String(params.waiterName || '').trim();
  const serverName = String(existing.serverName || '').trim();
  if (waiterName && serverName && waiterName !== serverName) {
    return {ok: false, status: 403, error: 'Forbidden: Waiter sirf apni table ka order badal sakta hai.'};
  }
  // Table aur server badalna waiter ke haath mein nahi.
  if (existing.tableId) clean.tableId = existing.tableId;
  if (serverName) clean.serverName = serverName;

  const nextStatus = String(clean.status || existingStatus).trim().toLowerCase();
  if (!WAITER_ACTIVE_STATUSES.has(nextStatus)) {
    return {ok: false, status: 403, error: 'Forbidden: Waiter order ko complete, cancel ya paid nahi kar sakta.'};
  }
  clean.status = nextStatus;

  const existingItems = Array.isArray(existing.items) ? existing.items : [];
  const nextItems = Array.isArray(clean.items) ? clean.items : existingItems;
  if (nextItems.length < existingItems.length) {
    return {ok: false, status: 403, error: 'Forbidden: Waiter bill se item hata nahi sakta.'};
  }
  const existingSubtotal = Math.round(num(existing.subtotalPkr));
  const existingTotal = Math.round(num(existing.totalPkr));
  const nextSubtotal = clean.subtotalPkr === undefined ? existingSubtotal : Math.round(num(clean.subtotalPkr));
  const nextTotal = clean.totalPkr === undefined ? existingTotal : Math.round(num(clean.totalPkr));
  if (nextSubtotal < existingSubtotal || nextTotal < existingTotal) {
    return {ok: false, status: 403, error: 'Forbidden: Waiter bill ka total kam nahi kar sakta.'};
  }
  if (nextTotal - existingTotal !== nextSubtotal - existingSubtotal) {
    return {ok: false, status: 403, error: 'Forbidden: Waiter total sirf add hue item ke hisaab se barha sakta hai.'};
  }
  if (nextTotal > existingTotal && nextItems.length <= existingItems.length) {
    return {ok: false, status: 403, error: 'Forbidden: Item add kiye baghair bill nahi barhega.'};
  }
  clean.subtotalPkr = nextSubtotal;
  clean.totalPkr = nextTotal;
  clean.remainingBalancePkr = Math.max(0, nextTotal - num(existing.paidPkr));
  return {ok: true, clean};
}
