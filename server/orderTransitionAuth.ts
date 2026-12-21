/**
 * Server-side Order Stage Transition Authorization & Workflow Engine.
 *
 * Pure, decoupled decision logic used by POST /api/ops/orders/transition-stage.
 * NEVER trusts any frontend role or localStorage claim — only consumes the
 * server-verified staff identity resolved from the Firebase ID token + DB.
 */

export type ServerStaffRole =
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'counter'
  | 'waiter'
  | 'kitchen'
  | 'accountant'
  | 'rider';

export type CanonicalOrderStatus =
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'dispatched'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export interface ServerTransitionActor {
  localId: string;
  email: string;
  isOwner: boolean;
  role: ServerStaffRole;
  roles?: string[];
  permissions?: Record<string, boolean>;
}

export interface ServerTransitionOrderSnapshot {
  id: string;
  orderNumber: string;
  status: string;
  orderType: string;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  codCollectionStatus?: string | null;
  paidPkr?: number | null;
  totalPkr?: number | null;
  operationalState?: string | null;
  deletedAt?: string | null;
  bumpedIncomplete?: boolean | null;
  orderRevision?: number | null;
  riderId?: string | null;
  riderEmail?: string | null;
}

export interface OrderStageTransitionDecision {
  allowed: boolean;
  httpStatus: 200 | 400 | 403 | 409;
  reason?: string;
  alreadyHandled?: boolean;
  conflict?: boolean;
  fromStatus: CanonicalOrderStatus;
  toStatus?: CanonicalOrderStatus;
  operationalState?: string;
}

const STATUS_ALIASES: Record<string, CanonicalOrderStatus> = {
  new: 'pending',
  pending: 'pending',
  accepted: 'accepted',
  confirmed: 'accepted',
  sent_to_kitchen: 'preparing',
  preparing: 'preparing',
  ready: 'ready',
  dispatched: 'dispatched',
  out_for_delivery: 'dispatched',
  on_way: 'dispatched',
  delivered: 'delivered',
  delivered_pending_handover: 'delivered',
  completed: 'completed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  rejected: 'cancelled',
};

const OPERATIONAL_STATE_FOR_STATUS: Record<CanonicalOrderStatus, string> = {
  pending: 'NEW',
  accepted: 'CONFIRMED',
  preparing: 'PREPARING',
  ready: 'READY',
  dispatched: 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED_PENDING_HANDOVER',
  completed: 'COMPLETED',
  cancelled: 'CANCELLED',
};

const STAGE_RANK: Record<CanonicalOrderStatus, number> = {
  pending: 0,
  accepted: 1,
  preparing: 2,
  ready: 3,
  dispatched: 4,
  delivered: 5,
  completed: 6,
  cancelled: 99,
};

export function normalizeOrderStatus(raw?: string | null): CanonicalOrderStatus | null {
  const key = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return STATUS_ALIASES[key] ?? null;
}

export function operationalStateForOrderStatus(status: CanonicalOrderStatus): string {
  return OPERATIONAL_STATE_FOR_STATUS[status];
}

function collectActorRoles(actor: ServerTransitionActor): Set<ServerStaffRole> {
  const set = new Set<ServerStaffRole>();
  if (actor.isOwner || actor.role === 'owner') {
    set.add('owner');
  }
  if (actor.role) {
    set.add(actor.role);
  }
  if (Array.isArray(actor.roles)) {
    for (const r of actor.roles) {
      const clean = String(r || '').trim().toLowerCase() as ServerStaffRole;
      if (
        clean === 'owner' ||
        clean === 'manager' ||
        clean === 'cashier' ||
        clean === 'counter' ||
        clean === 'waiter' ||
        clean === 'kitchen' ||
        clean === 'accountant' ||
        clean === 'rider'
      ) {
        set.add(clean);
      }
    }
  }
  return set;
}

function hasEffectivePermission(
  actor: ServerTransitionActor,
  roles: Set<ServerStaffRole>,
  perm: 'acceptOrders' | 'updateOrderStatus' | 'kitchenAccess',
): boolean {
  if (actor.isOwner || roles.has('owner') || roles.has('manager')) {
    return true;
  }
  const overrides = actor.permissions || {};
  if (typeof overrides[perm] === 'boolean') {
    return overrides[perm];
  }
  const isCounterLike = roles.has('counter') || roles.has('cashier');
  const isKitchen = roles.has('kitchen');
  if (perm === 'acceptOrders') {
    return isCounterLike || isKitchen;
  }
  if (perm === 'kitchenAccess') {
    return isCounterLike || isKitchen;
  }
  if (perm === 'updateOrderStatus') {
    return isCounterLike || isKitchen;
  }
  return false;
}

function isUnpaidCodDelivery(order: ServerTransitionOrderSnapshot): boolean {
  const type = String(order.orderType || '').trim().toLowerCase();
  if (type !== 'delivery') return false;
  const method = String(order.paymentMethod || '').trim().toLowerCase();
  const payStatus = String(order.paymentStatus || '').trim().toLowerCase();
  const codStatus = String(order.codCollectionStatus || '').trim().toLowerCase();
  const isCash = method.includes('cash') || method === 'cod' || method === '';
  return isCash && payStatus !== 'paid' && codStatus !== 'received_at_counter';
}

export function authorizeOrderStageTransition(params: {
  actor: ServerTransitionActor;
  order: ServerTransitionOrderSnapshot;
  nextStatusRaw: string;
  expectedRevision?: number | null;
  isAssignedRider?: boolean;
}): OrderStageTransitionDecision {
  const {actor, order, nextStatusRaw, expectedRevision, isAssignedRider = false} = params;
  const fromStatus = normalizeOrderStatus(order.status) ?? 'pending';
  const toStatus = normalizeOrderStatus(nextStatusRaw);

  if (!toStatus || toStatus === 'pending') {
    return {
      allowed: false,
      httpStatus: 400,
      fromStatus,
      reason: `Unsupported target order status "${nextStatusRaw}".`,
    };
  }

  const roles = collectActorRoles(actor);
  const isOwner = actor.isOwner || roles.has('owner');
  const isCounterOrManager = isOwner || roles.has('manager') || roles.has('counter') || roles.has('cashier');
  const isKitchen = roles.has('kitchen');
  const isRiderOnly = roles.has('rider') && !isCounterOrManager && !isKitchen;
  const isWaiterOnly = roles.has('waiter') && !isCounterOrManager && !isKitchen;
  const isAccountantOnly = roles.has('accountant') && !isCounterOrManager && !isKitchen;

  // 1. Role & Permission Checks (Server-Authoritative RBAC)
  if (isAccountantOnly) {
    return {
      allowed: false,
      httpStatus: 403,
      fromStatus,
      toStatus,
      reason: 'Forbidden: Accountant role is read-only and cannot transition order stages.',
    };
  }

  if (isWaiterOnly) {
    // Waiter has separate dine-in / bump permissions and CANNOT perform Counter pipeline transitions
    return {
      allowed: false,
      httpStatus: 403,
      fromStatus,
      toStatus,
      reason: 'Forbidden: Waiter role is not authorized for Counter order pipeline transitions.',
    };
  }

  if (isRiderOnly) {
    // Rider may ONLY mark their OWN assigned delivery order as dispatched (picked up) or delivered
    if (toStatus !== 'dispatched' && toStatus !== 'delivered') {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: `Forbidden: Rider role cannot transition orders to "${toStatus}".`,
      };
    }
    if (!isAssignedRider) {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: 'Forbidden: Riders can only update delivery status for orders assigned to them.',
      };
    }
  } else if (isKitchen && !isCounterOrManager) {
    // Kitchen may move New/Accepted -> Preparing and Preparing -> Ready only
    if (toStatus !== 'accepted' && toStatus !== 'preparing' && toStatus !== 'ready') {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: `Forbidden: Kitchen role cannot transition orders to "${toStatus}".`,
      };
    }
    if (
      (toStatus === 'accepted' || toStatus === 'preparing') &&
      !hasEffectivePermission(actor, roles, 'acceptOrders') &&
      !hasEffectivePermission(actor, roles, 'kitchenAccess')
    ) {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: `Forbidden: "${actor.email}" does not have Accept Orders / Kitchen permission enabled.`,
      };
    }
    if (
      toStatus === 'ready' &&
      !hasEffectivePermission(actor, roles, 'updateOrderStatus') &&
      !hasEffectivePermission(actor, roles, 'kitchenAccess')
    ) {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: `Forbidden: "${actor.email}" does not have Kitchen / Update Order Status permission enabled.`,
      };
    }
  } else if (isCounterOrManager) {
    const isAcceptingNew = fromStatus === 'pending' && (toStatus === 'accepted' || toStatus === 'preparing');
    if (isAcceptingNew) {
      if (!hasEffectivePermission(actor, roles, 'acceptOrders')) {
        return {
          allowed: false,
          httpStatus: 403,
          fromStatus,
          toStatus,
          reason: `Forbidden: "${actor.email}" does not have Accept Orders permission enabled.`,
        };
      }
    } else if (
      !hasEffectivePermission(actor, roles, 'updateOrderStatus') &&
      !((toStatus === 'preparing' || toStatus === 'ready') && hasEffectivePermission(actor, roles, 'kitchenAccess'))
    ) {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: `Forbidden: "${actor.email}" does not have Update Order Status permission enabled.`,
      };
    }
  } else {
    return {
      allowed: false,
      httpStatus: 403,
      fromStatus,
      toStatus,
      reason: 'Forbidden: authorized Counter, Kitchen, Manager, or Owner role required.',
    };
  }

  // 2. Archived / Terminal / Bumped Guards
  if (order.deletedAt && toStatus !== 'cancelled') {
    return {
      allowed: false,
      httpStatus: 409,
      fromStatus,
      toStatus,
      reason: `Order #${order.orderNumber} is archived and cannot be updated.`,
    };
  }

  if (fromStatus === 'completed' || fromStatus === 'cancelled') {
    return {
      allowed: false,
      httpStatus: 409,
      alreadyHandled: true,
      fromStatus,
      toStatus,
      reason: `Order #${order.orderNumber} is already ${fromStatus} and cannot be updated.`,
    };
  }

  const opStateUpper = String(order.operationalState || '').trim().toUpperCase();
  if ((order.bumpedIncomplete || opStateUpper === 'BUMPED_INCOMPLETE') && !isOwner && toStatus !== 'cancelled') {
    return {
      allowed: false,
      httpStatus: 409,
      fromStatus,
      toStatus,
      reason: `Order #${order.orderNumber} is flagged as Incomplete (BUMP). Resolve it from Admin Oversight first.`,
    };
  }

  // 3. Optimistic Revision Conflict Check
  const serverRevision = Math.max(1, Number(order.orderRevision || 1));
  if (
    typeof expectedRevision === 'number' &&
    Number.isFinite(expectedRevision) &&
    expectedRevision > 0 &&
    serverRevision > expectedRevision
  ) {
    return {
      allowed: false,
      httpStatus: 409,
      conflict: true,
      fromStatus,
      toStatus,
      reason: `Conflict: Order #${order.orderNumber} was already updated on another device (server rev ${serverRevision} vs ${expectedRevision}). Refreshing latest status.`,
    };
  }

  // 4. Workflow State Machine & Duplicate Acceptance Protection
  const orderType = String(order.orderType || 'takeaway').trim().toLowerCase();

  if (toStatus === 'accepted') {
    if (STAGE_RANK[fromStatus] >= STAGE_RANK.accepted) {
      return {
        allowed: false,
        httpStatus: 409,
        alreadyHandled: true,
        fromStatus,
        toStatus,
        reason: `Order #${order.orderNumber} has already been accepted (current status: ${fromStatus}).`,
      };
    }
  } else if (toStatus === 'preparing') {
    if (STAGE_RANK[fromStatus] >= STAGE_RANK.preparing) {
      return {
        allowed: false,
        httpStatus: 409,
        alreadyHandled: true,
        fromStatus,
        toStatus,
        reason: `Order #${order.orderNumber} has already been accepted and is currently ${fromStatus}.`,
      };
    }
  } else if (toStatus === 'ready') {
    if (STAGE_RANK[fromStatus] >= STAGE_RANK.ready) {
      return {
        allowed: false,
        httpStatus: 409,
        alreadyHandled: true,
        fromStatus,
        toStatus,
        reason: `Order #${order.orderNumber} is already ${fromStatus}.`,
      };
    }
  } else if (toStatus === 'dispatched') {
    if (orderType !== 'delivery') {
      return {
        allowed: false,
        httpStatus: 400,
        fromStatus,
        toStatus,
        reason: `Only delivery orders can be marked On Way / Dispatched (order #${order.orderNumber} is ${orderType}).`,
      };
    }
    if (STAGE_RANK[fromStatus] >= STAGE_RANK.dispatched) {
      return {
        allowed: false,
        httpStatus: 409,
        alreadyHandled: true,
        fromStatus,
        toStatus,
        reason: `Order #${order.orderNumber} is already ${fromStatus}.`,
      };
    }
  } else if (toStatus === 'delivered') {
    if (orderType !== 'delivery') {
      return {
        allowed: false,
        httpStatus: 400,
        fromStatus,
        toStatus,
        reason: `Only delivery orders can be marked Delivered (order #${order.orderNumber} is ${orderType}).`,
      };
    }
    if (STAGE_RANK[fromStatus] >= STAGE_RANK.delivered) {
      return {
        allowed: false,
        httpStatus: 409,
        alreadyHandled: true,
        fromStatus,
        toStatus,
        reason: `Order #${order.orderNumber} is already ${fromStatus}.`,
      };
    }
  } else if (toStatus === 'completed') {
    if (orderType === 'delivery') {
      if (isUnpaidCodDelivery(order)) {
        return {
          allowed: false,
          httpStatus: 409,
          fromStatus,
          toStatus,
          reason: `COD delivery #${order.orderNumber} cannot be completed until rider delivers and Counter confirms COD cash handover.`,
        };
      }
      if (STAGE_RANK[fromStatus] < STAGE_RANK.dispatched && !isOwner) {
        return {
          allowed: false,
          httpStatus: 409,
          fromStatus,
          toStatus,
          reason: `Delivery order #${order.orderNumber} must be dispatched/delivered before marking Completed.`,
        };
      }
    }
  } else if (toStatus === 'cancelled') {
    const payLower = String(order.paymentStatus || '').trim().toLowerCase();
    const paidPkr = Number(order.paidPkr || 0);
    if ((payLower === 'paid' || paidPkr > 0) && !isOwner) {
      return {
        allowed: false,
        httpStatus: 403,
        fromStatus,
        toStatus,
        reason: 'Financial record protection: only Owner Admin can cancel an order with recorded payment.',
      };
    }
  }

  return {
    allowed: true,
    httpStatus: 200,
    fromStatus,
    toStatus,
    operationalState: operationalStateForOrderStatus(toStatus),
  };
}
