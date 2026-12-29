// Bare Cyber Security guards (29 Dec 2026).
// Pure faisla functions: server.ts inhein istemal karta hai, test seedha
// inhein chala kar attack sabit karta hai. Secret yahan nahi hai.

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const MONEY_FIELDS = [
  'subtotalPkr',
  'discountPkr',
  'taxPkr',
  'deliveryFeePkr',
  'extraChargesPkr',
  'totalPkr',
  'paidPkr',
  'remainingBalancePkr',
  'refundedPkr',
] as const;

const KITCHEN_ALLOWED_FIELDS = new Set([
  'status',
  'operationalState',
  'prepStartedAt',
  'prepDueAt',
  'prepTargetMinutes',
  'prepExtendedMinutes',
  'readyAt',
  'readyBy',
  'kitchenHold',
  'kitchenHoldReason',
  'kitchenPrintedAt',
  'kitchenPrintCount',
  'orderRevision',
  'updatedAt',
  'updatedBy',
]);

export type StaffOrderWriteDecision =
  | {ok: true; clean: Record<string, unknown>}
  | {ok: false; status: number; code: string; error: string};

// Staff SQL order write par paisa bandish.
// - Kitchen sirf ticket status, paisa/item bilkul nahi.
// - Band (completed/cancelled) order ghair-Admin nahi badal sakta.
//   Delivered COD baqi wala Counter ke liye khula hai, sirf paisa jama.
// - Item price Rs 0, line total mismatch, subtotal mismatch, discount
//   subtotal se zyada, total hisaab se alag, paid total se zyada, sab band.
// - Payment paid tab hi jab paid total ke barabar ya zyada ho.
// - Completed tab hi jab paisa poora ho (Admin/Manager is se bahir hain,
//   un ka record audit mein rehta hai).
export function validateStaffOrderWrite(params: {
  existing: Record<string, unknown> | null;
  payload: Record<string, unknown>;
  isAdmin: boolean;
  isManager: boolean;
  isKitchenOnly: boolean;
}): StaffOrderWriteDecision {
  const {existing, payload} = params;
  const clean: Record<string, unknown> = {...payload};

  if (params.isKitchenOnly) {
    for (const key of Object.keys(clean)) {
      if (!KITCHEN_ALLOWED_FIELDS.has(key)) delete clean[key];
    }
    const status = String(clean.status || existing?.status || '').toLowerCase();
    if (clean.status && !['new', 'pending', 'accepted', 'preparing', 'ready'].includes(status)) {
      return {
        ok: false,
        status: 403,
        code: 'KITCHEN_STATUS_LOCKED',
        error: 'Kitchen sirf ticket status badal sakta hai.',
      };
    }
    return {ok: true, clean};
  }

  if (params.isAdmin) return {ok: true, clean};

  const existingStatus = String(existing?.status || '').toLowerCase();
  const existingPaid = num(existing?.paidPkr) ?? 0;
  const existingTotal = num(existing?.totalPkr) ?? 0;
  const codStillDue =
    existingStatus === 'delivered' &&
    String(existing?.paymentStatus || '').toLowerCase() !== 'paid' &&
    existingTotal > existingPaid;
  if (
    existing &&
    ['completed', 'cancelled', 'canceled', 'rejected'].includes(existingStatus)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'ORDER_HISTORY_LOCKED',
      error: 'Band order ka record sirf Admin badal sakta hai.',
    };
  }
  if (existing && existingStatus === 'delivered' && !codStillDue) {
    return {
      ok: false,
      status: 403,
      code: 'ORDER_HISTORY_LOCKED',
      error: 'Delivered order ka record sirf Admin badal sakta hai.',
    };
  }

  // Pehchan wale field ghair-Admin nahi badal sakta.
  if (existing) {
    for (const key of ['customerUid', 'orderNumber', 'createdAt', 'qrVerifiedTable']) {
      if (key in clean && String(clean[key] ?? '') !== String(existing[key] ?? '')) {
        return {
          ok: false,
          status: 403,
          code: 'ORDER_IDENTITY_LOCKED',
          error: 'Order ki pehchan sirf Admin badal sakta hai.',
        };
      }
    }
  }

  for (const field of MONEY_FIELDS) {
    if (field in clean) {
      const value = num(clean[field]);
      if (value === null || value < 0 || value > 5_000_000) {
        return {
          ok: false,
          status: 400,
          code: 'MONEY_FIELD_INVALID',
          error: 'Paisa wala number sahi nahi hai. Order roka gaya.',
        };
      }
    }
  }

  let itemsSubtotal: number | null = null;
  if (Array.isArray(clean.items)) {
    if (clean.items.length === 0 || clean.items.length > 150) {
      return {
        ok: false,
        status: 400,
        code: 'ITEMS_INVALID',
        error: 'Order mein item lazmi hain.',
      };
    }
    itemsSubtotal = 0;
    for (const raw of clean.items as Array<Record<string, unknown>>) {
      const qty = num(raw.quantity);
      const unit = num(raw.unitPricePkr ?? raw.pricePkr);
      if (!qty || !Number.isInteger(qty) || qty < 1 || qty > 99) {
        return {ok: false, status: 400, code: 'ITEM_QTY_INVALID', error: 'Item quantity sahi nahi hai.'};
      }
      if (unit === null || !(unit > 0)) {
        return {
          ok: false,
          status: 400,
          code: 'ITEM_PRICE_ZERO',
          error: 'Item price Rs 0 nahi ho sakti. Catalog price lazmi hai.',
        };
      }
      const line = num(raw.lineTotalPkr);
      if (line !== null && Math.abs(line - unit * qty) > 1) {
        return {
          ok: false,
          status: 400,
          code: 'ITEM_LINE_MISMATCH',
          error: 'Item line total price se match nahi karta.',
        };
      }
      itemsSubtotal += unit * qty;
    }
  }

  const subtotal = num(clean.subtotalPkr) ?? itemsSubtotal ?? num(existing?.subtotalPkr);
  if (itemsSubtotal !== null && num(clean.subtotalPkr) !== null) {
    if (Math.abs((num(clean.subtotalPkr) as number) - itemsSubtotal) > 1) {
      return {
        ok: false,
        status: 400,
        code: 'SUBTOTAL_MISMATCH',
        error: 'Subtotal item total se match nahi karta.',
      };
    }
  }
  const discount = num(clean.discountPkr) ?? num(existing?.discountPkr) ?? 0;
  if (subtotal !== null && subtotal > 0 && discount >= subtotal) {
    return {
      ok: false,
      status: 400,
      code: 'DISCOUNT_TOO_BIG',
      error: 'Discount subtotal se zyada nahi ho sakta.',
    };
  }
  const total = num(clean.totalPkr) ?? num(existing?.totalPkr);
  if (total !== null && !(total > 0) && (itemsSubtotal !== null || existingTotal > 0)) {
    return {
      ok: false,
      status: 400,
      code: 'TOTAL_ZERO',
      error: 'Order total Rs 0 nahi ho sakta.',
    };
  }
  if (num(clean.totalPkr) !== null && subtotal !== null) {
    const tax = num(clean.taxPkr) ?? num(existing?.taxPkr) ?? 0;
    const delivery = num(clean.deliveryFeePkr) ?? num(existing?.deliveryFeePkr) ?? 0;
    const extra = num(clean.extraChargesPkr) ?? num(existing?.extraChargesPkr) ?? 0;
    const expected = Math.max(0, subtotal - discount + tax + delivery + extra);
    if (Math.abs((num(clean.totalPkr) as number) - expected) > 1) {
      return {
        ok: false,
        status: 400,
        code: 'TOTAL_MISMATCH',
        error: 'Total hisaab se match nahi karta. Order roka gaya.',
      };
    }
  }

  const paid = num(clean.paidPkr) ?? existingPaid;
  if (total !== null && total > 0 && paid > total + 1) {
    return {
      ok: false,
      status: 400,
      code: 'PAID_TOO_BIG',
      error: 'Paid amount total se zyada nahi ho sakta.',
    };
  }
  const remaining = num(clean.remainingBalancePkr);
  if (remaining !== null && total !== null) {
    if (Math.abs(remaining - Math.max(0, total - paid)) > 1) {
      return {
        ok: false,
        status: 400,
        code: 'REMAINING_MISMATCH',
        error: 'Baqi paisa hisaab se match nahi karta.',
      };
    }
  }
  const paymentStatus = String(clean.paymentStatus || '').toLowerCase();
  if (paymentStatus === 'paid' && total !== null && total > 0 && paid < total - 1) {
    return {
      ok: false,
      status: 400,
      code: 'PAID_WITHOUT_MONEY',
      error: 'Paisa poora mile baghair paid nahi ho sakta.',
    };
  }
  const nextStatus = String(clean.status || '').toLowerCase();
  if (
    nextStatus === 'completed' &&
    !params.isManager &&
    total !== null &&
    total > 0 &&
    paid < total - 1 &&
    paymentStatus !== 'paid'
  ) {
    return {
      ok: false,
      status: 400,
      code: 'COMPLETE_WITHOUT_PAYMENT',
      error: 'Paisa poora mile baghair order complete nahi ho sakta.',
    };
  }
  return {ok: true, clean};
}

// Rider assignment ownership: maujooda record hi saboot hai, body mein
// likha riderId/riderEmail saboot nahi.
export function riderOwnsAssignment(params: {
  existing: Record<string, unknown> | null;
  uid: string;
  email?: string;
}): boolean {
  const existing = params.existing;
  if (!existing) return false;
  const riderId = String(existing.riderId || existing.riderFirebaseUid || existing.rider_firebase_uid || '');
  if (riderId && riderId === params.uid) return true;
  const riderEmail = String(existing.riderEmail || existing.rider_email || '').trim().toLowerCase();
  const email = String(params.email || '').trim().toLowerCase();
  return Boolean(email && riderEmail && riderEmail === email);
}

// Print job write: bill wala job sirf claim raaste se, aam PUT se printed
// jhoota nahi banega. Waiter/Kitchen sirf kitchen ticket.
export function validatePrintJobWrite(params: {
  jobId: string;
  payload: Record<string, unknown>;
  isAdmin: boolean;
  isWaiterOrKitchenOnly: boolean;
}): {ok: true} | {ok: false; status: number; code: string; error: string} {
  const jobType = String(params.payload.jobType || params.payload.job_type || '');
  const status = String(params.payload.status || '').toLowerCase();
  const isBill =
    params.jobId.startsWith('billprint_') ||
    ['customer_bill', 'customer_receipt', 'table_bill', 'duplicate_receipt', 'takeaway_receipt', 'delivery_receipt'].includes(jobType);
  if (isBill && !params.isAdmin) {
    return {
      ok: false,
      status: 403,
      code: 'BILL_PRINT_RECORD_LOCKED',
      error: 'Bill print record sirf bill-print claim/confirm/fail se badlega.',
    };
  }
  if (params.isWaiterOrKitchenOnly && jobType && !['kitchen_ticket', 'kitchen_addon'].includes(jobType)) {
    return {
      ok: false,
      status: 403,
      code: 'PRINT_JOB_ROLE_LOCKED',
      error: 'Waiter/Kitchen sirf kitchen ticket print kar sakta hai.',
    };
  }
  if (status === 'printed' && isBill && !params.isAdmin) {
    return {
      ok: false,
      status: 403,
      code: 'BILL_PRINT_RECORD_LOCKED',
      error: 'Bill printed sirf claim confirm se hoga.',
    };
  }
  return {ok: true};
}
