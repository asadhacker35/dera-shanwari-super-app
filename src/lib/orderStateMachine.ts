import type {
  AdminRole,
  CashHandoverStatus,
  IncompleteReason,
  OperationalOrderState,
  OrderRecord,
  OrderStatus,
  PaymentLifecycleState,
  RiderAssignment,
} from '../types';
export {getOrCreateDeviceId} from './offlineOutbox';

export const INCOMPLETE_REASON_OPTIONS: {value: IncompleteReason; label: string}[] = [
  {value: 'customer_cancelled', label: 'Customer Cancelled'},
  {value: 'customer_walked_out', label: 'Customer Walked Out'},
  {value: 'duplicate_order', label: 'Duplicate Order'},
  {value: 'wrong_entry', label: 'Wrong Entry'},
  {value: 'kitchen_unable_to_prepare', label: 'Kitchen Unable to Prepare'},
  {value: 'payment_issue', label: 'Payment Issue'},
  {value: 'delivery_failed', label: 'Delivery Failed'},
  {value: 'other', label: 'Other'},
];

export const RIDER_LOCATION_STALE_MS = 2 * 60 * 1000; // 2 minutes freshness SLA

export function isVerifiedOnlinePaid(order: Pick<OrderRecord, 'paymentMethod' | 'paymentStatus' | 'paymentVerificationStatus' | 'paymentState'>): boolean {
  if (order.paymentState === 'ONLINE_PAID_VERIFIED') return true;
  const method = (order.paymentMethod || '').toLowerCase();
  const isCashOrCod = !method || method.includes('cash') || method.includes('cod');
  if (isCashOrCod) return false;
  return order.paymentStatus === 'paid' || order.paymentVerificationStatus === 'verified';
}

export function isCodOrder(order: Pick<OrderRecord, 'orderType' | 'paymentMethod' | 'paymentStatus' | 'paymentVerificationStatus' | 'paymentState'>): boolean {
  if (order.orderType !== 'delivery') return false;
  if (isVerifiedOnlinePaid(order)) return false;
  const method = (order.paymentMethod || '').toLowerCase();
  return !method || method.includes('cash') || method.includes('cod');
}

export function isCodAssignmentRecord(a: Pick<RiderAssignment, 'paymentMethod' | 'paymentStatus'>): boolean {
  if (a.paymentStatus === 'paid') return false;
  const method = (a.paymentMethod || '').toLowerCase();
  return !method || method.includes('cash') || method.includes('cod');
}

export function isIncomingNewOrderStatus(status?: string | null): boolean {
  const st = String(status || '').trim().toLowerCase();
  return st === 'new' || st === 'pending';
}

function deriveOperationalStateFromStatus(
  order: Pick<
    OrderRecord,
    'status' | 'orderType' | 'riderId' | 'paymentMethod' | 'paymentStatus' | 'paymentVerificationStatus' | 'paymentState' | 'codCollectionStatus' | 'bumpedAt'
  >,
): OperationalOrderState {
  if (order.bumpedAt && order.status !== 'completed' && order.status !== 'cancelled') {
    return 'BUMPED_INCOMPLETE';
  }
  switch (String(order.status || '').toLowerCase()) {
    case 'new':
    case 'pending':
      return 'NEW';
    case 'accepted':
      return 'CONFIRMED';
    case 'preparing':
      return 'PREPARING';
    case 'ready':
      return order.riderId ? 'ASSIGNED_TO_RIDER' : 'READY';
    case 'dispatched':
      return 'OUT_FOR_DELIVERY';
    case 'delivered':
      if (isCodOrder(order) && order.codCollectionStatus !== 'received_at_counter') {
        return 'DELIVERED_PENDING_HANDOVER';
      }
      return 'COMPLETED';
    case 'completed':
      return 'COMPLETED';
    case 'cancelled':
      return 'CANCELLED';
    default:
      return 'NEW';
  }
}

export function resolveOperationalState(
  order: Pick<
    OrderRecord,
    'status' | 'operationalState' | 'orderType' | 'riderId' | 'paymentMethod' | 'paymentStatus' | 'paymentVerificationStatus' | 'paymentState' | 'codCollectionStatus' | 'bumpedAt'
  >,
): OperationalOrderState {
  const fromStatus = deriveOperationalStateFromStatus(order);
  const explicit = order.operationalState;
  if (!explicit) return fromStatus;

  // Always allow explicit BUMPED_INCOMPLETE / ABANDONED flags on non-terminal orders
  if (
    (explicit === 'BUMPED_INCOMPLETE' || explicit === 'ABANDONED') &&
    fromStatus !== 'COMPLETED' &&
    fromStatus !== 'CANCELLED'
  ) {
    return explicit;
  }

  const st = String(order.status || '').toLowerCase();
  // Never let a stale operationalState override a contradictory authoritative status
  if (
    (explicit === 'DELIVERED_PENDING_HANDOVER' || explicit === 'COMPLETED') &&
    ['new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched'].includes(st)
  ) {
    return fromStatus;
  }
  if (explicit === 'CANCELLED' && st && st !== 'cancelled') {
    return fromStatus;
  }
  if (
    ['NEW', 'NEW_INCOMING', 'CONFIRMED', 'SENT_TO_KITCHEN', 'PREPARING', 'READY', 'ASSIGNED_TO_RIDER'].includes(explicit) &&
    ['dispatched', 'delivered', 'completed', 'cancelled'].includes(st)
  ) {
    return fromStatus;
  }
  return explicit;
}

export function resolvePaymentLifecycleState(
  order: Pick<
    OrderRecord,
    'orderType' | 'paymentMethod' | 'paymentStatus' | 'paymentVerificationStatus' | 'paymentState' | 'codCollectionStatus'
  >,
): PaymentLifecycleState {
  if (order.paymentState) return order.paymentState;
  const method = (order.paymentMethod || '').toLowerCase();
  const isOnlineMethod = Boolean(method) && !method.includes('cash') && !method.includes('cod');

  if (isOnlineMethod) {
    if (order.paymentVerificationStatus === 'rejected') return 'PAYMENT_ISSUE';
    if (order.paymentStatus === 'paid' || order.paymentVerificationStatus === 'verified') {
      return 'ONLINE_PAID_VERIFIED';
    }
    return 'ONLINE_PAID_PENDING_VERIFY';
  }

  if (order.orderType === 'delivery') {
    if (order.codCollectionStatus === 'received_at_counter' || order.paymentStatus === 'paid') {
      return 'COD_HANDED_TO_COUNTER';
    }
    if (order.codCollectionStatus === 'disputed') return 'PAYMENT_ISSUE';
    if (
      order.codCollectionStatus === 'collected_by_rider' ||
      order.codCollectionStatus === 'submitted_to_counter'
    ) {
      return 'COD_COLLECTED_BY_RIDER';
    }
    return 'COD_PENDING_COLLECTION';
  }

  return order.paymentStatus === 'paid' ? 'PAID_COMPLETE' : 'UNPAID';
}

export function mapOperationalToLegacyStatus(opState: OperationalOrderState): OrderStatus {
  switch (opState) {
    case 'NEW':
      return 'pending';
    case 'CONFIRMED':
      return 'accepted';
    case 'PREPARING':
      return 'preparing';
    case 'READY':
    case 'ASSIGNED_TO_RIDER':
      return 'ready';
    case 'PICKED_UP':
    case 'OUT_FOR_DELIVERY':
      return 'dispatched';
    case 'DELIVERED_PENDING_HANDOVER':
      return 'delivered';
    case 'COMPLETED':
      return 'completed';
    case 'CANCELLED':
    case 'ABANDONED':
      return 'cancelled';
    case 'BUMPED_INCOMPLETE':
      return 'pending';
  }
}

/**
 * Determines whether an order should stay visible in the Counter App active workflow.
 * Per spec:
 * - Completed orders MUST disappear from Counter active screens (remain permanently in Firebase for Admin).
 * - Bumped/Incomplete orders disappear from normal Counter active queue and surface in Admin Oversight.
 * - COD orders NEVER leave Counter active workflow until COD_HANDED_TO_COUNTER is confirmed.
 */
export function isOrderVisibleInCounterActiveBoard(order: OrderRecord): boolean {
  const opState = resolveOperationalState(order);
  if (opState === 'COMPLETED' || opState === 'CANCELLED' || opState === 'ABANDONED' || opState === 'BUMPED_INCOMPLETE') {
    return false;
  }
  if (order.status === 'completed' || order.status === 'cancelled') {
    return false;
  }
  if (order.status === 'delivered') {
    // Only keep delivered orders in Counter if COD cash handover is still pending
    return isCodOrder(order) && order.codCollectionStatus !== 'received_at_counter';
  }
  return true;
}

/**
 * Determines whether an order is in the COD Awaiting Cash Handover final stage column in Counter App.
 */
export function isAwaitingCodCashHandover(order: OrderRecord, assignment?: RiderAssignment | null): boolean {
  if (!isCodOrder(order)) return false;
  const opState = resolveOperationalState(order);
  const handoverStatus: CashHandoverStatus | undefined = assignment?.cashHandoverStatus;
  if (order.codCollectionStatus === 'received_at_counter' || handoverStatus === 'received_at_counter') {
    return false;
  }
  return (
    opState === 'DELIVERED_PENDING_HANDOVER' ||
    order.status === 'delivered' ||
    assignment?.status === 'delivered'
  );
}

/**
 * Determines whether a rider has accepted/picked up the assignment so customer PII
 * (phone, full address, GPS navigation, WhatsApp/Call) can be revealed.
 */
export function isRiderAuthorizedForCustomerDetails(status: RiderAssignment['status']): boolean {
  return (
    status === 'accepted' ||
    status === 'arrived_restaurant' ||
    status === 'picked_up' ||
    status === 'arrived_customer' ||
    status === 'delivered'
  );
}

export interface CodReconciliationResult {
  expectedPkr: number;
  riderCollectedPkr: number;
  counterReceivedPkr: number;
  discrepancyPkr: number;
  shortagePkr: number;
  hasDiscrepancy: boolean;
  codCollectionStatus: NonNullable<OrderRecord['codCollectionStatus']>;
  cashHandoverStatus: CashHandoverStatus;
  operationalState: OperationalOrderState;
  paymentState: PaymentLifecycleState;
  legacyOrderStatus: OrderStatus;
  legacyPaymentStatus: OrderRecord['paymentStatus'];
}

export function evaluateCodHandover(params: {
  expectedPkr: number;
  riderCollectedPkr?: number;
  counterReceivedPkr: number;
  markDisputed?: boolean;
  note?: string;
}): CodReconciliationResult {
  const expectedPkr = Math.max(0, Math.round(Number(params.expectedPkr) || 0));
  const riderCollectedPkr =
    typeof params.riderCollectedPkr === 'number' && Number.isFinite(params.riderCollectedPkr)
      ? Math.max(0, Math.round(params.riderCollectedPkr))
      : expectedPkr;
  const counterReceivedPkr = Math.max(0, Math.round(Number(params.counterReceivedPkr) || 0));
  const discrepancyPkr = expectedPkr - counterReceivedPkr;
  const shortagePkr = Math.max(0, discrepancyPkr);
  const hasDiscrepancy = Boolean(params.markDisputed) || discrepancyPkr !== 0;

  if (hasDiscrepancy) {
    return {
      expectedPkr,
      riderCollectedPkr,
      counterReceivedPkr,
      discrepancyPkr,
      shortagePkr,
      hasDiscrepancy: true,
      codCollectionStatus: 'disputed',
      cashHandoverStatus: 'disputed',
      // Disputed / short COD MUST stay out of COMPLETED until Admin resolves discrepancy
      operationalState: 'DELIVERED_PENDING_HANDOVER',
      paymentState: 'PAYMENT_ISSUE',
      legacyOrderStatus: 'delivered',
      legacyPaymentStatus: counterReceivedPkr > 0 ? 'partial' : 'unpaid',
    };
  }

  return {
    expectedPkr,
    riderCollectedPkr,
    counterReceivedPkr,
    discrepancyPkr: 0,
    shortagePkr: 0,
    hasDiscrepancy: false,
    codCollectionStatus: 'received_at_counter',
    cashHandoverStatus: 'received_at_counter',
    operationalState: 'COMPLETED',
    paymentState: 'COD_HANDED_TO_COUNTER',
    legacyOrderStatus: 'completed',
    legacyPaymentStatus: 'paid',
  };
}

/**
 * Role Capability Guards (mirrored in firestore.rules)
 */
export function canRoleFreeTable(role: AdminRole | 'rider' | 'customer'): boolean {
  return role === 'counter' || role === 'cashier' || role === 'manager' || role === 'owner';
}

export function canRoleViewAccounting(role: AdminRole | 'rider' | 'customer'): boolean {
  return role === 'owner' || role === 'manager' || role === 'accountant';
}

export function canRoleDeleteOrder(role: AdminRole | 'rider' | 'customer'): boolean {
  return role === 'owner' || role === 'manager';
}

export function canRoleConfirmCodHandover(role: AdminRole | 'rider' | 'customer'): boolean {
  return role === 'counter' || role === 'cashier' || role === 'manager' || role === 'owner';
}

export function canRoleResolveBumpException(role: AdminRole | 'rider' | 'customer'): boolean {
  return role === 'owner' || role === 'manager';
}

export function getLocationFreshness(
  updatedAtIso?: string,
  nowMs: number = Date.now(),
): {status: 'live' | 'stale' | 'offline'; ageSeconds: number | null; label: string} {
  if (!updatedAtIso) {
    return {status: 'offline', ageSeconds: null, label: 'No GPS signal'};
  }
  const parsed = Date.parse(updatedAtIso);
  if (!Number.isFinite(parsed)) {
    return {status: 'offline', ageSeconds: null, label: 'Unknown timestamp'};
  }
  const ageMs = Math.max(0, nowMs - parsed);
  const ageSeconds = Math.floor(ageMs / 1000);
  if (ageMs <= RIDER_LOCATION_STALE_MS) {
    const label = ageSeconds < 15 ? 'Live now' : `Live (${ageSeconds}s ago)`;
    return {status: 'live', ageSeconds, label};
  }
  const mins = Math.floor(ageSeconds / 60);
  const label = mins >= 60 ? `Stale (${Math.floor(mins / 60)}h ${mins % 60}m ago)` : `Stale (${mins}m ago)`;
  return {status: 'stale', ageSeconds, label};
}

export function getOperationalStateRank(state: OperationalOrderState): number {
  switch (state) {
    case 'NEW':
      return 10;
    case 'CONFIRMED':
      return 20;
    case 'PREPARING':
      return 30;
    case 'READY':
      return 40;
    case 'ASSIGNED_TO_RIDER':
      return 50;
    case 'PICKED_UP':
    case 'OUT_FOR_DELIVERY':
      return 60;
    case 'DELIVERED_PENDING_HANDOVER':
      return 70;
    case 'COMPLETED':
      return 80;
    case 'BUMPED_INCOMPLETE':
      return 90;
    case 'CANCELLED':
    case 'ABANDONED':
      return 100;
    default:
      return 0;
  }
}

export function isValidCounterTransition(
  from: OperationalOrderState,
  to: OperationalOrderState,
): boolean {
  if (from === to) return true;
  if (to === 'BUMPED_INCOMPLETE') {
    return from !== 'COMPLETED' && from !== 'CANCELLED' && from !== 'ABANDONED';
  }
  const allowed: Record<OperationalOrderState, OperationalOrderState[]> = {
    NEW: ['CONFIRMED', 'PREPARING', 'READY', 'BUMPED_INCOMPLETE', 'CANCELLED'],
    CONFIRMED: ['PREPARING', 'READY', 'BUMPED_INCOMPLETE', 'CANCELLED'],
    PREPARING: ['READY', 'BUMPED_INCOMPLETE', 'CANCELLED'],
    READY: ['ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY', 'COMPLETED', 'BUMPED_INCOMPLETE', 'CANCELLED'],
    ASSIGNED_TO_RIDER: ['PICKED_UP', 'OUT_FOR_DELIVERY', 'COMPLETED', 'BUMPED_INCOMPLETE', 'CANCELLED'],
    PICKED_UP: ['OUT_FOR_DELIVERY', 'DELIVERED_PENDING_HANDOVER', 'COMPLETED', 'BUMPED_INCOMPLETE'],
    OUT_FOR_DELIVERY: ['DELIVERED_PENDING_HANDOVER', 'COMPLETED', 'BUMPED_INCOMPLETE'],
    DELIVERED_PENDING_HANDOVER: ['COMPLETED', 'BUMPED_INCOMPLETE'],
    COMPLETED: [],
    BUMPED_INCOMPLETE: ['PREPARING', 'CANCELLED', 'ABANDONED', 'COMPLETED'],
    CANCELLED: [],
    ABANDONED: [],
  };
  return (allowed[from] || []).includes(to);
}

/**
 * Normalizes a Gmail/email address for deterministic Firestore authorizedEmails/{emailKey} lookup.
 */
export function normalizeAuthorizedEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidStaffEmailFormat(email: string): boolean {
  const clean = normalizeAuthorizedEmailKey(email);
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(clean) && clean.length <= 200;
}

/**
 * Deterministic mapping of any persisted OrderRecord into one of the 5 Counter Board stages
 * (or 'exception' for BUMPED_INCOMPLETE / CANCELLED / ABANDONED orders).
 */
export function resolveCounterBoardStage(
  order: Pick<
    OrderRecord,
    | 'status'
    | 'operationalState'
    | 'orderType'
    | 'riderId'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'paymentVerificationStatus'
    | 'paymentState'
    | 'codCollectionStatus'
    | 'bumpedAt'
    | 'bumpedIncomplete'
  >,
): 'new' | 'preparing' | 'ready' | 'delivery' | 'completed' | 'exception' {
  if (order.bumpedIncomplete) return 'exception';
  const op = resolveOperationalState(order);
  if (op === 'BUMPED_INCOMPLETE' || op === 'CANCELLED' || op === 'ABANDONED') {
    return 'exception';
  }
  if (op === 'NEW' || op === 'CONFIRMED') return 'new';
  if (op === 'PREPARING') return 'preparing';
  if (op === 'READY') return 'ready';
  if (
    op === 'ASSIGNED_TO_RIDER' ||
    op === 'PICKED_UP' ||
    op === 'OUT_FOR_DELIVERY' ||
    op === 'DELIVERED_PENDING_HANDOVER'
  ) {
    return 'delivery';
  }
  return 'completed';
}

/**
 * Maps an OrderRecord into Counter App's 6 live top-strip operational queues:
 *   new | preparing | ready | dispatch | cash_due | completed | exception
 */
export function resolveCounterSixQueue(
  order: Pick<
    OrderRecord,
    | 'status'
    | 'operationalState'
    | 'orderType'
    | 'riderId'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'paymentVerificationStatus'
    | 'paymentState'
    | 'codCollectionStatus'
    | 'bumpedAt'
    | 'bumpedIncomplete'
  >,
  assignment?: Pick<RiderAssignment, 'status' | 'cashHandoverStatus'> | null,
): 'new' | 'preparing' | 'ready' | 'dispatch' | 'cash_due' | 'completed' | 'exception' {
  if (order.bumpedIncomplete) return 'exception';
  const op = resolveOperationalState(order);
  if (op === 'BUMPED_INCOMPLETE' || op === 'CANCELLED' || op === 'ABANDONED') {
    return 'exception';
  }
  if (op === 'NEW' || op === 'CONFIRMED') return 'new';
  if (op === 'PREPARING') return 'preparing';
  if (
    op === 'DELIVERED_PENDING_HANDOVER' ||
    order.codCollectionStatus === 'disputed' ||
    assignment?.cashHandoverStatus === 'with_rider' ||
    assignment?.cashHandoverStatus === 'submitted_by_rider' ||
    assignment?.cashHandoverStatus === 'disputed'
  ) {
    if (isCodOrder(order) && order.codCollectionStatus !== 'received_at_counter') {
      return 'cash_due';
    }
  }
  if (op === 'READY') {
    if (order.orderType === 'delivery' && !order.riderId) return 'dispatch';
    return 'ready';
  }
  if (op === 'ASSIGNED_TO_RIDER' || op === 'PICKED_UP' || op === 'OUT_FOR_DELIVERY') {
    return 'dispatch';
  }
  return 'completed';
}

export function isOrderReadOnlyForStaff(
  order: Pick<OrderRecord, 'status' | 'operationalState'>,
): boolean {
  const op = order.operationalState;
  return (
    order.status === 'completed' ||
    order.status === 'cancelled' ||
    op === 'COMPLETED' ||
    op === 'CANCELLED'
  );
}

export function resolveOrderDisplayStatusLabel(
  order: Pick<
    OrderRecord,
    | 'status'
    | 'operationalState'
    | 'orderType'
    | 'riderId'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'paymentVerificationStatus'
    | 'paymentState'
    | 'codCollectionStatus'
    | 'bumpedAt'
    | 'bumpedIncomplete'
    | 'incompleteReason'
    | 'creditTransferredPkr'
    | 'remainingBalancePkr'
    | 'totalPkr'
    | 'paidPkr'
  >,
): string {
  if (order.incompleteReason === 'delivery_failed') {
    return 'Delivery Failed — Action Required';
  }
  if (order.codCollectionStatus === 'disputed') {
    return 'COD Discrepancy — Admin Review';
  }
  const op = resolveOperationalState(order);
  if (op === 'COMPLETED' || order.status === 'completed') {
    const creditMoved = Math.max(0, Number(order.creditTransferredPkr) || 0);
    const unpaidRem = Math.max(
      0,
      typeof order.remainingBalancePkr === 'number'
        ? order.remainingBalancePkr
        : (Number(order.totalPkr) || 0) - (Number(order.paidPkr) || 0),
    );
    if (creditMoved > 0 || (unpaidRem > 0 && order.paymentStatus !== 'paid')) {
      return 'Completed — Udhaar Due';
    }
    return 'Completed';
  }
  if (op === 'DELIVERED_PENDING_HANDOVER') return 'Delivered — Cash Due at Counter';
  if (op === 'BUMPED_INCOMPLETE') return 'Incomplete — Flagged for Admin';
  return op.replace(/_/g, ' ');
}

/**
 * Enforces order-type-specific completion rules:
 * - Delivery orders CANNOT be completed from READY without going through rider delivery.
 * - COD delivery orders CANNOT be completed without COD cash handover confirmation (unless audited exception).
 * - Online-paid delivery orders CAN complete immediately upon valid delivery without waiting for COD handover.
 */
export function canCounterCompleteOrderDirectly(
  order: Pick<
    OrderRecord,
    | 'status'
    | 'operationalState'
    | 'orderType'
    | 'riderId'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'paymentVerificationStatus'
    | 'paymentState'
    | 'codCollectionStatus'
    | 'bumpedAt'
  >,
): {allowed: boolean; reason?: string} {
  const op = resolveOperationalState(order);
  if (op === 'COMPLETED' || op === 'CANCELLED' || op === 'ABANDONED') {
    return {allowed: false, reason: 'Order is already finalized.'};
  }
  if (order.orderType === 'delivery') {
    if (isCodOrder(order) && order.codCollectionStatus !== 'received_at_counter') {
      return {
        allowed: false,
        reason: 'COD delivery cannot be finalized until rider delivers and Counter confirms COD cash handover.',
      };
    }
    if (op === 'NEW' || op === 'CONFIRMED' || op === 'PREPARING' || op === 'READY') {
      return {
        allowed: false,
        reason: 'Delivery order must be assigned to a rider and delivered before marking Completed.',
      };
    }
    return {allowed: true};
  }
  // Dine-in & Takeaway can only complete once READY (or after settlement from READY)
  if (op !== 'READY') {
    return {
      allowed: false,
      reason: `Move order to READY before completing (current stage: ${op}).`,
    };
  }
  return {allowed: true};
}

function stripPhoneAndGps(raw: string): string {
  return String(raw || '')
    .replace(/\+?\d[\d\s\-()]{8,16}\d/g, '')
    .replace(/https?:\/\/\S*(?:maps|goo\.gl|google\.com\/maps)\S*/gi, '')
    .replace(/-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Builds the owner-approved Rider push notification payload for a new assignment.
 * Includes: customer name, short delivery address/area, parcel summary, and payment line
 * ("COD Rs X" or "ONLINE PAID — do not collect cash").
 * STRICT PRIVACY RULE: NEVER include customer phone number or exact GPS coordinates!
 */
export function buildSafeRiderAssignmentPushPayload(params: {
  order: Pick<
    OrderRecord,
    | 'id'
    | 'orderNumber'
    | 'totalPkr'
    | 'orderType'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'paymentVerificationStatus'
    | 'paymentState'
  > & {
    paidPkr?: number | null;
    remainingBalancePkr?: number | null;
    customerName?: string | null;
    deliveryAddress?: string | null;
    items?: Array<{name?: string; quantity?: number}>;
  };
  assignmentId: string;
  riderId: string;
  eventId: string;
}): {
  eventId: string;
  riderId: string;
  orderId: string;
  assignmentId: string;
  orderNumber: string;
  title: string;
  body: string;
} {
  const rawNum = String(params.order.orderNumber || params.order.id).trim();
  const orderNum = rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const title = `New delivery ${orderNum}`;

  const customerName = stripPhoneAndGps(params.order.customerName || '').slice(0, 40) || 'Customer';
  const shortAddress = stripPhoneAndGps(params.order.deliveryAddress || '').slice(0, 60) || 'See address in app';
  const parcelSummary = Array.isArray(params.order.items) && params.order.items.length > 0
    ? params.order.items
        .slice(0, 4)
        .map((it) => `${Math.max(1, Number(it.quantity) || 1)}x ${stripPhoneAndGps(it.name || 'Item').slice(0, 24)}`)
        .join(', ') + (params.order.items.length > 4 ? ` +${params.order.items.length - 4} more` : '')
    : 'Parcel details in app';

  const payStatus = String(params.order.paymentStatus || '').toLowerCase();
  const payState = String(params.order.paymentState || '').toUpperCase();
  const isPaid = payStatus === 'paid' || payState === 'PAID' || payState === 'ONLINE_PAID';
  // K3/J3: rider ko sirf baqi paisa, total nahi. Partial paid par remaining,
  // warna total minus paid.
  const totalAmount = Math.max(0, Math.round(Number(params.order.totalPkr) || 0));
  const codDueAmount = isPaid
    ? 0
    : Math.max(
        0,
        Math.round(
          Number(
            params.order.remainingBalancePkr ??
              totalAmount - (Number(params.order.paidPkr) || 0),
          ) || 0,
        ),
      );
  const paymentLine =
    isPaid || codDueAmount <= 0
      ? 'ONLINE PAID — do not collect cash'
      : `COD Rs ${codDueAmount.toLocaleString('en-PK')}`;

  const body = `${customerName} · ${shortAddress} · ${parcelSummary} · ${paymentLine}`.slice(0, 260);
  return {
    eventId: params.eventId,
    riderId: params.riderId,
    orderId: params.order.id,
    assignmentId: params.assignmentId,
    orderNumber: orderNum.replace(/^#/, ''),
    title,
    body,
  };
}

export const CUSTOMER_CANCEL_WINDOW_MS = 5 * 60 * 1000;

export function canCustomerCancelOrder(
  status: OrderStatus | string | undefined,
  createdAtIso: string | undefined,
  nowMs = Date.now(),
): {allowed: boolean; remainingSeconds: number; reason?: string} {
  const normalized = String(status || 'pending').toLowerCase();
  if (normalized !== 'pending' && normalized !== 'accepted') {
    return {
      allowed: false,
      remainingSeconds: 0,
      reason: 'Kitchen preparation has already started.',
    };
  }
  if (!createdAtIso) {
    return {allowed: false, remainingSeconds: 0, reason: 'Order timestamp unavailable.'};
  }
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) {
    return {allowed: false, remainingSeconds: 0, reason: 'Order timestamp invalid.'};
  }
  const elapsed = Math.max(0, nowMs - createdMs);
  if (elapsed > CUSTOMER_CANCEL_WINDOW_MS) {
    return {
      allowed: false,
      remainingSeconds: 0,
      reason: '5-minute cancellation window expired.',
    };
  }
  return {
    allowed: true,
    remainingSeconds: Math.max(1, Math.ceil((CUSTOMER_CANCEL_WINDOW_MS - elapsed) / 1000)),
  };
}

