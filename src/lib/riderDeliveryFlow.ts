import type {CashHandoverStatus, OrderRecord, RiderAssignment} from '../types';
import {riderCodDuePkr} from './riderNextStep';

export type RiderActionStatus =
  | 'arrived_restaurant'
  | 'picked_up'
  | 'arrived_customer'
  | 'delivered'
  | 'failed';

/**
 * Determines whether a rider delivery assignment is already paid online
 * (e.g. EasyPaisa / JazzCash verified or paymentStatus === 'paid' or total <= 0).
 * Online-paid orders require ZERO cash collection from the customer and must skip
 * Counter's COD Cash Pending queue upon delivery, completing directly for Admin records.
 */
export function isRiderAssignmentOnlinePaid(
  assignment: Pick<RiderAssignment, 'paymentStatus' | 'paymentMethod' | 'totalPkr'>,
): boolean {
  const payStatus = String(assignment.paymentStatus || '').trim().toLowerCase();
  const total = Math.max(0, Math.round(Number(assignment.totalPkr || 0)));
  if (payStatus === 'paid') return true;
  if (total <= 0) return true;
  return false;
}

export function getRiderPaymentDisplay(
  assignment: Pick<
    RiderAssignment,
    'paymentStatus' | 'paymentMethod' | 'totalPkr' | 'codDuePkr' | 'remainingBalancePkr' | 'paidPkr'
  >,
): {
  isOnlinePaid: boolean;
  isCod: boolean;
  codAmountPkr: number;
  methodLabel: string;
  riderInstruction: string;
} {
  const isOnlinePaid = isRiderAssignmentOnlinePaid(assignment);
  const rawMethod = String(assignment.paymentMethod || '').trim();
  const methodLabel =
    rawMethod || (isOnlinePaid ? 'Online Paid' : 'Cash on Delivery');

  if (isOnlinePaid) {
    return {
      isOnlinePaid: true,
      isCod: false,
      codAmountPkr: 0,
      methodLabel,
      riderInstruction: `ONLINE PAID (${methodLabel}) — DO NOT COLLECT CASH. Deliver order only.`,
    };
  }

  // Baqi COD sirf baqi paisa hai, total sale rider se nahi mangni.
  const codDue = riderCodDuePkr(assignment);
  return {
    isOnlinePaid: false,
    isCod: codDue > 0,
    codAmountPkr: codDue,
    methodLabel,
    riderInstruction:
      codDue > 0
        ? `Collect Rs ${codDue.toLocaleString('en-PK')} cash (COD) from customer and submit at Counter.`
        : 'No cash to collect. Deliver order only.',
  };
}

/**
 * Builds consistent Firestore patches for `riderAssignments/{id}`, `orders/{orderId}`,
 * and `publicOrderTracking/{orderId}` for every rider delivery transition.
 *
 * Key business rules:
 * - `picked_up` / `arrived_customer`: moves order to `dispatched` (`OUT_FOR_DELIVERY`) so Counter,
 *   Admin, and Customer live tracking automatically show "On Way".
 * - `delivered` + COD: sets order to `delivered` (`DELIVERED_PENDING_HANDOVER`,
 *   `codCollectionStatus: 'collected_by_rider'`, `codCollectedByRiderPkr`, `codCollectedPkr`)
 *   and assignment `cashHandoverStatus: 'with_rider'`, `collectedCashPkr` so Counter's
 *   "COD Cash Pending" pane shows the order with exact cash to receive.
 * - `delivered` + Online Paid (EasyPaisa/JazzCash): completes the order immediately
 *   (`status: 'completed'`, `operationalState: 'COMPLETED'`, `completedAt`, `completedBy`)
 *   and sets assignment `cashHandoverStatus: 'not_required'`, skipping COD Pending and
 *   recording straight into Admin's completed orders & daily revenue.
 */
export function buildRiderTransitionPatches(params: {
  assignment: Pick<
    RiderAssignment,
    | 'id'
    | 'orderId'
    | 'orderNumber'
    | 'paymentStatus'
    | 'paymentMethod'
    | 'totalPkr'
    | 'codDuePkr'
    | 'remainingBalancePkr'
    | 'paidPkr'
  >;
  nextStatus: RiderActionStatus;
  nowIso: string;
  riderActor: string;
  eventId: string;
  failureReason?: string;
  liveCoords?: {lat: number; lng: number} | null;
}): {
  isOnlinePaid: boolean;
  isCod: boolean;
  codAmountPkr: number;
  clearActiveOrderOnRider: boolean;
  assignmentPatch: Record<string, unknown>;
  orderPatch: Record<string, unknown> | null;
  trackingPatch: Record<string, unknown> | null;
} {
  const {assignment, nextStatus, nowIso, riderActor, eventId, failureReason, liveCoords} = params;
  const payment = getRiderPaymentDisplay(assignment);

  const assignmentPatch: Record<string, unknown> = {
    status: nextStatus,
    lastEventId: eventId,
    updatedAt: nowIso,
  };
  if (liveCoords) {
    assignmentPatch.riderLat = liveCoords.lat;
    assignmentPatch.riderLng = liveCoords.lng;
    assignmentPatch.riderLocationUpdatedAt = nowIso;
  }
  if (nextStatus === 'arrived_restaurant') assignmentPatch.arrivedRestaurantAt = nowIso;
  if (nextStatus === 'picked_up') assignmentPatch.pickedUpAt = nowIso;
  if (nextStatus === 'arrived_customer') assignmentPatch.arrivedCustomerAt = nowIso;

  let orderPatch: Record<string, unknown> | null = null;
  let trackingPatch: Record<string, unknown> | null = null;
  let clearActiveOrderOnRider = false;

  if (nextStatus === 'picked_up' || nextStatus === 'arrived_customer') {
    orderPatch = {
      status: 'dispatched' as OrderRecord['status'],
      operationalState: 'OUT_FOR_DELIVERY',
      dispatchedAt: nowIso,
      updatedAt: nowIso,
    };
    trackingPatch = {
      status: 'dispatched',
      updatedAt: nowIso,
    };
  } else if (nextStatus === 'delivered') {
    assignmentPatch.deliveredAt = nowIso;
    clearActiveOrderOnRider = true;

    if (payment.isCod) {
      assignmentPatch.collectedCashPkr = payment.codAmountPkr;
      assignmentPatch.cashHandoverStatus = 'with_rider' as CashHandoverStatus;
      assignmentPatch.cashCollectedAt = nowIso;

      orderPatch = {
        status: 'delivered' as OrderRecord['status'],
        operationalState: 'DELIVERED_PENDING_HANDOVER',
        deliveredAt: nowIso,
        codCollectedPkr: payment.codAmountPkr,
        codCollectedByRiderPkr: payment.codAmountPkr,
        codCollectionStatus: 'collected_by_rider',
        updatedAt: nowIso,
      };
      trackingPatch = {
        status: 'delivered',
        updatedAt: nowIso,
      };
    } else {
      // Online Paid (EasyPaisa / JazzCash / prepaid): complete directly and skip COD Cash Pending
      assignmentPatch.collectedCashPkr = 0;
      assignmentPatch.cashHandoverStatus = 'not_required' as CashHandoverStatus;

      orderPatch = {
        status: 'completed' as OrderRecord['status'],
        operationalState: 'COMPLETED',
        deliveredAt: nowIso,
        completedAt: nowIso,
        completedBy: riderActor,
        updatedAt: nowIso,
      };
      trackingPatch = {
        status: 'completed',
        completedAt: nowIso,
        updatedAt: nowIso,
      };
    }
  } else if (nextStatus === 'failed') {
    const cleanFailure = (failureReason || 'Customer unreachable').trim().slice(0, 300);
    assignmentPatch.failedAt = nowIso;
    assignmentPatch.failureReason = cleanFailure;
    assignmentPatch.incompleteReason = 'delivery_failed';
    clearActiveOrderOnRider = true;

    orderPatch = {
      status: 'ready' as OrderRecord['status'],
      operationalState: 'READY',
      riderFailureReason: cleanFailure,
      updatedAt: nowIso,
    };
    trackingPatch = {
      status: 'ready',
      updatedAt: nowIso,
    };
  }

  return {
    isOnlinePaid: payment.isOnlinePaid,
    isCod: payment.isCod,
    codAmountPkr: payment.codAmountPkr,
    clearActiveOrderOnRider,
    assignmentPatch,
    orderPatch,
    trackingPatch,
  };
}
