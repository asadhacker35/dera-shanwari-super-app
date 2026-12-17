import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  type DocumentReference,
  type Firestore,
} from 'firebase/firestore';
import type {OperationalOrderState, OrderRecord, OrderStatus} from '../types';
import {computeOrderPaymentSummary} from './paymentLedger';
import {
  canCounterCompleteOrderDirectly,
  isValidCounterTransition,
  isVerifiedOnlinePaid,
  resolveOperationalState,
} from './orderStateMachine';

export type CounterTargetStage = 'PREPARING' | 'READY' | 'COMPLETED';

/**
 * Returns the authoritative Firestore document ID for an order.
 * Always prefers the actual Firestore `doc.id` (`firestoreDocId`) captured from snapshot,
 * falling back to `order.id`. Never substitutes the display `orderNumber`.
 */
export function resolveOrderDocId(
  order: Pick<OrderRecord, 'id' | 'firestoreDocId'>,
): string {
  const docId = (order.firestoreDocId || order.id || '').trim();
  return docId;
}

/**
 * Normalizes a Firestore document snapshot into an OrderRecord while keeping
 * the actual Firestore document ID (`doc.id`) and display `orderNumber` strictly separate.
 */
export function attachFirestoreDocIdentity<T extends {id: string; firestoreDocId?: string; orderNumber?: string}>(
  docId: string,
  record: T,
): T & {id: string; firestoreDocId: string; orderNumber: string} {
  const displayNumber = String(record.orderNumber || docId).trim() || docId;
  return {
    ...record,
    id: docId,
    firestoreDocId: docId,
    orderNumber: displayNumber,
  };
}

export interface AuthoritativeOrderRefResult {
  found: boolean;
  docId: string;
  ref: DocumentReference;
  liveData?: OrderRecord;
  resolvedByOrderNumberFallback?: boolean;
}

/**
 * Verifies the exact Firestore document reference for an order before updating.
 *
 * 1. First checks `orders/{firestoreDocId || id}` directly.
 * 2. Only if that exact document does not exist AND the order has a distinct `orderNumber`,
 *    performs a read-only lookup by `where('orderNumber', '==', order.orderNumber)` to recover
 *    legacy or mismatched client IDs without ever duplicating or recreating documents.
 * 3. If still not found, returns `{found: false}` so the caller can show a clear error and
 *    refresh the live order list.
 */
export async function resolveAuthoritativeOrderRef(
  db: Firestore,
  order: Pick<OrderRecord, 'id' | 'firestoreDocId' | 'orderNumber' | 'tableId' | 'totalPkr' | 'createdAt'>,
): Promise<AuthoritativeOrderRefResult> {
  const primaryDocId = resolveOrderDocId(order);
  if (!primaryDocId) {
    throw new Error('Cannot update order: missing Firestore document ID.');
  }

  const primaryRef = doc(db, 'orders', primaryDocId);
  const primarySnap = await getDoc(primaryRef);
  if (primarySnap.exists()) {
    const raw = primarySnap.data() as OrderRecord;
    return {
      found: true,
      docId: primarySnap.id,
      ref: primarySnap.ref,
      liveData: attachFirestoreDocIdentity(primarySnap.id, raw),
    };
  }

  // Fallback read-only lookup by display orderNumber in case a legacy doc used a different doc.id
  const displayNumber = (order.orderNumber || '').trim();
  if (displayNumber) {
    const fallbackQuery = query(
      collection(db, 'orders'),
      where('orderNumber', '==', displayNumber),
      limit(5),
    );
    const fallbackSnap = await getDocs(fallbackQuery);
    if (!fallbackSnap.empty) {
      const candidates = fallbackSnap.docs.map((d) => ({
        docId: d.id,
        ref: d.ref,
        data: attachFirestoreDocIdentity(d.id, d.data() as OrderRecord),
      }));
      // Pick the most exact match when multiple records share a display number
      const exact =
        candidates.find(
          (c) =>
            (order.tableId && c.data.tableId === order.tableId && c.data.totalPkr === order.totalPkr) ||
            (order.createdAt && c.data.createdAt === order.createdAt),
        ) ||
        candidates.find((c) => c.data.totalPkr === order.totalPkr) ||
        candidates[0];

      if (exact) {
        return {
          found: true,
          docId: exact.docId,
          ref: exact.ref,
          liveData: exact.data,
          resolvedByOrderNumberFallback: true,
        };
      }
    }
  }

  return {
    found: false,
    docId: primaryDocId,
    ref: primaryRef,
  };
}

export interface TransitionValidationResult {
  allowed: boolean;
  alreadyAtOrBeyondTarget?: boolean;
  currentState: OperationalOrderState;
  reason?: string;
}

/**
 * Validates whether a live order can transition to `targetStage` without allowing
 * accidental duplicate transitions or delivery-only status violations on dine-in/takeaway orders.
 */
export function validateOrderStatusTransition(
  liveOrder: OrderRecord,
  targetStage: CounterTargetStage,
): TransitionValidationResult {
  const currentState = resolveOperationalState(liveOrder);

  if (currentState === 'CANCELLED' || currentState === 'ABANDONED') {
    return {
      allowed: false,
      currentState,
      reason: `Order #${liveOrder.orderNumber} is already ${currentState.toLowerCase()} and cannot be updated.`,
    };
  }

  if (currentState === 'BUMPED_INCOMPLETE') {
    return {
      allowed: false,
      currentState,
      reason: `Order #${liveOrder.orderNumber} is flagged as Incomplete (BUMP). Resolve it from Admin Oversight first.`,
    };
  }

  if (targetStage === 'PREPARING') {
    if (
      currentState === 'PREPARING' ||
      currentState === 'READY' ||
      currentState === 'ASSIGNED_TO_RIDER' ||
      currentState === 'PICKED_UP' ||
      currentState === 'OUT_FOR_DELIVERY' ||
      currentState === 'DELIVERED_PENDING_HANDOVER' ||
      currentState === 'COMPLETED'
    ) {
      return {
        allowed: false,
        alreadyAtOrBeyondTarget: true,
        currentState,
        reason: `Order #${liveOrder.orderNumber} is already in ${currentState.replace(/_/g, ' ')}.`,
      };
    }
    return {allowed: true, currentState};
  }

  if (targetStage === 'READY') {
    if (
      currentState === 'READY' ||
      currentState === 'ASSIGNED_TO_RIDER' ||
      currentState === 'PICKED_UP' ||
      currentState === 'OUT_FOR_DELIVERY' ||
      currentState === 'DELIVERED_PENDING_HANDOVER' ||
      currentState === 'COMPLETED'
    ) {
      return {
        allowed: false,
        alreadyAtOrBeyondTarget: true,
        currentState,
        reason: `Order #${liveOrder.orderNumber} is already ${currentState.replace(/_/g, ' ')}.`,
      };
    }
    if (!isValidCounterTransition(currentState, 'READY') && currentState !== 'NEW') {
      return {
        allowed: false,
        currentState,
        reason: `Order #${liveOrder.orderNumber} cannot transition from ${currentState} to READY.`,
      };
    }
    return {allowed: true, currentState};
  }

  // targetStage === 'COMPLETED'
  if (currentState === 'COMPLETED') {
    return {
      allowed: false,
      alreadyAtOrBeyondTarget: true,
      currentState,
      reason: `Order #${liveOrder.orderNumber} is already COMPLETED.`,
    };
  }
  const directCheck = canCounterCompleteOrderDirectly(liveOrder);
  if (!directCheck.allowed) {
    return {
      allowed: false,
      currentState,
      reason: directCheck.reason || `Order #${liveOrder.orderNumber} cannot be completed from ${currentState}.`,
    };
  }
  return {allowed: true, currentState};
}

/**
 * Builds the targeted Firestore update payload for a verified stage transition.
 * Preserves all existing customer, payment, receipt, KOT, and rider fields.
 */
export function buildOrderStageTransitionPatch(params: {
  liveOrder: OrderRecord;
  targetStage: CounterTargetStage;
  actor: string;
  nowIso: string;
  prepTargetMinutes?: number;
  collectFullCashOnComplete?: boolean;
}): {
  orderPatch: Record<string, unknown>;
  nextLegacyStatus: OrderStatus;
  nextOperationalState: OperationalOrderState;
  nextRevision: number;
  deterministicEventId: string;
  deterministicNotificationId: string;
} {
  const {liveOrder, targetStage, actor, nowIso, prepTargetMinutes, collectFullCashOnComplete} = params;
  const nextRevision = (Number(liveOrder.orderRevision) || 1) + 1;
  const docId = resolveOrderDocId(liveOrder);

  if (targetStage === 'PREPARING') {
    return {
      nextLegacyStatus: 'preparing',
      nextOperationalState: 'PREPARING',
      nextRevision,
      deterministicEventId: `evt_preparing_${docId}_r${nextRevision}`,
      deterministicNotificationId: `notif_preparing_${docId}_r${nextRevision}`,
      orderPatch: {
        status: 'preparing',
        operationalState: 'PREPARING',
        acceptedAt: liveOrder.acceptedAt || nowIso,
        acceptedBy: liveOrder.acceptedBy || actor,
        preparationStartedAt: liveOrder.preparationStartedAt || nowIso,
        preparationTargetMinutes: liveOrder.preparationTargetMinutes || prepTargetMinutes || 20,
        orderRevision: nextRevision,
        updatedBy: actor,
        updatedAt: nowIso,
      },
    };
  }

  if (targetStage === 'READY') {
    return {
      nextLegacyStatus: 'ready',
      nextOperationalState: 'READY',
      nextRevision,
      deterministicEventId: `evt_ready_${docId}_r${nextRevision}`,
      deterministicNotificationId: `notif_ready_${docId}_r${nextRevision}`,
      orderPatch: {
        status: 'ready',
        operationalState: 'READY',
        acceptedAt: liveOrder.acceptedAt || nowIso,
        acceptedBy: liveOrder.acceptedBy || actor,
        preparationStartedAt: liveOrder.preparationStartedAt || nowIso,
        readyAt: liveOrder.readyAt || nowIso,
        readyBy: actor,
        orderRevision: nextRevision,
        updatedBy: actor,
        updatedAt: nowIso,
      },
    };
  }

  // COMPLETED (dine_in / takeaway): preserve real payment state unless full cash collection is explicitly confirmed
  const summary = computeOrderPaymentSummary(liveOrder);
  const shouldMarkFullPaid =
    Boolean(collectFullCashOnComplete) || summary.paymentStatusNormalized === 'PAID';
  const nextPaidPkr = shouldMarkFullPaid ? liveOrder.totalPkr : summary.totalValidPaidPkr;
  const nextRemainingBalancePkr = shouldMarkFullPaid
    ? 0
    : summary.remainingBalancePkr;
  const nextLegacyPaymentStatus: OrderRecord['paymentStatus'] = shouldMarkFullPaid
    ? 'paid'
    : summary.legacyPaymentStatus;
  const nextNormalized = shouldMarkFullPaid
    ? 'PAID'
    : summary.paymentStatusNormalized;

  return {
    nextLegacyStatus: 'completed',
    nextOperationalState: 'COMPLETED',
    nextRevision,
    deterministicEventId: `evt_completed_${docId}_r${nextRevision}`,
    deterministicNotificationId: `notif_completed_${docId}_r${nextRevision}`,
    orderPatch: {
      status: 'completed',
      operationalState: 'COMPLETED',
      paymentStatus: nextLegacyPaymentStatus,
      paymentStateNormalized: nextNormalized,
      paymentState: shouldMarkFullPaid
        ? isVerifiedOnlinePaid(liveOrder)
          ? 'ONLINE_PAID_VERIFIED'
          : 'PAID_COMPLETE'
        : liveOrder.paymentState || 'UNPAID',
      paidPkr: nextPaidPkr,
      remainingBalancePkr: nextRemainingBalancePkr,
      completedAt: nowIso,
      completedBy: actor,
      orderRevision: nextRevision,
      updatedBy: actor,
      updatedAt: nowIso,
    },
  };
}
