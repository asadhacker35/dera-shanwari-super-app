import type {OrderRecord, RiderAssignment} from '../types';
import {computeOrderPaymentSummary} from './paymentLedger';
import {
  isCodOrder,
  resolveOperationalState,
  resolvePaymentLifecycleState,
} from './orderStateMachine';

export interface LegacyOrderMigrationPatch {
  orderId: string;
  orderNumber: string;
  patch: Partial<OrderRecord>;
  flaggedForAdminReview: boolean;
  reason?: string;
}

/**
 * Pure, idempotent legacy order migration planner.
 *
 * Rules:
 * - Never auto-marks unconfirmed historical COD orders as cash-received!
 * - Flags ambiguous/unreconciled legacy delivered COD orders with `needsAdminReview: true`.
 * - Safely backfills `operationalState`, `paymentState`, `paymentStateNormalized`,
 *   `remainingBalancePkr`, and `orderRevision` so legacy records integrate seamlessly
 *   into the unified Counter / Waiter / Rider / Admin operational board.
 */
export function buildLegacyOrderMigrationPlan(
  orders: OrderRecord[],
  assignments: RiderAssignment[],
  nowIso: string = new Date().toISOString(),
): LegacyOrderMigrationPatch[] {
  const assignByOrder = new Map<string, RiderAssignment>();
  for (const a of assignments) {
    if (a.orderId) assignByOrder.set(a.orderId, a);
  }

  const patches: LegacyOrderMigrationPatch[] = [];

  for (const order of orders) {
    if (order.legacyMigratedAt) continue;

    const assign = assignByOrder.get(order.id);
    const summary = computeOrderPaymentSummary(order);
    const isCod = isCodOrder(order);
    const patch: Partial<OrderRecord> = {};
    let flaggedForAdminReview = false;
    let reason: string | undefined;

    // Uncertain historical COD state: delivered or completed without counter cash confirmation
    if (
      isCod &&
      (order.status === 'delivered' || order.status === 'completed') &&
      order.codCollectionStatus !== 'received_at_counter' &&
      assign?.cashHandoverStatus !== 'received_at_counter'
    ) {
      flaggedForAdminReview = true;
      reason = 'Historical COD order missing verified Counter cash handover record';
      patch.needsAdminReview = true;
      if (!order.codCollectionStatus) {
        patch.codCollectionStatus =
          assign?.cashHandoverStatus === 'submitted_by_rider'
            ? 'submitted_to_counter'
            : assign?.cashHandoverStatus === 'with_rider'
              ? 'collected_by_rider'
              : 'pending';
      }
      if (!order.operationalState) {
        patch.operationalState = 'DELIVERED_PENDING_HANDOVER';
      }
      if (!order.paymentState) {
        patch.paymentState = 'COD_PENDING_COLLECTION';
      }
    } else {
      if (!order.operationalState) {
        patch.operationalState = resolveOperationalState(order);
      }
      if (!order.paymentState) {
        patch.paymentState = resolvePaymentLifecycleState(order);
      }
    }

    if (!order.paymentStateNormalized) {
      patch.paymentStateNormalized = summary.paymentStatusNormalized;
    }
    if (typeof order.remainingBalancePkr !== 'number') {
      patch.remainingBalancePkr = summary.remainingBalancePkr;
    }
    if (!order.orderRevision || order.orderRevision < 1) {
      patch.orderRevision = 1;
    }
    patch.legacyMigratedAt = nowIso;

    // Only include if something meaningful changed besides timestamp or if flagged
    if (
      flaggedForAdminReview ||
      !order.operationalState ||
      !order.paymentState ||
      !order.paymentStateNormalized ||
      typeof order.remainingBalancePkr !== 'number' ||
      !order.orderRevision
    ) {
      patches.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        patch,
        flaggedForAdminReview,
        reason,
      });
    }
  }

  return patches;
}
