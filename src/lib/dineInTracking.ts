import type {OrderRecord, PublicOrderTracking} from '../types';

export interface DineInTrackingStep {
  key: 'pending' | 'preparing' | 'served';
  label: 'NEW' | 'PREPARING' | 'SERVED';
}

export const DINE_IN_STATUS_STEPS: readonly DineInTrackingStep[] = [
  {key: 'pending', label: 'NEW'},
  {key: 'preparing', label: 'PREPARING'},
  {key: 'served', label: 'SERVED'},
] as const;

export function shouldPromoteOrderToPreparingOnKitchenPrint(
  order: Pick<OrderRecord, 'status' | 'operationalState' | 'readyAt' | 'dispatchedAt' | 'completedAt'>,
): boolean {
  const status = String(order.status || '').toLowerCase();
  if (
    status === 'preparing' ||
    status === 'ready' ||
    status === 'dispatched' ||
    status === 'out_for_delivery' ||
    status === 'delivered' ||
    status === 'completed' ||
    status === 'cancelled'
  ) {
    return false;
  }
  const op = String(order.operationalState || '').toUpperCase();
  if (
    op === 'PREPARING' ||
    op === 'READY' ||
    op === 'DISPATCHED' ||
    op === 'OUT_FOR_DELIVERY' ||
    op === 'DELIVERED' ||
    op === 'COMPLETED' ||
    op === 'CANCELLED'
  ) {
    return false;
  }
  if (order.readyAt || order.dispatchedAt || order.completedAt) {
    return false;
  }
  return status === 'new' || status === 'pending' || status === 'accepted' || op === 'NEW' || op === 'CONFIRMED';
}

export function buildKitchenPrintTrackingPatch(
  order: Pick<
    OrderRecord,
    | 'id'
    | 'orderNumber'
    | 'orderType'
    | 'status'
    | 'operationalState'
    | 'totalPkr'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'tableId'
    | 'tableLabel'
    | 'guestCount'
    | 'preparationStartedAt'
    | 'acceptedAt'
    | 'readyAt'
    | 'dispatchedAt'
    | 'completedAt'
  >,
  orderDocId: string,
  nowIso: string,
): {
  shouldPromote: boolean;
  orderPatch: Record<string, unknown>;
  trackingPatch: Record<string, unknown> | null;
} {
  const shouldPromote = shouldPromoteOrderToPreparingOnKitchenPrint(order);
  if (!shouldPromote) {
    return {shouldPromote: false, orderPatch: {}, trackingPatch: null};
  }

  const preparationStartedAt = order.preparationStartedAt || nowIso;
  const acceptedAt = order.acceptedAt || nowIso;

  const orderPatch: Record<string, unknown> = {
    status: 'preparing',
    operationalState: 'PREPARING',
    preparationStartedAt,
    acceptedAt,
    updatedAt: nowIso,
  };

  const trackingPatch: Record<string, unknown> = {
    id: orderDocId,
    orderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    status: 'preparing',
    paymentMethod: order.paymentMethod || 'Cash',
    paymentStatus: order.paymentStatus || 'unpaid',
    totalPkr: Number(order.totalPkr ?? 0) || 0,
    preparationStartedAt,
    ...(order.tableId ? {tableId: order.tableId} : {}),
    ...(order.tableLabel ? {tableLabel: order.tableLabel} : {}),
    ...(typeof order.guestCount === 'number' ? {guestCount: order.guestCount} : {}),
    updatedAt: nowIso,
  };

  return {shouldPromote: true, orderPatch, trackingPatch};
}

export function buildMarkServedPatches(
  order: Pick<
    OrderRecord,
    | 'id'
    | 'orderNumber'
    | 'orderType'
    | 'status'
    | 'operationalState'
    | 'totalPkr'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'tableId'
    | 'tableLabel'
    | 'guestCount'
    | 'preparationStartedAt'
  >,
  orderDocId: string,
  servedBy: string,
  nowIso: string,
): {
  orderPatch: Record<string, unknown>;
  trackingPatch: Record<string, unknown>;
} {
  const needsPreparingPromotion = shouldPromoteOrderToPreparingOnKitchenPrint(order);

  const orderPatch: Record<string, unknown> = {
    isServed: true,
    servedAt: nowIso,
    servedBy,
    ...(needsPreparingPromotion
      ? {
          status: 'preparing',
          operationalState: 'PREPARING',
          preparationStartedAt: order.preparationStartedAt || nowIso,
        }
      : {}),
    updatedAt: nowIso,
  };

  const trackingPatch: Record<string, unknown> = {
    id: orderDocId,
    orderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    status: 'served',
    isServed: true,
    servedAt: nowIso,
    paymentMethod: order.paymentMethod || 'Cash',
    paymentStatus: order.paymentStatus || 'unpaid',
    totalPkr: Number(order.totalPkr ?? 0) || 0,
    ...(order.tableId ? {tableId: order.tableId} : {}),
    ...(order.tableLabel ? {tableLabel: order.tableLabel} : {}),
    ...(typeof order.guestCount === 'number' ? {guestCount: order.guestCount} : {}),
    updatedAt: nowIso,
  };

  return {orderPatch, trackingPatch};
}

export function resolveDineInTrackingStepIndex(
  tracking: Pick<PublicOrderTracking, 'status' | 'isServed'> | {status?: string; isServed?: boolean} | null | undefined,
): 0 | 1 | 2 {
  if (!tracking) return 0;
  const status = String(tracking.status || '').toLowerCase();
  if (
    tracking.isServed === true ||
    status === 'served' ||
    status === 'completed' ||
    status === 'delivered'
  ) {
    return 2;
  }
  if (status === 'preparing' || status === 'ready') {
    return 1;
  }
  return 0;
}

export function formatDineInTrackingStatusLabel(
  tracking: Pick<PublicOrderTracking, 'status' | 'isServed'> | {status?: string; isServed?: boolean} | null | undefined,
): string {
  const status = String(tracking?.status || '').toLowerCase();
  if (status === 'cancelled') return 'CANCELLED';
  const idx = resolveDineInTrackingStepIndex(tracking);
  return DINE_IN_STATUS_STEPS[idx].label;
}
