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
  getOperationalStateRank,
  isValidCounterTransition,
  isVerifiedOnlinePaid,
  resolveOperationalState,
} from './orderStateMachine';

export type CounterTargetStage =
  | 'CONFIRMED'
  | 'SENT_TO_KITCHEN'
  | 'PREPARING'
  | 'READY'
  | 'DISPATCHED'
  | 'COMPLETED';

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

  if (targetStage === 'CONFIRMED' || targetStage === 'SENT_TO_KITCHEN') {
    if (getOperationalStateRank(currentState) >= getOperationalStateRank('CONFIRMED')) {
      if (targetStage === 'SENT_TO_KITCHEN' && currentState === 'CONFIRMED' && !liveOrder.kitchenSentAt) {
        return {allowed: true, currentState};
      }
      return {
        allowed: false,
        alreadyAtOrBeyondTarget: true,
        currentState,
        reason: `Order #${liveOrder.orderNumber} is already at ${currentState.replace(/_/g, ' ')}.`,
      };
    }
    return {allowed: true, currentState};
  }

  if (targetStage === 'PREPARING') {
    if (getOperationalStateRank(currentState) >= getOperationalStateRank('PREPARING')) {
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
    if (getOperationalStateRank(currentState) >= getOperationalStateRank('READY')) {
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

  if (targetStage === 'DISPATCHED') {
    if (getOperationalStateRank(currentState) >= getOperationalStateRank('OUT_FOR_DELIVERY')) {
      return {
        allowed: false,
        alreadyAtOrBeyondTarget: true,
        currentState,
        reason: `Order #${liveOrder.orderNumber} is already ${currentState.replace(/_/g, ' ')}.`,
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
 * Strips any stale status/operationalState/orderRevision fields from an offline queue payload
 * if the authoritative Firestore order document has already reached an equal or higher lifecycle rank
 * or higher revision, preventing offline sync races from ever reversing Counter status.
 */
export function guardAgainstStaleOrderSyncPatch(
  liveOrder: OrderRecord,
  queuedPayload: Record<string, unknown>,
): Record<string, unknown> | null {
  const liveState = resolveOperationalState(liveOrder);
  const liveRank = getOperationalStateRank(liveState);
  const liveRevision = Number(liveOrder.orderRevision) || 1;

  const queuedOpState =
    typeof queuedPayload.operationalState === 'string'
      ? (queuedPayload.operationalState as OperationalOrderState)
      : undefined;
  const queuedLegacyStatus =
    typeof queuedPayload.status === 'string' ? (queuedPayload.status as OrderStatus) : undefined;
  const queuedState =
    queuedOpState || queuedLegacyStatus
      ? resolveOperationalState({
          ...liveOrder,
          operationalState: queuedOpState,
          status: queuedLegacyStatus || liveOrder.status,
        })
      : liveState;
  const queuedRank = getOperationalStateRank(queuedState);
  const queuedRevision =
    typeof queuedPayload.orderRevision === 'number' ? queuedPayload.orderRevision : undefined;

  const isStaleRevision = queuedRevision !== undefined && queuedRevision < liveRevision;
  const isRegressingRank =
    (queuedOpState !== undefined || queuedLegacyStatus !== undefined) && queuedRank <= liveRank && queuedState !== liveState;

  if (!isStaleRevision && !isRegressingRank) {
    return queuedPayload;
  }

  // Strip status-regressing keys while retaining safe non-status updates if any remain
  const safeClone: Record<string, unknown> = {...queuedPayload};
  delete safeClone.status;
  delete safeClone.operationalState;
  delete safeClone.orderRevision;
  delete safeClone.readyAt;
  delete safeClone.readyBy;
  delete safeClone.completedAt;
  delete safeClone.completedBy;
  delete safeClone.dispatchedAt;
  delete safeClone.acceptedAt;
  delete safeClone.acceptedBy;

  if (isStaleRevision) {
    // Purani offline copy naye order ko nahi harayegi: stale revision ke
    // items, paisa aur asal createdAt live record par nahi lagenge.
    // Admin ke paas date/time aur item record naya wala hi rahega.
    delete safeClone.items;
    delete safeClone.subtotalPkr;
    delete safeClone.totalPkr;
    delete safeClone.discountPkr;
    delete safeClone.taxPkr;
    delete safeClone.deliveryFeePkr;
    delete safeClone.extraChargesPkr;
    delete safeClone.paidPkr;
    delete safeClone.remainingBalancePkr;
    delete safeClone.paymentLedger;
    delete safeClone.paymentStatus;
    delete safeClone.paymentState;
    delete safeClone.paymentStateNormalized;
    delete safeClone.paymentMethod;
    delete safeClone.createdAt;
    delete safeClone.orderNumber;
  }

  const remainingMeaningfulKeys = Object.keys(safeClone ?? {}).filter(
    (k) =>
      k !== 'updatedAt' &&
      k !== 'updatedBy' &&
      k !== 'pendingSync' &&
      k !== 'id' &&
      k !== 'firestoreDocId',
  );
  if (remainingMeaningfulKeys.length === 0) {
    return null;
  }
  return safeClone;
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

  if (targetStage === 'CONFIRMED' || targetStage === 'SENT_TO_KITCHEN') {
    const patch: Record<string, unknown> = {
      status: 'accepted',
      operationalState: 'CONFIRMED',
      acceptedAt: liveOrder.acceptedAt || nowIso,
      acceptedBy: liveOrder.acceptedBy || actor,
      orderRevision: nextRevision,
      updatedBy: actor,
      updatedAt: nowIso,
    };
    if (targetStage === 'SENT_TO_KITCHEN') {
      patch.kitchenSentAt = liveOrder.kitchenSentAt || nowIso;
    }
    return {
      nextLegacyStatus: 'accepted',
      nextOperationalState: 'CONFIRMED',
      nextRevision,
      deterministicEventId: `evt_${targetStage.toLowerCase()}_${docId}_r${nextRevision}`,
      deterministicNotificationId: `notif_${targetStage.toLowerCase()}_${docId}_r${nextRevision}`,
      orderPatch: patch,
    };
  }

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

  if (targetStage === 'DISPATCHED') {
    return {
      nextLegacyStatus: 'dispatched',
      nextOperationalState: 'OUT_FOR_DELIVERY',
      nextRevision,
      deterministicEventId: `evt_dispatched_${docId}_r${nextRevision}`,
      deterministicNotificationId: `notif_dispatched_${docId}_r${nextRevision}`,
      orderPatch: {
        status: 'dispatched',
        operationalState: 'OUT_FOR_DELIVERY',
        acceptedAt: liveOrder.acceptedAt || nowIso,
        acceptedBy: liveOrder.acceptedBy || actor,
        preparationStartedAt: liveOrder.preparationStartedAt || nowIso,
        readyAt: liveOrder.readyAt || nowIso,
        dispatchedAt: liveOrder.dispatchedAt || nowIso,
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
