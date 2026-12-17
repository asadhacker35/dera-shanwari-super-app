import type {
  CustomerRecord,
  KhataTransaction,
  KhataTransactionType,
  OrderRecord,
  PaymentLedgerEntry,
  PaymentStatusNormalized,
} from '../types';
import {getKarachiDateKey} from './format';

export interface OrderPaymentSummary {
  totalBillPkr: number;
  totalValidPaidPkr: number;
  totalRefundedPkr: number;
  creditTransferredPkr: number;
  remainingBalancePkr: number;
  paymentStatusNormalized: PaymentStatusNormalized;
  legacyPaymentStatus: OrderRecord['paymentStatus'];
  methodBreakdown: {method: string; amountPkr: number}[];
  activeEntries: PaymentLedgerEntry[];
  reversedEntryIds: string[];
}

const NON_COLLECTED_STATUSES = new Set(['rejected', 'reversed']);
const REFUND_STATUSES = new Set(['refunded']);

export function computeOrderPaymentSummary(
  order: Pick<
    OrderRecord,
    | 'totalPkr'
    | 'paidPkr'
    | 'refundedPkr'
    | 'creditTransferredPkr'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'paymentLedger'
  >,
): OrderPaymentSummary {
  const totalBillPkr = Math.max(0, Math.round(Number(order.totalPkr) || 0));
  const creditTransferredPkr = Math.max(0, Math.round(Number(order.creditTransferredPkr) || 0));
  const ledger = Array.isArray(order.paymentLedger) ? order.paymentLedger : [];

  const reversedIds = new Set<string>();
  for (const entry of ledger) {
    if (entry.status === 'reversed' && entry.reversalOfId) {
      reversedIds.add(entry.reversalOfId);
    }
    if (entry.action === 'reversal' && entry.reversalOfId) {
      reversedIds.add(entry.reversalOfId);
    }
  }

  let ledgerPaidPkr = 0;
  let ledgerRefundedPkr = 0;
  const activeEntries: PaymentLedgerEntry[] = [];
  const methodTotals = new Map<string, number>();

  for (const entry of ledger) {
    const rawAmount = Math.round(Number(entry.amountPkr) || 0);
    const status = entry.status || 'received';

    if (entry.action === 'reversal' || status === 'reversed') {
      continue;
    }
    if (reversedIds.has(entry.id) || NON_COLLECTED_STATUSES.has(status)) {
      continue;
    }

    if (entry.action === 'refund' || REFUND_STATUSES.has(status) || rawAmount < 0) {
      ledgerRefundedPkr += Math.abs(rawAmount);
      activeEntries.push(entry);
      continue;
    }

    if (rawAmount > 0) {
      ledgerPaidPkr += rawAmount;
      activeEntries.push(entry);
      const methodLabel = (entry.method || order.paymentMethod || 'Cash').trim() || 'Cash';
      methodTotals.set(methodLabel, (methodTotals.get(methodLabel) || 0) + rawAmount);
    }
  }

  // Fallback for legacy orders created without paymentLedger entries
  let totalValidPaidPkr = ledgerPaidPkr;
  let totalRefundedPkr = Math.max(ledgerRefundedPkr, Math.max(0, Math.round(Number(order.refundedPkr) || 0)));

  const hasNonReversalLedgerActivity =
    ledgerPaidPkr > 0 || ledgerRefundedPkr > 0 || reversedIds.size > 0 || ledger.some((e) => e.status === 'reversed');

  if (!hasNonReversalLedgerActivity) {
    const rawPaid = Math.max(0, Math.round(Number(order.paidPkr) || 0));
    if (order.paymentStatus === 'paid' && rawPaid === 0 && totalBillPkr > 0) {
      totalValidPaidPkr = Math.max(0, totalBillPkr - creditTransferredPkr);
    } else {
      totalValidPaidPkr = rawPaid;
    }
    if (totalValidPaidPkr > 0 && methodTotals.size === 0) {
      const m = (order.paymentMethod || 'Cash').trim() || 'Cash';
      methodTotals.set(m, totalValidPaidPkr);
    }
  } else {
    totalValidPaidPkr = Math.max(0, ledgerPaidPkr - totalRefundedPkr);
  }

  const netSettledAgainstBill = totalValidPaidPkr + creditTransferredPkr;
  const remainingBalancePkr = Math.max(0, totalBillPkr - netSettledAgainstBill);

  let paymentStatusNormalized: PaymentStatusNormalized;
  let legacyPaymentStatus: OrderRecord['paymentStatus'];

  if (totalRefundedPkr > 0 && totalValidPaidPkr === 0 && (order.paymentStatus === 'refunded' || ledgerRefundedPkr > 0)) {
    paymentStatusNormalized = 'REFUNDED';
    legacyPaymentStatus = 'refunded';
  } else if (totalRefundedPkr > 0 && totalValidPaidPkr > 0 && totalValidPaidPkr < totalBillPkr) {
    paymentStatusNormalized = 'PARTIALLY_REFUNDED';
    legacyPaymentStatus = 'partial';
  } else if (totalBillPkr === 0 && order.paymentStatus === 'paid') {
    paymentStatusNormalized = 'PAID';
    legacyPaymentStatus = 'paid';
  } else if (totalBillPkr > 0 && totalValidPaidPkr >= totalBillPkr) {
    paymentStatusNormalized = 'PAID';
    legacyPaymentStatus = 'paid';
  } else if (totalValidPaidPkr > 0 || creditTransferredPkr > 0) {
    // Even if part was moved to Khata, cash collection against bill is partial unless cash paid covers bill;
    // keep Remaining Balance exact against unpaid bill portion
    paymentStatusNormalized = remainingBalancePkr === 0 && totalValidPaidPkr >= totalBillPkr ? 'PAID' : 'PARTIALLY_PAID';
    legacyPaymentStatus = paymentStatusNormalized === 'PAID' ? 'paid' : 'partial';
  } else {
    paymentStatusNormalized = 'UNPAID';
    legacyPaymentStatus = 'unpaid';
  }

  return {
    totalBillPkr,
    totalValidPaidPkr,
    totalRefundedPkr,
    creditTransferredPkr,
    remainingBalancePkr,
    paymentStatusNormalized,
    legacyPaymentStatus,
    methodBreakdown: Array.from(methodTotals.entries()).map(([method, amountPkr]) => ({method, amountPkr})),
    activeEntries,
    reversedEntryIds: Array.from(reversedIds),
  };
}

export interface PaymentRowInput {
  method: string;
  amountPkr: number;
  transactionId?: string;
  note?: string;
}

export function validatePaymentEntries(params: {
  order: Pick<
    OrderRecord,
    'totalPkr' | 'paidPkr' | 'refundedPkr' | 'creditTransferredPkr' | 'paymentMethod' | 'paymentStatus' | 'paymentLedger'
  >;
  payments: PaymentRowInput[];
  allowOverpaymentRefund?: boolean;
}): {
  valid: boolean;
  error?: string;
  totalCollectingPkr: number;
  projectedRemainingBalancePkr: number;
  projectedStatusNormalized: PaymentStatusNormalized;
} {
  const summary = computeOrderPaymentSummary(params.order);
  if (!Array.isArray(params.payments) || params.payments.length === 0) {
    return {
      valid: false,
      error: 'Enter at least one payment amount greater than Rs 0.',
      totalCollectingPkr: 0,
      projectedRemainingBalancePkr: summary.remainingBalancePkr,
      projectedStatusNormalized: summary.paymentStatusNormalized,
    };
  }

  let totalCollectingPkr = 0;
  for (const row of params.payments) {
    const amt = Number(row.amountPkr);
    if (!Number.isFinite(amt) || amt <= 0) {
      return {
        valid: false,
        error: `Invalid payment amount (${row.amountPkr}). Every payment row must be greater than Rs 0.`,
        totalCollectingPkr: 0,
        projectedRemainingBalancePkr: summary.remainingBalancePkr,
        projectedStatusNormalized: summary.paymentStatusNormalized,
      };
    }
    if (!row.method || !row.method.trim()) {
      return {
        valid: false,
        error: 'Select a valid payment method for every payment row.',
        totalCollectingPkr: 0,
        projectedRemainingBalancePkr: summary.remainingBalancePkr,
        projectedStatusNormalized: summary.paymentStatusNormalized,
      };
    }
    totalCollectingPkr += Math.round(amt);
  }

  if (totalCollectingPkr > summary.remainingBalancePkr && !params.allowOverpaymentRefund) {
    return {
      valid: false,
      error: `Collected amount (Rs ${totalCollectingPkr.toLocaleString()}) exceeds remaining balance (Rs ${summary.remainingBalancePkr.toLocaleString()}). Reduce amount or authorize overpayment/refund.`,
      totalCollectingPkr,
      projectedRemainingBalancePkr: summary.remainingBalancePkr,
      projectedStatusNormalized: summary.paymentStatusNormalized,
    };
  }

  const projectedRemainingBalancePkr = Math.max(0, summary.remainingBalancePkr - totalCollectingPkr);
  const projectedTotalPaid = summary.totalValidPaidPkr + totalCollectingPkr;
  const projectedStatusNormalized: PaymentStatusNormalized =
    summary.totalBillPkr > 0 && projectedTotalPaid >= summary.totalBillPkr
      ? 'PAID'
      : projectedTotalPaid > 0
        ? 'PARTIALLY_PAID'
        : 'UNPAID';

  return {
    valid: true,
    totalCollectingPkr,
    projectedRemainingBalancePkr,
    projectedStatusNormalized,
  };
}

export function buildPaymentLedgerEntry(params: {
  orderId: string;
  method: string;
  amountPkr: number;
  receivedBy: string;
  deviceId?: string;
  customerId?: string;
  transactionId?: string;
  note?: string;
  action?: string;
  status?: PaymentLedgerEntry['status'];
  idempotencyKey?: string;
  createdAt?: string;
}): PaymentLedgerEntry {
  const createdAt = params.createdAt || new Date().toISOString();
  const suffix = Math.random().toString(36).slice(2, 8);
  const id = `pay_${Date.now().toString(36)}_${suffix}`;
  return {
    id,
    idempotencyKey: params.idempotencyKey || `${params.orderId}_${id}`,
    orderId: params.orderId,
    ...(params.customerId ? {customerId: params.customerId} : {}),
    ...(params.deviceId ? {deviceId: params.deviceId} : {}),
    method: params.method.trim(),
    amountPkr: Math.round(params.amountPkr),
    action: params.action || 'counter_collection',
    status: params.status || 'received',
    receivedBy: params.receivedBy,
    ...(params.transactionId?.trim() ? {transactionId: params.transactionId.trim()} : {}),
    ...(params.note?.trim() ? {note: params.note.trim()} : {}),
    createdAt,
  };
}

export function buildReversalLedgerEntry(params: {
  orderId: string;
  targetEntry: PaymentLedgerEntry;
  actor: string;
  reason: string;
  deviceId?: string;
  isRefund?: boolean;
  createdAt?: string;
}): PaymentLedgerEntry {
  const createdAt = params.createdAt || new Date().toISOString();
  const id = `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    idempotencyKey: `rev_${params.orderId}_${params.targetEntry.id}`,
    orderId: params.orderId,
    reversalOfId: params.targetEntry.id,
    ...(params.deviceId ? {deviceId: params.deviceId} : {}),
    method: params.targetEntry.method,
    amountPkr: -Math.abs(Math.round(params.targetEntry.amountPkr)),
    action: params.isRefund ? 'refund' : 'reversal',
    status: params.isRefund ? 'refunded' : 'reversed',
    receivedBy: params.actor,
    note: params.reason.trim() || 'Payment entry reversed by authorized staff',
    createdAt,
  };
}

export interface CreditLimitEvaluation {
  creditLimitPkr: number;
  currentBalancePkr: number;
  requestedCreditPkr: number;
  projectedBalancePkr: number;
  remainingCreditCapacityPkr: number;
  allowedWithoutOverride: boolean;
  requiresAdminOverride: boolean;
  reason?: string;
  nextCreditStatus: NonNullable<CustomerRecord['creditStatus']>;
}

export function evaluateCustomerCreditLimit(params: {
  creditLimitPkr?: number;
  currentBalancePkr?: number;
  requestedCreditPkr: number;
  isIdentifiedCustomer: boolean;
  isSuspended?: boolean;
}): CreditLimitEvaluation {
  const creditLimitPkr = Math.max(0, Math.round(Number(params.creditLimitPkr) || 0));
  const currentBalancePkr = Math.max(0, Math.round(Number(params.currentBalancePkr) || 0));
  const requestedCreditPkr = Math.max(0, Math.round(Number(params.requestedCreditPkr) || 0));
  const projectedBalancePkr = currentBalancePkr + requestedCreditPkr;
  const remainingCreditCapacityPkr = Math.max(0, creditLimitPkr - currentBalancePkr);

  const computeNextStatus = (bal: number): NonNullable<CustomerRecord['creditStatus']> => {
    if (params.isSuspended) return 'suspended';
    if (creditLimitPkr > 0 && bal > creditLimitPkr) return 'over_limit';
    if (creditLimitPkr > 0 && bal >= creditLimitPkr * 0.8) return 'near_limit';
    return 'good';
  };

  if (!params.isIdentifiedCustomer) {
    return {
      creditLimitPkr,
      currentBalancePkr,
      requestedCreditPkr,
      projectedBalancePkr,
      remainingCreditCapacityPkr,
      allowedWithoutOverride: false,
      requiresAdminOverride: true,
      reason: 'Customer must be identified (Name & Phone) before assigning Khata credit unless Owner/Admin PIN override is provided.',
      nextCreditStatus: computeNextStatus(projectedBalancePkr),
    };
  }

  if (params.isSuspended) {
    return {
      creditLimitPkr,
      currentBalancePkr,
      requestedCreditPkr,
      projectedBalancePkr,
      remainingCreditCapacityPkr,
      allowedWithoutOverride: false,
      requiresAdminOverride: true,
      reason: 'Customer Khata credit account is suspended. Owner/Admin PIN override required.',
      nextCreditStatus: 'suspended',
    };
  }

  if (requestedCreditPkr > 0 && creditLimitPkr <= 0) {
    return {
      creditLimitPkr: 0,
      currentBalancePkr,
      requestedCreditPkr,
      projectedBalancePkr,
      remainingCreditCapacityPkr: 0,
      allowedWithoutOverride: false,
      requiresAdminOverride: true,
      reason: 'Customer has Rs 0 credit limit configured. Set a credit limit or enter Owner/Admin PIN override.',
      nextCreditStatus: 'over_limit',
    };
  }

  if (requestedCreditPkr > 0 && projectedBalancePkr > creditLimitPkr) {
    return {
      creditLimitPkr,
      currentBalancePkr,
      requestedCreditPkr,
      projectedBalancePkr,
      remainingCreditCapacityPkr,
      allowedWithoutOverride: false,
      requiresAdminOverride: true,
      reason: `Credit limit exceeded: Available capacity is Rs ${remainingCreditCapacityPkr.toLocaleString()} (Limit Rs ${creditLimitPkr.toLocaleString()}, Current Due Rs ${currentBalancePkr.toLocaleString()}, Requested Rs ${requestedCreditPkr.toLocaleString()}). Owner/Admin PIN override required.`,
      nextCreditStatus: 'over_limit',
    };
  }

  return {
    creditLimitPkr,
    currentBalancePkr,
    requestedCreditPkr,
    projectedBalancePkr,
    remainingCreditCapacityPkr,
    allowedWithoutOverride: true,
    requiresAdminOverride: false,
    nextCreditStatus: computeNextStatus(projectedBalancePkr),
  };
}

export function buildKhataTransactionRecord(params: {
  idempotencyKey: string;
  customer: Pick<CustomerRecord, 'id' | 'name' | 'phone' | 'khataBalancePkr'>;
  type: KhataTransactionType;
  amountPkr: number;
  orderId?: string;
  orderNumber?: string;
  paymentMethod?: string;
  referenceNote?: string;
  approvedByAdmin?: string;
  adminOverrideUsed?: boolean;
  createdBy: string;
  createdByRole: KhataTransaction['createdByRole'];
  deviceId: string;
  createdAt?: string;
}): KhataTransaction {
  const createdAt = params.createdAt || new Date().toISOString();
  const absAmount = Math.max(0, Math.round(Number(params.amountPkr) || 0));
  const balanceBeforePkr = Math.max(0, Math.round(Number(params.customer.khataBalancePkr) || 0));

  let signedDeltaPkr = 0;
  if (params.type === 'credit_charge') signedDeltaPkr = absAmount;
  else if (params.type === 'repayment') signedDeltaPkr = -absAmount;
  else if (params.type === 'reversal') signedDeltaPkr = -absAmount;
  else signedDeltaPkr = Math.round(Number(params.amountPkr) || 0);

  const balanceAfterPkr = Math.max(0, balanceBeforePkr + signedDeltaPkr);
  const dateKey = getKarachiDateKey(createdAt) || createdAt.slice(0, 10);
  const monthKey = dateKey.slice(0, 7);
  const safeId = params.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);

  return {
    id: safeId,
    idempotencyKey: params.idempotencyKey,
    customerId: params.customer.id,
    customerName: params.customer.name,
    customerPhone: params.customer.phone,
    type: params.type,
    amountPkr: absAmount,
    signedDeltaPkr,
    balanceBeforePkr,
    balanceAfterPkr,
    ...(params.orderId ? {orderId: params.orderId} : {}),
    ...(params.orderNumber ? {orderNumber: params.orderNumber} : {}),
    ...(params.paymentMethod ? {paymentMethod: params.paymentMethod} : {}),
    ...(params.referenceNote ? {referenceNote: params.referenceNote.trim()} : {}),
    ...(params.approvedByAdmin ? {approvedByAdmin: params.approvedByAdmin} : {}),
    ...(params.adminOverrideUsed ? {adminOverrideUsed: true} : {}),
    createdBy: params.createdBy,
    createdByRole: params.createdByRole,
    deviceId: params.deviceId,
    dateKey,
    monthKey,
    createdAt,
  };
}

export type SyncHealthState = 'offline' | 'pending_sync' | 'syncing' | 'synced' | 'sync_failed';

export function evaluateSyncStatus(params: {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncError?: string | null;
}): {state: SyncHealthState; label: string} {
  if (!params.isOnline) {
    return {
      state: 'offline',
      label: params.pendingCount > 0 ? `Offline (${params.pendingCount} Queued)` : 'Offline',
    };
  }
  if (params.isSyncing) {
    return {
      state: 'syncing',
      label: params.pendingCount > 0 ? `Syncing (${params.pendingCount})...` : 'Syncing...',
    };
  }
  if (params.lastSyncError) {
    return {
      state: 'sync_failed',
      label: params.pendingCount > 0 ? `Sync Failed (${params.pendingCount} Queued)` : 'Sync Failed',
    };
  }
  if (params.pendingCount > 0) {
    return {
      state: 'pending_sync',
      label: `Pending Sync (${params.pendingCount})`,
    };
  }
  return {
    state: 'synced',
    label: 'Synced',
  };
}
