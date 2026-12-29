import type {DailyOffer, OrderRecord, PublicOrderTracking, RiderAssignment} from '../types';

export interface LifecycleNotificationDescriptor {
  eventId: string;
  title: string;
  body: string;
  url: string;
  tag: string;
  statusKey: string;
  riderName?: string;
  riderPhone?: string;
}

/**
 * Strips customer phone numbers and exact GPS coordinates / map URLs from Rider notifications.
 * Preserves order number, short area/address label, parcel summary, and payment line.
 */
export function sanitizeRiderAlertText(raw: string): string {
  return String(raw || '')
    .replace(/\+?\d[\d\s\-()]{8,16}\d/g, '')
    .replace(/https?:\/\/\S*(?:maps|goo\.gl|google\.com\/maps)\S*/gi, '')
    .replace(/-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

function normalizeOrderHash(orderNumber?: string | null, orderId?: string | null): string {
  const raw = String(orderNumber || orderId || '').trim();
  if (!raw) return '#ORDER';
  return raw.startsWith('#') ? raw : `#${raw}`;
}

export function normalizeLifecycleStatusKey(status?: string | null): string {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'new' || s === 'pending') return 'pending';
  if (s === 'accepted' || s === 'confirmed') return 'accepted';
  if (s === 'sent_to_kitchen' || s === 'kitchen' || s === 'kot') return 'kitchen';
  if (s === 'preparing' || s === 'in_kitchen' || s === 'cooking') return 'preparing';
  if (s === 'ready' || s === 'ready_for_pickup' || s === 'ready_for_dispatch') return 'ready';
  if (s === 'assigned' || s === 'assigned_to_rider' || s === 'rider_assigned') return 'rider_assigned';
  if (s === 'dispatched' || s === 'picked_up' || s === 'out_for_delivery' || s === 'on_the_way') {
    return 'dispatched';
  }
  if (s === 'delivered') return 'delivered';
  if (s === 'completed' || s === 'served') return 'completed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  return s || 'pending';
}

export function buildCounterNewOrderNotification(
  order: Pick<
    OrderRecord,
    'id' | 'orderNumber' | 'channel' | 'orderType' | 'customerName' | 'customerPhone' | 'tableLabel' | 'guestCount' | 'deliveryAddress' | 'totalPkr' | 'items'
  >,
  portalMode: 'counter' | 'admin' = 'counter',
): LifecycleNotificationDescriptor {
  const orderNum = normalizeOrderHash(order.orderNumber, order.id);
  const channelLabel =
    order.channel === 'customer_web'
      ? 'Online Customer'
      : order.channel === 'whatsapp'
        ? 'WhatsApp'
        : order.channel === 'waiter_app'
          ? 'Waiter'
          : 'POS';
  const itemCount = Array.isArray(order.items)
    ? order.items.reduce((sum, it) => sum + Math.max(1, Number(it?.quantity) || 1), 0)
    : 0;
  const totalRounded = Math.max(0, Math.round(Number(order.totalPkr) || 0));
  const guestBadge =
    order.orderType === 'dine_in' && order.guestCount ? ` · ${order.guestCount} Guests` : '';
  const locLine = order.deliveryAddress
    ? `Location: ${order.deliveryAddress}`
    : order.tableLabel
      ? `Table: ${order.tableLabel}${guestBadge}`
      : `Type: ${String(order.orderType || 'order').replace(/_/g, ' ')}`;

  const whoBits: string[] = [];
  if (order.customerName) whoBits.push(order.customerName.trim());
  if (order.customerPhone) whoBits.push(order.customerPhone.trim());
  if (itemCount > 0) whoBits.push(`${itemCount} item${itemCount === 1 ? '' : 's'}`);

  return {
    eventId: `new_order_${order.id}`,
    title: `New ${channelLabel} Order ${orderNum} (Rs ${totalRounded.toLocaleString('en-PK')})`,
    body: `${whoBits.length > 0 ? `${whoBits.join(' · ')}\n` : ''}${locLine}`,
    url: `./?mode=${portalMode}&orderId=${encodeURIComponent(order.id)}`,
    tag: `order-${order.id}`,
    statusKey: 'new',
  };
}

export function buildCustomerOrderUpdateNotification(
  prev: Partial<PublicOrderTracking> | null,
  next: Partial<PublicOrderTracking> & {id: string},
): LifecycleNotificationDescriptor | null {
  const orderId = String(next.id || '').trim();
  if (!orderId) return null;
  const orderNum = normalizeOrderHash(next.orderNumber, orderId);
  const url = `./?mode=customer&orderId=${encodeURIComponent(orderId)}`;

  const prevRiderId = String(prev?.riderId || '').trim();
  const nextRiderId = String(next.riderId || '').trim();
  const prevRiderName = String(prev?.riderName || '').trim();
  const nextRiderName = String(next.riderName || '').trim();
  const prevRiderPhone = String(prev?.riderPhone || '').trim();
  const nextRiderPhone = String(next.riderPhone || '').trim();

  const riderChanged = Boolean(
    nextRiderName &&
      (nextRiderId !== prevRiderId ||
        nextRiderName !== prevRiderName ||
        (nextRiderPhone && nextRiderPhone !== prevRiderPhone)),
  );

  if (riderChanged && prev !== null) {
    const phonePart = nextRiderPhone ? ` (${nextRiderPhone})` : '';
    return {
      eventId: `cust_rider_${orderId}_${nextRiderId || nextRiderName}_${nextRiderPhone || 'nophone'}`,
      title: `Rider Assigned — Order ${orderNum}`,
      body: `${nextRiderName}${phonePart} has your parcel. Tap to contact rider & view live location.`,
      url,
      tag: `customer-rider-${orderId}`,
      statusKey: 'rider_assigned',
      riderName: nextRiderName,
      riderPhone: nextRiderPhone || undefined,
    };
  }

  const prevKey = prev ? normalizeLifecycleStatusKey(prev.status) : '';
  const nextKey = normalizeLifecycleStatusKey(next.status);
  if (!prev || prevKey === nextKey || nextKey === 'pending') {
    return null;
  }

  const riderSuffix = nextRiderName
    ? ` Rider: ${nextRiderName}${nextRiderPhone ? ` (${nextRiderPhone})` : ''}.`
    : '';

  if (nextKey === 'accepted') {
    return {
      eventId: `cust_status_${orderId}_accepted`,
      title: `Order ${orderNum} Accepted!`,
      body: `Your order has been accepted by the counter and sent to our kitchen.`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'accepted',
    };
  }

  if (nextKey === 'kitchen' || nextKey === 'preparing') {
    return {
      eventId: `cust_status_${orderId}_preparing`,
      title: `Order ${orderNum} is in the Kitchen!`,
      body: `Our chefs are freshly preparing your order. Tap to track live progress.`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'preparing',
    };
  }

  if (nextKey === 'ready') {
    return {
      eventId: `cust_status_${orderId}_ready`,
      title: `Order ${orderNum} is Ready!`,
      body:
        next.orderType === 'delivery'
          ? `Your food is packed and ready for rider dispatch.${riderSuffix}`
          : `Your order is ready for pickup / serving. Enjoy!`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'ready',
      riderName: nextRiderName || undefined,
      riderPhone: nextRiderPhone || undefined,
    };
  }

  if (nextKey === 'dispatched') {
    return {
      eventId: `cust_status_${orderId}_dispatched`,
      title: `Order ${orderNum} is On the Way!`,
      body: nextRiderName
        ? `${nextRiderName}${nextRiderPhone ? ` (${nextRiderPhone})` : ''} is bringing your order. Tap for live location & contact.`
        : `Your delivery rider is on the way. Tap to track live.`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'dispatched',
      riderName: nextRiderName || undefined,
      riderPhone: nextRiderPhone || undefined,
    };
  }

  if (nextKey === 'delivered') {
    return {
      eventId: `cust_status_${orderId}_delivered`,
      title: `Order ${orderNum} Delivered!`,
      body: `Your Dera Shanwari order has arrived. Enjoy your meal!`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'delivered',
    };
  }

  if (nextKey === 'completed') {
    return {
      eventId: `cust_status_${orderId}_completed`,
      title: `Order ${orderNum} Completed!`,
      body: `Thank you for ordering from Dera Shanwari.`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'completed',
    };
  }

  if (nextKey === 'cancelled') {
    return {
      eventId: `cust_status_${orderId}_cancelled`,
      title: `Order ${orderNum} Cancelled`,
      body: `Your order has been cancelled. Tap to view details or contact the restaurant.`,
      url,
      tag: `customer-order-${orderId}`,
      statusKey: 'cancelled',
    };
  }

  return null;
}

export function buildCustomerKitchenSentNotification(
  order: Pick<OrderRecord, 'id' | 'orderNumber' | 'orderType'>,
): LifecycleNotificationDescriptor {
  const orderNum = normalizeOrderHash(order.orderNumber, order.id);
  return {
    eventId: `cust_kitchen_${order.id}`,
    title: `Order ${orderNum} Sent to Kitchen!`,
    body: `Kitchen parchi printed — our chefs are preparing your order now. Tap to track live.`,
    url: `./?mode=customer&orderId=${encodeURIComponent(order.id)}`,
    tag: `customer-order-${order.id}`,
    statusKey: 'kitchen',
  };
}

export function buildCustomerRiderAssignedNotification(params: {
  orderId: string;
  orderNumber: string;
  riderId: string;
  riderName: string;
  riderPhone?: string;
}): LifecycleNotificationDescriptor {
  const orderNum = normalizeOrderHash(params.orderNumber, params.orderId);
  const phone = String(params.riderPhone || '').trim();
  const name = String(params.riderName || 'Delivery Rider').trim();
  return {
    eventId: `cust_rider_${params.orderId}_${params.riderId}`,
    title: `Rider Assigned — Order ${orderNum}`,
    body: `${name}${phone ? ` (${phone})` : ''} has your parcel. Tap to call, WhatsApp, or track live location.`,
    url: `./?mode=customer&orderId=${encodeURIComponent(params.orderId)}`,
    tag: `customer-rider-${params.orderId}`,
    statusKey: 'rider_assigned',
    riderName: name,
    riderPhone: phone || undefined,
  };
}

export function buildCustomerOfferNotification(
  offer: Partial<DailyOffer> & {id: string; title?: string},
  nowMs: number = Date.now(),
): LifecycleNotificationDescriptor | null {
  if (!offer.id || !offer.published) return null;
  if (offer.expiresAt) {
    const expMs = Date.parse(offer.expiresAt);
    if (Number.isFinite(expMs) && expMs > 0 && expMs <= nowMs) return null;
  }
  const titleText = String(offer.title || 'Special Deal').trim();
  const disc = Math.max(0, Math.round(Number(offer.discountedPricePkr) || 0));
  const reg = Math.max(0, Math.round(Number(offer.regularPricePkr) || 0));
  const pct = reg > disc && disc > 0 ? Math.round(((reg - disc) / reg) * 100) : 0;

  const pricePart =
    disc > 0
      ? `Rs ${disc.toLocaleString('en-PK')}${pct > 0 ? ` (${pct}% OFF)` : ''}`
      : 'Limited-time offer';

  return {
    eventId: `offer_${offer.id}`,
    title: `New Offer: ${titleText}`,
    body: `${pricePart} — Tap to view and order now!`,
    url: `./?mode=customer&view=offers`,
    tag: `customer-offer-${offer.id}`,
    statusKey: 'new_offer',
  };
}

export function buildRiderAssignmentNotification(
  assignment: Pick<
    RiderAssignment,
    | 'id'
    | 'orderId'
    | 'orderNumber'
    | 'customerName'
    | 'deliveryAddress'
    | 'itemsSummary'
    | 'paymentStatus'
    | 'totalPkr'
    | 'codDuePkr'
    | 'remainingBalancePkr'
    | 'paidPkr'
  >,
): LifecycleNotificationDescriptor {
  const orderNum = normalizeOrderHash(assignment.orderNumber, assignment.orderId);
  const parts: string[] = [];
  if (assignment.customerName) parts.push(sanitizeRiderAlertText(assignment.customerName).slice(0, 40));
  if (assignment.deliveryAddress) parts.push(sanitizeRiderAlertText(assignment.deliveryAddress).slice(0, 60));
  if (assignment.itemsSummary) parts.push(sanitizeRiderAlertText(assignment.itemsSummary).slice(0, 80));
  // K3/J3: sirf baqi paisa (codDue, warna remaining, warna total minus paid).
  const total = Math.max(0, Math.round(Number(assignment.totalPkr) || 0));
  const isPaid = String(assignment.paymentStatus || '').toLowerCase() === 'paid';
  const codDue = isPaid
    ? 0
    : Math.max(
        0,
        Math.round(
          Number(
            assignment.codDuePkr ??
              assignment.remainingBalancePkr ??
              total - (Number(assignment.paidPkr) || 0),
          ) || 0,
        ),
      );
  const payLine =
    isPaid || codDue <= 0
      ? 'ONLINE PAID — do not collect cash'
      : `COD Rs ${codDue.toLocaleString('en-PK')}`;
  parts.push(payLine);

  const safeBody = sanitizeRiderAlertText(parts.filter(Boolean).join(' · '));
  return {
    eventId: `rider_assign_${assignment.id}`,
    title: `New Delivery ${orderNum}`,
    body: safeBody || `Delivery ${orderNum} assigned to you. Tap to open job details.`,
    url: `./?mode=rider&orderId=${encodeURIComponent(assignment.orderId || assignment.id)}`,
    tag: `rider-assignment-${assignment.id}`,
    statusKey: 'assigned',
  };
}
