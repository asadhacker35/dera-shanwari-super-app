import {
  deriveAutomationPipelineState,
  normalizeCanonicalOrderSource,
  resolveOperationalMode,
} from './onlineAutomation.ts';
import type { OrderRecord } from '../types.ts';

export type CanonicalOrderStatus =
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'dispatched'
  | 'delivered'
  | 'completed'
  | 'cancelled';

const LEGACY_TO_CANONICAL_STATUS: Record<string, CanonicalOrderStatus> = {
  new: 'pending',
  pending: 'pending',
  accepted: 'accepted',
  confirmed: 'accepted',
  preparing: 'preparing',
  in_kitchen: 'preparing',
  ready: 'ready',
  served: 'ready',
  dispatched: 'dispatched',
  on_the_way: 'dispatched',
  out_for_delivery: 'dispatched',
  delivered: 'delivered',
  completed: 'completed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  rejected: 'cancelled',
};

const CANONICAL_TO_UI_STATUS: Record<CanonicalOrderStatus, OrderRecord['status']> = {
  pending: 'new',
  accepted: 'accepted',
  preparing: 'preparing',
  ready: 'ready',
  dispatched: 'dispatched',
  delivered: 'delivered',
  completed: 'completed',
  cancelled: 'cancelled',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuidString(value?: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function isHtmlOrProxyInterstitialResponse(
  contentType: string,
  responseUrl?: string,
): boolean {
  const ct = String(contentType || '').toLowerCase();
  const url = String(responseUrl || '').toLowerCase();
  if (url.includes('__cookie_check')) return true;
  if (!ct) return true;
  return !ct.includes('application/json');
}

export function toCanonicalOrderStatus(raw?: unknown): CanonicalOrderStatus {
  const key = String(raw || 'pending').trim().toLowerCase();
  return LEGACY_TO_CANONICAL_STATUS[key] || 'pending';
}

function normalizeOrderTypeForDb(raw?: unknown): 'dine_in' | 'takeaway' | 'delivery' {
  const s = String(raw || 'delivery').trim().toLowerCase();
  if (s === 'dine_in' || s === 'dine-in' || s === 'dinein') return 'dine_in';
  if (s === 'takeaway' || s === 'take_away' || s === 'pickup') return 'takeaway';
  return 'delivery';
}

function normalizePaymentStatusForDb(raw?: unknown): string {
  const s = String(raw || 'unpaid').trim().toLowerCase();
  if (['unpaid', 'partial', 'paid', 'refunded', 'verification_pending'].includes(s)) return s;
  if (s.includes('verif') || s.includes('pending')) return 'verification_pending';
  if (s.includes('paid')) return 'paid';
  if (s.includes('part')) return 'partial';
  return 'unpaid';
}

const VALID_CANONICAL_ORDER_SOURCES = new Set([
  'CUSTOMER_WEBSITE',
  'CUSTOMER_AI_CHATBOT',
  'ONLINE_TAKEAWAY',
  'WALK_IN',
  'DINE_IN',
  'WAITER_ORDER',
  'WHATSAPP_ORDER',
]);

const VALID_LEGACY_ORDER_SOURCES = new Set([
  'customer_web',
  'counter_pos',
  'waiter_app',
  'whatsapp',
  'admin',
  'qr_dine_in',
]);

function normalizeOrderSourceForDb(raw?: unknown, orderType?: unknown, tableId?: unknown): string {
  const trimmed = String(raw || '').trim();
  if (VALID_CANONICAL_ORDER_SOURCES.has(trimmed)) return trimmed;
  if (VALID_LEGACY_ORDER_SOURCES.has(trimmed.toLowerCase())) return trimmed.toLowerCase();
  return normalizeCanonicalOrderSource(raw, orderType, tableId);
}

export function normalizeOrderSourceForLegacySchema(raw?: unknown): string {
  const s = String(raw || 'customer_web').trim();
  const low = s.toLowerCase();
  if (VALID_LEGACY_ORDER_SOURCES.has(low)) return low;
  if (low.includes('pos') || low.includes('counter') || low.includes('walk')) return 'counter_pos';
  if (low.includes('waiter')) return 'waiter_app';
  if (low.includes('whatsapp')) return 'whatsapp';
  if (low.includes('admin')) return 'admin';
  if (low.includes('qr') || low === 'dine_in') return 'qr_dine_in';
  return 'customer_web';
}

export function mapSupabaseRowToUiOrder(row: Record<string, unknown>): Record<string, unknown> {
  const metadata =
    row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {};
  const canonical = toCanonicalOrderStatus(row.status);
  const rawOrderItems = Array.isArray(row.order_items)
    ? (row.order_items as Array<Record<string, unknown>>)
    : [];
  const mappedItems =
    Array.isArray(metadata.items) && metadata.items.length > 0
      ? metadata.items
      : rawOrderItems.map((it) => ({
          itemId: String(it.menu_item_id || it.id || ''),
          name: String(it.name || 'Item'),
          variantLabel: it.variant_label ? String(it.variant_label) : undefined,
          modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
          unitPricePkr: Number(it.unit_price_pkr || 0),
          quantity: Number(it.quantity || 1),
          lineTotalPkr: Number(it.line_total_pkr || 0),
        }));

  const rawUiStatus =
    typeof metadata.status === 'string' && metadata.status.trim()
      ? metadata.status.trim().toLowerCase()
      : CANONICAL_TO_UI_STATUS[canonical] || 'new';

  const resolvedOrderSource = String(
    metadata.orderSource ??
      metadata.canonicalOrderSource ??
      row.order_source ??
      metadata.channel ??
      'CUSTOMER_WEBSITE',
  );
  const operationalMode = resolveOperationalMode({
    operationalMode: row.operational_mode ?? metadata.operationalMode,
    orderSource: resolvedOrderSource,
    channel: row.order_source ?? metadata.channel,
    orderType: row.order_type ?? metadata.orderType,
    tableId: row.table_code ?? metadata.tableId,
  });

  const normalizedChannelFromSource = (src: string): string => {
    const upper = src.trim().toUpperCase();
    const low = src.trim().toLowerCase();
    if (
      [
        'customer_web',
        'counter_app',
        'pos_walkin',
        'waiter_app',
        'whatsapp',
        'phone_call',
        'qr_dine_in',
        'counter_pos',
      ].includes(low)
    ) {
      return low === 'counter_pos' ? 'counter_app' : low;
    }
    if (upper === 'WAITER_ORDER') return 'waiter_app';
    if (upper === 'WHATSAPP_ORDER') return 'whatsapp';
    if (upper === 'WALK_IN') return 'counter_app';
    if (upper === 'DINE_IN') return 'qr_dine_in';
    return 'customer_web';
  };
  const resolvedUiChannel =
    typeof metadata.channel === 'string' && metadata.channel.trim()
      ? normalizedChannelFromSource(metadata.channel)
      : normalizedChannelFromSource(resolvedOrderSource);

  return {
    ...metadata,
    id: String(row.external_id || row.id || ''),
    supabaseId: String(row.id || ''),
    firestoreDocId: String(row.external_id || row.id || ''),
    orderNumber: String(row.order_number || metadata.orderNumber || ''),
    idempotencyKey: row.idempotency_key,
    channel: resolvedUiChannel,
    orderSource: normalizeCanonicalOrderSource(
      resolvedOrderSource,
      row.order_type ?? metadata.orderType,
      row.table_code ?? metadata.tableId,
    ),
    operationalMode,
    automationState: String(
      row.automation_state ??
        metadata.automationState ??
        deriveAutomationPipelineState({
          operationalMode,
          status: (CANONICAL_TO_UI_STATUS[canonical] || rawUiStatus || 'new') as OrderRecord['status'],
          paymentMethod: String(row.payment_method || metadata.paymentMethod || 'Cash'),
          paymentStatus: normalizePaymentStatusForDb(
            row.payment_status ?? metadata.paymentStatus,
          ) as OrderRecord['paymentStatus'],
          paymentVerificationStatus:
            (metadata.paymentVerificationStatus as OrderRecord['paymentVerificationStatus']) ?? undefined,
          riderId: (row.assigned_rider_uid ?? metadata.riderId) as string | undefined,
          automationException: (row.automation_exception ?? metadata.automationException) as
            | string
            | undefined,
        }),
    ),
    autoAcceptedAt: row.auto_accepted_at ?? metadata.autoAcceptedAt ?? row.accepted_at ?? undefined,
    acceptanceMode: row.acceptance_mode ?? metadata.acceptanceMode ?? undefined,
    acceptanceDueAt: row.acceptance_due_at ?? metadata.acceptanceDueAt ?? undefined,
    kitchenPrintedAt: row.kitchen_printed_at ?? metadata.kitchenPrintedAt ?? undefined,
    printStatus: row.print_status ?? metadata.lastPrintStatus ?? metadata.printStatus ?? undefined,
    kitchenHold: Boolean(row.kitchen_hold ?? metadata.kitchenHold ?? false),
    kitchenHoldReason: row.kitchen_hold_reason ?? metadata.kitchenHoldReason ?? undefined,
    prepTargetMinutes: row.prep_target_minutes ?? metadata.prepTargetMinutes ?? undefined,
    prepStartedAt: row.prep_started_at ?? metadata.prepStartedAt ?? row.preparing_at ?? undefined,
    prepDueAt: row.prep_due_at ?? metadata.prepDueAt ?? undefined,
    prepReadyAt: row.prep_ready_at ?? metadata.prepReadyAt ?? row.ready_at ?? undefined,
    prepExtendedMinutes: Number(row.prep_extended_minutes ?? metadata.prepExtendedMinutes ?? 0),
    automationException: row.automation_exception ?? metadata.automationException ?? undefined,
    riderDispatchAttempts: Number(
      row.rider_dispatch_attempts ?? metadata.riderDispatchAttempts ?? 0,
    ),
    lastRiderDispatchAt: row.last_rider_dispatch_at ?? metadata.lastRiderDispatchAt ?? undefined,
    orderType: String(row.order_type || metadata.orderType || 'delivery'),
    status: CANONICAL_TO_UI_STATUS[canonical] || rawUiStatus || 'new',
    canonicalStatus: canonical,
    operationalState: (() => {
      const uiSt = CANONICAL_TO_UI_STATUS[canonical] || rawUiStatus || 'new';
      const metaOp = typeof metadata.operationalState === 'string' ? metadata.operationalState : '';
      const hasRider = Boolean(row.assigned_rider_uid ?? metadata.riderId);
      const isPaidOrder =
        normalizePaymentStatusForDb(row.payment_status ?? metadata.paymentStatus) === 'paid';
      if (
        (metaOp === 'BUMPED_INCOMPLETE' || metaOp === 'ABANDONED') &&
        uiSt !== 'completed' &&
        uiSt !== 'cancelled'
      ) {
        return metaOp;
      }
      if (uiSt === 'cancelled') return 'CANCELLED';
      if (uiSt === 'completed') return 'COMPLETED';
      if (uiSt === 'delivered') return isPaidOrder ? 'COMPLETED' : 'DELIVERED_PENDING_HANDOVER';
      if (uiSt === 'dispatched') return 'OUT_FOR_DELIVERY';
      if (uiSt === 'ready') return hasRider ? 'ASSIGNED_TO_RIDER' : 'READY';
      if (uiSt === 'preparing') return 'PREPARING';
      if (uiSt === 'accepted') return 'CONFIRMED';
      return 'NEW';
    })(),
    items: mappedItems,
    tableId: row.table_code || metadata.tableId,
    tableLabel: row.table_label || metadata.tableLabel,
    guestCount: row.guest_count ?? metadata.guestCount,
    customerUid: row.customer_firebase_uid ?? metadata.customerUid,
    customerName: row.customer_name ?? metadata.customerName,
    customerPhone: row.customer_phone ?? metadata.customerPhone,
    deliveryAddress: row.delivery_address ?? metadata.deliveryAddress,
    riderId: row.assigned_rider_uid ?? metadata.riderId,
    riderName: row.assigned_rider_name ?? metadata.riderName,
    riderPhone: row.assigned_rider_phone ?? metadata.riderPhone,
    subtotalPkr: Number(row.subtotal_pkr ?? metadata.subtotalPkr ?? 0),
    discountPkr: Number(row.discount_pkr ?? metadata.discountPkr ?? 0),
    taxPkr: Number(row.tax_pkr ?? metadata.taxPkr ?? 0),
    deliveryFeePkr: Number(row.delivery_fee_pkr ?? metadata.deliveryFeePkr ?? 0),
    extraChargesPkr: Number(row.extra_charges_pkr ?? metadata.extraChargesPkr ?? 0),
    totalPkr: Number(row.total_pkr ?? metadata.totalPkr ?? 0),
    paidPkr: Number(row.paid_pkr ?? metadata.paidPkr ?? 0),
    paymentMethod: String(row.payment_method || metadata.paymentMethod || 'Cash'),
    paymentStatus: String(
      row.payment_status || metadata.payment_status || metadata.paymentStatus || 'unpaid',
    ),
    orderRevision: Number(row.order_revision ?? metadata.orderRevision ?? 1),
    notes: row.notes ?? metadata.notes,
    createdAt: row.created_at ?? metadata.createdAt,
    updatedAt: row.updated_at ?? metadata.updatedAt,
    pendingSync: false,
  };
}

export function buildSupabaseOrderUpsertPayload(
  orderId: string,
  orderDoc: Record<string, unknown>,
  existing?: Record<string, unknown> | null,
): { rowPayload: Record<string, unknown>; legacyPayload: Record<string, unknown> } {
  const cleanId = String(orderId || orderDoc.id || '').trim();
  const existingMeta =
    existing && existing.metadata && typeof existing.metadata === 'object'
      ? (existing.metadata as Record<string, unknown>)
      : {};
  const mergedMeta: Record<string, unknown> = {
    ...existingMeta,
    ...orderDoc,
    id: cleanId || String(existing?.external_id || existing?.id || ''),
  };

  const canonicalStatus = toCanonicalOrderStatus(
    orderDoc.status ?? existing?.status ?? existingMeta.status ?? 'new',
  );
  const orderType = normalizeOrderTypeForDb(
    orderDoc.orderType ?? existing?.order_type ?? existingMeta.orderType ?? 'delivery',
  );
  const canonicalOrderSource = normalizeCanonicalOrderSource(
    orderDoc.orderSource ??
      orderDoc.channel ??
      existing?.order_source ??
      existingMeta.orderSource ??
      existingMeta.channel,
    orderType,
    orderDoc.tableId ?? existing?.table_code,
  );
  const operationalMode = resolveOperationalMode({
    operationalMode:
      orderDoc.operationalMode ?? existing?.operational_mode ?? existingMeta.operationalMode,
    orderSource: canonicalOrderSource,
    channel: orderDoc.channel ?? existing?.order_source,
    orderType,
    tableId: orderDoc.tableId ?? existing?.table_code,
  });
  mergedMeta.orderSource = canonicalOrderSource;
  mergedMeta.canonicalOrderSource = canonicalOrderSource;
  mergedMeta.operationalMode = operationalMode;
  if (orderDoc.status !== undefined && orderDoc.operationalState === undefined) {
    const nextUi = CANONICAL_TO_UI_STATUS[canonicalStatus] || 'new';
    const hasRider = Boolean(
      orderDoc.riderId ?? orderDoc.assignedRiderUid ?? existing?.assigned_rider_uid ?? existingMeta.riderId,
    );
    const isPaid =
      normalizePaymentStatusForDb(orderDoc.paymentStatus ?? existing?.payment_status ?? existingMeta.paymentStatus) ===
      'paid';
    mergedMeta.operationalState =
      nextUi === 'cancelled'
        ? 'CANCELLED'
        : nextUi === 'completed'
          ? 'COMPLETED'
          : nextUi === 'delivered'
            ? isPaid
              ? 'COMPLETED'
              : 'DELIVERED_PENDING_HANDOVER'
            : nextUi === 'dispatched'
              ? 'OUT_FOR_DELIVERY'
              : nextUi === 'ready'
                ? hasRider
                  ? 'ASSIGNED_TO_RIDER'
                  : 'READY'
                : nextUi === 'preparing'
                  ? 'PREPARING'
                  : nextUi === 'accepted'
                    ? 'CONFIRMED'
                    : 'NEW';
  }

  const orderSource = normalizeOrderSourceForDb(
    orderDoc.orderSource ?? orderDoc.channel ?? existing?.order_source ?? existingMeta.channel,
    orderType,
    orderDoc.tableId ?? existing?.table_code,
  );
  const idempotencyKey = String(
    orderDoc.idempotencyKey ||
      orderDoc.clientOrderId ||
      existing?.idempotency_key ||
      cleanId ||
      `ord_${Date.now()}`,
  ).slice(0, 120);
  const orderNumber = String(
    orderDoc.orderNumber ||
      existing?.order_number ||
      existingMeta.orderNumber ||
      cleanId.slice(-6) ||
      'DS-001',
  ).slice(0, 60);

  const rowPayload: Record<string, unknown> = {
    external_id: String(existing?.external_id || cleanId || idempotencyKey).slice(0, 120),
    idempotency_key: idempotencyKey,
    order_number: orderNumber,
    daily_sequence:
      typeof orderDoc.dailySequence === 'number'
        ? orderDoc.dailySequence
        : (existing?.daily_sequence ?? null),
    daily_date_key:
      typeof orderDoc.dailyDateKey === 'string'
        ? orderDoc.dailyDateKey
        : (existing?.daily_date_key ?? new Date().toISOString().slice(0, 10)),
    customer_firebase_uid:
      typeof orderDoc.customerUid === 'string' && orderDoc.customerUid.trim()
        ? orderDoc.customerUid.trim()
        : (existing?.customer_firebase_uid ?? null),
    customer_name:
      orderDoc.customerName !== undefined
        ? String(orderDoc.customerName || '').trim().slice(0, 120) || null
        : (existing?.customer_name ?? null),
    customer_phone:
      orderDoc.customerPhone !== undefined
        ? String(orderDoc.customerPhone || '').trim().slice(0, 40) || null
        : (existing?.customer_phone ?? null),
    delivery_address:
      orderDoc.deliveryAddress !== undefined
        ? String(orderDoc.deliveryAddress || '').trim().slice(0, 300) || null
        : (existing?.delivery_address ?? null),
    delivery_address_label:
      orderDoc.deliveryAddressLabel !== undefined
        ? String(orderDoc.deliveryAddressLabel || '').trim().slice(0, 80) || null
        : (existing?.delivery_address_label ?? null),
    delivery_instructions:
      orderDoc.deliveryInstructions !== undefined
        ? String(orderDoc.deliveryInstructions || '').trim().slice(0, 240) || null
        : (existing?.delivery_instructions ?? null),
    delivery_lat:
      typeof orderDoc.deliveryLat === 'number' && Number.isFinite(orderDoc.deliveryLat)
        ? orderDoc.deliveryLat
        : (existing?.delivery_lat ?? null),
    delivery_lng:
      typeof orderDoc.deliveryLng === 'number' && Number.isFinite(orderDoc.deliveryLng)
        ? orderDoc.deliveryLng
        : (existing?.delivery_lng ?? null),
    location_map_url:
      orderDoc.locationMapUrl !== undefined
        ? String(orderDoc.locationMapUrl || '').trim().slice(0, 500) || null
        : (existing?.location_map_url ?? null),
    order_source: orderSource,
    order_type: orderType,
    status: canonicalStatus,
    operational_mode: operationalMode,
    automation_state: String(
      orderDoc.automationState ??
        existing?.automation_state ??
        deriveAutomationPipelineState({
          operationalMode,
          status: (CANONICAL_TO_UI_STATUS[canonicalStatus] || 'new') as OrderRecord['status'],
          paymentMethod: String(orderDoc.paymentMethod || existing?.payment_method || 'Cash'),
          paymentStatus: normalizePaymentStatusForDb(
            orderDoc.paymentStatus ?? existing?.payment_status,
          ) as OrderRecord['paymentStatus'],
          paymentVerificationStatus:
            ((orderDoc.paymentVerificationStatus ??
              existingMeta.paymentVerificationStatus) as OrderRecord['paymentVerificationStatus']) ??
            undefined,
          riderId: (orderDoc.riderId ?? existing?.assigned_rider_uid) as string | undefined,
          automationException: (orderDoc.automationException ??
            existing?.automation_exception) as string | undefined,
        }),
    ),
    auto_accepted_at: orderDoc.autoAcceptedAt ?? existing?.auto_accepted_at ?? null,
    kitchen_printed_at: orderDoc.kitchenPrintedAt ?? existing?.kitchen_printed_at ?? null,
    prep_target_minutes:
      typeof orderDoc.prepTargetMinutes === 'number'
        ? Math.round(orderDoc.prepTargetMinutes)
        : (existing?.prep_target_minutes ?? null),
    prep_started_at: orderDoc.prepStartedAt ?? existing?.prep_started_at ?? null,
    prep_ready_at: orderDoc.prepReadyAt ?? existing?.prep_ready_at ?? null,
    prep_extended_minutes:
      typeof orderDoc.prepExtendedMinutes === 'number'
        ? Math.max(0, Math.round(orderDoc.prepExtendedMinutes))
        : Number(existing?.prep_extended_minutes ?? 0),
    automation_exception:
      orderDoc.automationException !== undefined
        ? orderDoc.automationException
          ? String(orderDoc.automationException).slice(0, 80)
          : null
        : (existing?.automation_exception ?? null),
    rider_dispatch_attempts:
      typeof orderDoc.riderDispatchAttempts === 'number'
        ? Math.max(0, Math.round(orderDoc.riderDispatchAttempts))
        : Number(existing?.rider_dispatch_attempts ?? 0),
    last_rider_dispatch_at: orderDoc.lastRiderDispatchAt ?? existing?.last_rider_dispatch_at ?? null,
    table_code:
      orderDoc.tableId !== undefined
        ? String(orderDoc.tableId || '').trim().slice(0, 40) || null
        : (existing?.table_code ?? null),
    table_label:
      orderDoc.tableLabel !== undefined
        ? String(orderDoc.tableLabel || '').trim().slice(0, 80) || null
        : (existing?.table_label ?? null),
    guest_count:
      typeof orderDoc.guestCount === 'number'
        ? Math.max(0, Math.floor(orderDoc.guestCount))
        : (existing?.guest_count ?? null),
    assigned_rider_uid:
      orderDoc.riderId !== undefined
        ? String(orderDoc.riderId || '').trim().slice(0, 120) || null
        : (existing?.assigned_rider_uid ?? null),
    assigned_rider_name:
      orderDoc.riderName !== undefined
        ? String(orderDoc.riderName || '').trim().slice(0, 120) || null
        : (existing?.assigned_rider_name ?? null),
    assigned_rider_phone:
      orderDoc.riderPhone !== undefined
        ? String(orderDoc.riderPhone || '').trim().slice(0, 40) || null
        : (existing?.assigned_rider_phone ?? null),
    subtotal_pkr: Math.max(0, Number(orderDoc.subtotalPkr ?? existing?.subtotal_pkr ?? 0) || 0),
    discount_pkr: Math.max(0, Number(orderDoc.discountPkr ?? existing?.discount_pkr ?? 0) || 0),
    tax_pkr: Math.max(0, Number(orderDoc.taxPkr ?? existing?.tax_pkr ?? 0) || 0),
    delivery_fee_pkr: Math.max(
      0,
      Number(orderDoc.deliveryFeePkr ?? existing?.delivery_fee_pkr ?? 0) || 0,
    ),
    extra_charges_pkr: Math.max(
      0,
      Number(orderDoc.extraChargesPkr ?? existing?.extra_charges_pkr ?? 0) || 0,
    ),
    total_pkr: Math.max(0, Number(orderDoc.totalPkr ?? existing?.total_pkr ?? 0) || 0),
    paid_pkr: Math.max(0, Number(orderDoc.paidPkr ?? existing?.paid_pkr ?? 0) || 0),
    payment_method: String(orderDoc.paymentMethod || existing?.payment_method || 'Cash').slice(0, 40),
    payment_status: normalizePaymentStatusForDb(orderDoc.paymentStatus ?? existing?.payment_status),
    order_revision: Math.max(
      1,
      Number(orderDoc.orderRevision ?? existing?.order_revision ?? 1) || 1,
      existing && String(existing.status || '') !== canonicalStatus
        ? Math.max(1, Number(existing.order_revision ?? 1) || 1) + 1
        : 1,
    ),
    updated_at:
      typeof orderDoc.updatedAt === 'string' && orderDoc.updatedAt.trim()
        ? orderDoc.updatedAt.trim()
        : new Date().toISOString(),
    notes:
      orderDoc.notes !== undefined
        ? String(orderDoc.notes || '').trim().slice(0, 400) || null
        : (existing?.notes ?? null),
    cancel_reason:
      orderDoc.cancelReason !== undefined
        ? String(orderDoc.cancelReason || '').trim().slice(0, 240) || null
        : (existing?.cancel_reason ?? null),
    updated_by_uid:
      orderDoc.updatedBy !== undefined
        ? String(orderDoc.updatedBy || '').slice(0, 120) || null
        : (existing?.updated_by_uid ?? null),
    metadata: mergedMeta,
  };

  const legacyPayload: Record<string, unknown> = {
    ...rowPayload,
    order_source: normalizeOrderSourceForLegacySchema(orderSource),
  };
  delete legacyPayload.operational_mode;
  delete legacyPayload.automation_state;
  delete legacyPayload.auto_accepted_at;
  delete legacyPayload.kitchen_printed_at;
  delete legacyPayload.prep_target_minutes;
  delete legacyPayload.prep_started_at;
  delete legacyPayload.prep_ready_at;
  delete legacyPayload.prep_extended_minutes;
  delete legacyPayload.automation_exception;
  delete legacyPayload.rider_dispatch_attempts;
  delete legacyPayload.last_rider_dispatch_at;

  return { rowPayload, legacyPayload };
}

export function buildSupabaseOrderItemsPayload(
  supabaseOrderId: string,
  items: unknown,
): Array<Record<string, unknown>> {
  const itemsList = Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
  return itemsList.slice(0, 100).map((it, idx) => {
    const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
    const unitPrice = Math.max(0, Math.round(Number(it.unitPricePkr ?? it.pricePkr ?? 0) || 0));
    const lineTotal = Math.max(0, Math.round(Number(it.lineTotalPkr ?? unitPrice * qty) || 0));
    const rawItemId = it.itemId ? String(it.itemId).trim().slice(0, 120) : '';
    const lineId = String(it.lineId || `${supabaseOrderId}_line_${idx + 1}`).slice(0, 120);
    return {
      order_id: supabaseOrderId,
      line_id: lineId,
      item_external_id: rawItemId || lineId,
      menu_item_id: isValidUuidString(rawItemId) ? rawItemId : null,
      name: String(it.name || 'Menu Item').trim().slice(0, 160),
      variant_label: it.variantLabel ? String(it.variantLabel).trim().slice(0, 80) : null,
      modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
      unit_price_pkr: unitPrice,
      quantity: qty,
      line_total_pkr: lineTotal,
      notes: it.notes ? String(it.notes).trim().slice(0, 240) : null,
    };
  });
}

export function sanitizeRiderAssignmentRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    orderId: row.order_id ?? row.orderId,
    orderNumber: row.order_number ?? row.orderNumber,
    riderId: row.rider_firebase_uid ?? row.riderId,
    riderName: row.rider_name ?? row.riderName,
    customerName: row.customer_name ?? row.customerName,
    customerPhone: row.customer_phone ?? row.customerPhone,
    deliveryAddress: row.delivery_address ?? row.deliveryAddress,
    deliveryInstructions: row.delivery_instructions ?? row.deliveryInstructions,
    deliveryLat: row.delivery_lat ?? row.deliveryLat,
    deliveryLng: row.delivery_lng ?? row.deliveryLng,
    locationMapUrl: row.location_map_url ?? row.locationMapUrl,
    status: row.status || 'assigned',
    declineReason: row.decline_reason ?? row.declineReason,
    failureReason: row.failure_reason ?? row.failureReason,
    itemsSummary: row.items_summary ?? row.itemsSummary,
    orderType: row.order_type ?? row.orderType,
    assignedAt: row.assigned_at ?? row.assignedAt,
    acceptedAt: row.accepted_at ?? row.acceptedAt,
    pickedUpAt: row.picked_up_at ?? row.pickedUpAt,
    deliveredAt: row.delivered_at ?? row.deliveredAt,
    updatedAt: row.updated_at ?? row.updatedAt,
  };
}

function getTimeMsSafe(iso?: string): number {
  const ms = Date.parse(String(iso || ''));
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Merges orders across Supabase (primary), Firestore live mirror/fallback (secondary),
 * and local pending/in-flight optimistic Counter/Waiter orders (highest precedence when pendingSync).
 */
export function mergeUnifiedOrderLists(params: {
  supabaseOrders?: OrderRecord[] | null;
  firestoreOrders?: OrderRecord[];
  pendingLocalOrders?: OrderRecord[];
  deletedOrderIds?: ReadonlySet<string>;
}): OrderRecord[] {
  const deletedSet = params.deletedOrderIds;
  const isBlocked = (ord: OrderRecord | undefined): boolean => {
    if (!ord?.id) return true;
    if (ord.deletedAt) return true;
    if (!deletedSet || deletedSet.size === 0) return false;
    if (deletedSet.has(ord.id)) return true;
    if (ord.firestoreDocId && deletedSet.has(ord.firestoreDocId)) return true;
    if (ord.supabaseId && deletedSet.has(ord.supabaseId)) return true;
    const cleanedNum = String(ord.orderNumber || '').trim().replace(/^#/, '').toUpperCase();
    if (/^DS-[A-Z0-9]{2,}-[A-Z0-9]{2,}$/.test(cleanedNum) && deletedSet.has(`num:${cleanedNum}`)) {
      return true;
    }
    return false;
  };

  const byId = new Map<string, OrderRecord>();

  // 1. Seed with Firestore orders (catches Customer mobile fallback orders + Counter fallback orders)
  for (const fsOrder of params.firestoreOrders || []) {
    if (isBlocked(fsOrder)) continue;
    byId.set(fsOrder.id, fsOrder);
  }

  // 2. Overlay Supabase orders when fresher or equal (preferring higher revision or newer updatedAt)
  for (const sbOrder of params.supabaseOrders || []) {
    if (isBlocked(sbOrder)) continue;
    const existing = byId.get(sbOrder.id);
    if (!existing) {
      byId.set(sbOrder.id, sbOrder);
      continue;
    }
    const existingRev = Number(existing.orderRevision || 1);
    const sbRev = Number(sbOrder.orderRevision || 1);
    const existingUpdated = getTimeMsSafe(existing.updatedAt || existing.createdAt);
    const sbUpdated = getTimeMsSafe(sbOrder.updatedAt || sbOrder.createdAt);
    if (sbRev > existingRev || sbUpdated >= existingUpdated) {
      byId.set(sbOrder.id, sbOrder);
    }
  }

  // 3. Always preserve unsynced local pending / in-flight orders on top (unless deleted)
  for (const localItem of params.pendingLocalOrders || []) {
    if (isBlocked(localItem)) continue;
    byId.set(localItem.id, localItem);
  }

  return Array.from(byId.values()).sort(
    (a, b) => getTimeMsSafe(b.createdAt) - getTimeMsSafe(a.createdAt),
  );
}
