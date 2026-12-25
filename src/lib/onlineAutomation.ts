import type { OrderRecord, RiderAssignment, RiderRecord } from '../types.ts';

export type CanonicalOrderSourceIdentifier =
  | 'CUSTOMER_WEBSITE'
  | 'CUSTOMER_AI_CHATBOT'
  | 'ONLINE_TAKEAWAY'
  | 'WALK_IN'
  | 'DINE_IN'
  | 'WAITER_ORDER'
  | 'WHATSAPP_ORDER';

export type LegacyOrderSourceIdentifier =
  | 'customer_web'
  | 'counter_pos'
  | 'waiter_app'
  | 'whatsapp'
  | 'admin'
  | 'qr_dine_in';

export type OperationalMode = 'ONLINE_AUTOMATED' | 'LOCAL_HUMAN';

export type AutomationExceptionType =
  | 'PAYMENT_VERIFICATION_FAILED'
  | 'PRODUCT_UNAVAILABLE'
  | 'KITCHEN_PRINTER_OFFLINE'
  | 'KITCHEN_TICKET_FAILED'
  | 'PREP_DELAYED'
  | 'NO_AVAILABLE_RIDER'
  | 'RIDER_NOTIFICATION_FAILED'
  | 'CUSTOMER_CANCELLATION';

export type AutomationPipelineState =
  | 'LOCAL_MANUAL'
  | 'NEW_ONLINE'
  | 'PENDING_PAYMENT_VERIFY'
  | 'AUTO_ACCEPTED'
  | 'PREPARING'
  | 'PREP_DELAYED'
  | 'READY_AWAITING_RIDER'
  | 'RIDER_ASSIGNED'
  | 'ON_THE_WAY'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXCEPTION_HOLD';

export interface AutomationSettingsConfig {
  customerAiEnabled: boolean;
  counterAiEnabled: boolean;
  autoAcceptEnabled: boolean;
  maxAcceptMinutes: number;
  autoKitchenPrintEnabled: boolean;
  requireCodVerification: boolean;
  prepMinMinutes: number;
  prepDefaultMinutes: number;
  prepMaxMinutes: number;
  autoReadyEnabled: boolean;
  riderAiEnabled: boolean;
  autoRiderAssignEnabled: boolean;
  riderRetryIntervalSeconds: number;
  riderMaxActiveOrders: number;
  emergencyStopAutomation: boolean;
  restaurantLat?: number | null;
  restaurantLng?: number | null;
  updatedAt?: string;
  updatedByUid?: string | null;
}

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettingsConfig = {
  customerAiEnabled: true,
  counterAiEnabled: true,
  autoAcceptEnabled: true,
  maxAcceptMinutes: 5,
  autoKitchenPrintEnabled: true,
  requireCodVerification: false,
  prepMinMinutes: 15,
  prepDefaultMinutes: 20,
  prepMaxMinutes: 45,
  autoReadyEnabled: true,
  riderAiEnabled: true,
  autoRiderAssignEnabled: true,
  riderRetryIntervalSeconds: 45,
  riderMaxActiveOrders: 1,
  emergencyStopAutomation: false,
  restaurantLat: 31.5204,
  restaurantLng: 74.3587,
};

export function sanitizeAutomationSettings(
  raw?: Partial<AutomationSettingsConfig> | Record<string, unknown> | null,
): AutomationSettingsConfig {
  const src = (raw || {}) as Record<string, unknown>;
  const boolVal = (k: string, camelFallback?: unknown, def = true): boolean => {
    if (typeof src[k] === 'boolean') return src[k] as boolean;
    if (typeof camelFallback === 'boolean') return camelFallback;
    return def;
  };
  const numVal = (v: unknown, def: number, min: number, max: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, Math.round(n)));
  };

  const prepMin = numVal(
    src.prepMinMinutes ?? src.prep_min_minutes,
    DEFAULT_AUTOMATION_SETTINGS.prepMinMinutes,
    5,
    90,
  );
  const prepDef = numVal(
    src.prepDefaultMinutes ?? src.prep_default_minutes,
    DEFAULT_AUTOMATION_SETTINGS.prepDefaultMinutes,
    prepMin,
    120,
  );
  const prepMax = numVal(
    src.prepMaxMinutes ?? src.prep_max_minutes,
    DEFAULT_AUTOMATION_SETTINGS.prepMaxMinutes,
    prepDef,
    180,
  );

  const rawLat = src.restaurantLat ?? src.restaurant_lat;
  const rawLng = src.restaurantLng ?? src.restaurant_lng;
  const latNum = typeof rawLat === 'number' && Number.isFinite(rawLat) ? rawLat : DEFAULT_AUTOMATION_SETTINGS.restaurantLat;
  const lngNum = typeof rawLng === 'number' && Number.isFinite(rawLng) ? rawLng : DEFAULT_AUTOMATION_SETTINGS.restaurantLng;

  return {
    customerAiEnabled: boolVal('customerAiEnabled', src.customer_ai_enabled, true),
    counterAiEnabled: boolVal('counterAiEnabled', src.counter_ai_enabled, true),
    autoAcceptEnabled: boolVal('autoAcceptEnabled', src.auto_accept_enabled, true),
    maxAcceptMinutes: numVal(
      src.maxAcceptMinutes ?? src.max_accept_minutes,
      DEFAULT_AUTOMATION_SETTINGS.maxAcceptMinutes,
      0,
      30,
    ),
    autoKitchenPrintEnabled: boolVal('autoKitchenPrintEnabled', src.auto_kitchen_print_enabled, true),
    requireCodVerification: boolVal('requireCodVerification', src.require_cod_verification, false),
    prepMinMinutes: prepMin,
    prepDefaultMinutes: prepDef,
    prepMaxMinutes: prepMax,
    autoReadyEnabled: boolVal('autoReadyEnabled', src.auto_ready_enabled, true),
    riderAiEnabled: boolVal('riderAiEnabled', src.rider_ai_enabled, true),
    autoRiderAssignEnabled: boolVal('autoRiderAssignEnabled', src.auto_rider_assign_enabled, true),
    riderRetryIntervalSeconds: numVal(
      src.riderRetryIntervalSeconds ?? src.rider_retry_interval_seconds,
      DEFAULT_AUTOMATION_SETTINGS.riderRetryIntervalSeconds,
      10,
      600,
    ),
    riderMaxActiveOrders: numVal(
      src.riderMaxActiveOrders ?? src.rider_max_active_orders,
      DEFAULT_AUTOMATION_SETTINGS.riderMaxActiveOrders,
      1,
      5,
    ),
    emergencyStopAutomation: boolVal('emergencyStopAutomation', src.emergency_stop_automation, false),
    restaurantLat: latNum,
    restaurantLng: lngNum,
    updatedAt: typeof (src.updatedAt ?? src.updated_at) === 'string' ? String(src.updatedAt ?? src.updated_at) : undefined,
    updatedByUid:
      typeof (src.updatedByUid ?? src.updated_by_uid) === 'string'
        ? String(src.updatedByUid ?? src.updated_by_uid)
        : null,
  };
}

const CANONICAL_SOURCE_MAP: Record<string, CanonicalOrderSourceIdentifier> = {
  customer_website: 'CUSTOMER_WEBSITE',
  customer_web: 'CUSTOMER_WEBSITE',
  customer_ai_chatbot: 'CUSTOMER_AI_CHATBOT',
  ai_chatbot: 'CUSTOMER_AI_CHATBOT',
  online_takeaway: 'ONLINE_TAKEAWAY',
  walk_in: 'WALK_IN',
  walkin: 'WALK_IN',
  pos_walkin: 'WALK_IN',
  counter_pos: 'WALK_IN',
  counter_app: 'WALK_IN',
  dine_in: 'DINE_IN',
  qr_dine_in: 'DINE_IN',
  waiter_order: 'WAITER_ORDER',
  waiter_app: 'WAITER_ORDER',
  whatsapp_order: 'WHATSAPP_ORDER',
  whatsapp: 'WHATSAPP_ORDER',
};

export function normalizeCanonicalOrderSource(
  rawSource?: unknown,
  orderType?: unknown,
  tableId?: unknown,
): CanonicalOrderSourceIdentifier {
  const s = String(rawSource || '').trim().toLowerCase();
  if (s && CANONICAL_SOURCE_MAP[s]) {
    if (s === 'customer_web' && String(orderType || '').toLowerCase() === 'takeaway') {
      return 'ONLINE_TAKEAWAY';
    }
    if (s === 'customer_web' && (String(orderType || '').toLowerCase() === 'dine_in' || Boolean(tableId))) {
      return 'DINE_IN';
    }
    return CANONICAL_SOURCE_MAP[s];
  }
  const ot = String(orderType || '').trim().toLowerCase();
  if (ot === 'dine_in' || Boolean(tableId)) return 'DINE_IN';
  if (s.includes('chat')) return 'CUSTOMER_AI_CHATBOT';
  if (s.includes('whatsapp')) return 'WHATSAPP_ORDER';
  if (s.includes('waiter')) return 'WAITER_ORDER';
  if (s.includes('counter') || s.includes('pos') || s.includes('walk')) return 'WALK_IN';
  if (ot === 'takeaway') return 'ONLINE_TAKEAWAY';
  return 'CUSTOMER_WEBSITE';
}

const LOCAL_SOURCES = new Set<string>([
  'WALK_IN',
  'DINE_IN',
  'WAITER_ORDER',
  'counter_pos',
  'counter_app',
  'pos_walkin',
  'waiter_app',
  'qr_dine_in',
  'phone_call',
]);

const ONLINE_SOURCES = new Set<string>([
  'CUSTOMER_WEBSITE',
  'CUSTOMER_AI_CHATBOT',
  'ONLINE_TAKEAWAY',
  'WHATSAPP_ORDER',
  'customer_web',
  'whatsapp',
]);

/**
 * Strict Dual-Mode Resolver (Part 2):
 * Local walk-in, dine-in, waiter, and QR table orders NEVER enter online AI automation.
 */
export function resolveOperationalMode(order: {
  operationalMode?: unknown;
  operational_mode?: unknown;
  orderSource?: unknown;
  order_source?: unknown;
  channel?: unknown;
  orderType?: unknown;
  order_type?: unknown;
  tableId?: unknown;
  table_code?: unknown;
}): OperationalMode {
  const ot = String(order.orderType ?? order.order_type ?? '').trim().toLowerCase();
  const tid = String(order.tableId ?? order.table_code ?? '').trim();
  if (ot === 'dine_in' || Boolean(tid)) {
    return 'LOCAL_HUMAN';
  }

  const rawSrc = String(order.orderSource ?? order.order_source ?? order.channel ?? '').trim();
  if (rawSrc && LOCAL_SOURCES.has(rawSrc)) {
    return 'LOCAL_HUMAN';
  }
  if (rawSrc && LOCAL_SOURCES.has(rawSrc.toUpperCase())) {
    return 'LOCAL_HUMAN';
  }
  if (rawSrc && ONLINE_SOURCES.has(rawSrc)) {
    return 'ONLINE_AUTOMATED';
  }
  if (rawSrc && ONLINE_SOURCES.has(rawSrc.toUpperCase())) {
    return 'ONLINE_AUTOMATED';
  }

  const explicitMode = String(order.operationalMode ?? order.operational_mode ?? '').trim().toUpperCase();
  if (explicitMode === 'LOCAL_HUMAN') return 'LOCAL_HUMAN';
  if (explicitMode === 'ONLINE_AUTOMATED') return 'ONLINE_AUTOMATED';

  // Safe default: non-dine-in customer delivery/takeaway goes through online automation; admin/counter/waiter stays local
  const canonical = normalizeCanonicalOrderSource(rawSrc, ot, tid);
  if (canonical === 'WALK_IN' || canonical === 'DINE_IN' || canonical === 'WAITER_ORDER') {
    return 'LOCAL_HUMAN';
  }
  return 'ONLINE_AUTOMATED';
}

export function isDigitalPaymentMethod(method?: unknown): boolean {
  const pm = String(method || '').trim().toLowerCase();
  return (
    pm.includes('easypaisa') ||
    pm.includes('jazzcash') ||
    pm.includes('bank') ||
    pm.includes('raast') ||
    pm.includes('sadapay') ||
    pm.includes('nayapay')
  );
}

export function evaluatePaymentGateForAutomation(
  order: {
    paymentMethod?: unknown;
    paymentStatus?: unknown;
    paymentVerificationStatus?: unknown;
  },
  config: AutomationSettingsConfig,
): {
  allowedToAutoAccept: boolean;
  reason?: string;
  exceptionType?: AutomationExceptionType;
} {
  const pStatus = String(order.paymentStatus || 'unpaid').trim().toLowerCase();
  const pVer = String(order.paymentVerificationStatus || '').trim().toLowerCase();
  const digital = isDigitalPaymentMethod(order.paymentMethod);

  if (pVer === 'rejected' || pStatus === 'refunded' || pStatus === 'failed') {
    return {
      allowedToAutoAccept: false,
      reason: 'Payment proof was rejected or payment failed.',
      exceptionType: 'PAYMENT_VERIFICATION_FAILED',
    };
  }

  if (digital) {
    const verified = pStatus === 'paid' || pVer === 'verified';
    if (!verified) {
      return {
        allowedToAutoAccept: false,
        reason: 'Digital payment is awaiting verification before auto-accept.',
      };
    }
    return { allowedToAutoAccept: true };
  }

  // Cash / COD online order
  if (config.requireCodVerification && pVer !== 'verified' && pStatus !== 'paid') {
    return {
      allowedToAutoAccept: false,
      reason: 'COD phone verification is enabled and still pending.',
    };
  }

  return { allowedToAutoAccept: true };
}

export function resolveOrderPrepTargetMinutes(
  order: {
    prepTargetMinutes?: unknown;
    prep_target_minutes?: unknown;
    prepExtendedMinutes?: unknown;
    prep_extended_minutes?: unknown;
    items?: Array<{ quantity?: number }>;
  },
  config: AutomationSettingsConfig,
): number {
  const explicit = Number(order.prepTargetMinutes ?? order.prep_target_minutes);
  const base =
    Number.isFinite(explicit) && explicit >= 5
      ? Math.round(explicit)
      : (() => {
          const itemCount = Array.isArray(order.items)
            ? order.items.reduce((sum, it) => sum + Math.max(1, Number(it.quantity) || 1), 0)
            : 1;
          if (itemCount <= 2) return config.prepMinMinutes;
          if (itemCount >= 8) return Math.min(config.prepMaxMinutes, config.prepDefaultMinutes + 10);
          return config.prepDefaultMinutes;
        })();
  const extended = Math.max(0, Math.round(Number(order.prepExtendedMinutes ?? order.prep_extended_minutes) || 0));
  return Math.max(config.prepMinMinutes, Math.min(config.prepMaxMinutes + 30, base + extended));
}

export function computePrepRemainingSeconds(params: {
  prepStartedAt?: string | null;
  prepTargetMinutes?: number;
  prepExtendedMinutes?: number;
  nowMs?: number;
  config?: AutomationSettingsConfig;
}): {
  elapsedSeconds: number;
  targetSeconds: number;
  remainingSeconds: number;
  isElapsed: boolean;
  isOverdue: boolean;
} {
  const cfg = params.config || DEFAULT_AUTOMATION_SETTINGS;
  const nowMs = params.nowMs ?? Date.now();
  const startedMs = params.prepStartedAt ? Date.parse(params.prepStartedAt) : NaN;
  const targetMinutes =
    Math.max(5, Math.round(Number(params.prepTargetMinutes) || cfg.prepDefaultMinutes)) +
    Math.max(0, Math.round(Number(params.prepExtendedMinutes) || 0));
  const targetSeconds = targetMinutes * 60;
  if (!Number.isFinite(startedMs)) {
    return {
      elapsedSeconds: 0,
      targetSeconds,
      remainingSeconds: targetSeconds,
      isElapsed: false,
      isOverdue: false,
    };
  }
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  const remainingSeconds = Math.max(0, targetSeconds - elapsedSeconds);
  const maxSeconds = Math.max(targetSeconds, cfg.prepMaxMinutes * 60);
  return {
    elapsedSeconds,
    targetSeconds,
    remainingSeconds,
    isElapsed: elapsedSeconds >= targetSeconds,
    isOverdue: elapsedSeconds > maxSeconds,
  };
}

export function isReadyForAutoReadyTransition(params: {
  status: string;
  operationalMode: OperationalMode;
  prepStartedAt?: string | null;
  prepTargetMinutes?: number;
  prepExtendedMinutes?: number;
  hasBlockingException?: boolean;
  printFailed?: boolean;
  autoReadyEnabled: boolean;
  emergencyStopAutomation: boolean;
  nowMs?: number;
  config?: AutomationSettingsConfig;
}): boolean {
  if (params.operationalMode !== 'ONLINE_AUTOMATED') return false;
  if (!params.autoReadyEnabled || params.emergencyStopAutomation) return false;
  if (params.hasBlockingException || params.printFailed) return false;
  const st = String(params.status || '').trim().toLowerCase();
  if (st !== 'preparing' && st !== 'accepted') return false;
  const timer = computePrepRemainingSeconds({
    prepStartedAt: params.prepStartedAt,
    prepTargetMinutes: params.prepTargetMinutes,
    prepExtendedMinutes: params.prepExtendedMinutes,
    nowMs: params.nowMs,
    config: params.config,
  });
  return timer.isElapsed;
}

export function haversineDistanceKm(
  lat1?: number | null,
  lng1?: number | null,
  lat2?: number | null,
  lng2?: number | null,
): number | null {
  if (
    typeof lat1 !== 'number' ||
    typeof lng1 !== 'number' ||
    typeof lat2 !== 'number' ||
    typeof lng2 !== 'number' ||
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2)
  ) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export interface EligibleRiderCandidate {
  id: string;
  name: string;
  phone?: string;
  isOnline: boolean;
  status: string;
  activeAssignmentsCount: number;
  totalDeliveries: number;
  lastAssignedAtMs: number;
  distanceKm: number | null;
  score: number;
  deliveryZones?: string[];
}

const ACTIVE_RIDER_STATUSES = new Set([
  'assigned',
  'accepted',
  'arrived_restaurant',
  'picked_up',
  'arrived_customer',
  'on_the_way',
]);

export function rankEligibleRidersForOrder(params: {
  riders: Array<
    Omit<Partial<RiderRecord>, 'status' | 'lastLat' | 'lastLng'> & {
      id: string;
      name?: string;
      status?: string;
      lastLat?: number | null;
      lastLng?: number | null;
      deliveryZones?: string[];
      lastAssignedAt?: string;
    }
  >;
  activeAssignments: Array<Omit<Partial<RiderAssignment>, 'status'> & { riderId?: string; status?: string }>;
  orderDeliveryLat?: number | null;
  orderDeliveryLng?: number | null;
  restaurantLat?: number | null;
  restaurantLng?: number | null;
  orderZone?: string | null;
  maxActiveOrdersPerRider?: number;
}): EligibleRiderCandidate[] {
  const maxActive = Math.max(1, Math.min(5, Number(params.maxActiveOrdersPerRider) || 1));
  const activeCountByRider = new Map<string, number>();

  for (const a of params.activeAssignments || []) {
    const rid = String(a.riderId || '').trim();
    const st = String(a.status || '').trim().toLowerCase();
    if (rid && ACTIVE_RIDER_STATUSES.has(st)) {
      activeCountByRider.set(rid, (activeCountByRider.get(rid) || 0) + 1);
    }
  }

  const refLat = params.restaurantLat ?? params.orderDeliveryLat ?? null;
  const refLng = params.restaurantLng ?? params.orderDeliveryLng ?? null;
  const wantedZone = String(params.orderZone || '').trim().toLowerCase();

  const eligible: EligibleRiderCandidate[] = [];

  for (const r of params.riders || []) {
    const status = String(r.status || '').trim().toLowerCase();
    if (status !== 'approved') continue;
    if (!r.isOnline) continue;

    const activeCount = activeCountByRider.get(r.id) || 0;
    if (activeCount >= maxActive) continue;

    const zones = Array.isArray(r.deliveryZones)
      ? r.deliveryZones.map((z) => String(z).trim().toLowerCase()).filter(Boolean)
      : [];
    if (wantedZone && zones.length > 0 && !zones.includes(wantedZone)) {
      continue;
    }

    const totalDeliveries = Math.max(0, Number(r.totalDeliveries) || 0);
    const lastAssignedAtMs = r.lastAssignedAt ? Date.parse(r.lastAssignedAt) || 0 : 0;
    const distanceKm = haversineDistanceKm(r.lastLat ?? null, r.lastLng ?? null, refLat, refLng);

    // Lower score = higher priority:
    // 1. Zero/lowest active workload
    // 2. Fair round-robin by oldest lastAssignedAt + lowest totalDeliveries
    // 3. Nearest distance tiebreaker (when GPS is available)
    const distPenalty = distanceKm !== null ? distanceKm * 10 : 50;
    const score = activeCount * 10_000 + totalDeliveries * 5 + distPenalty;

    eligible.push({
      id: r.id,
      name: String(r.name || 'Rider').trim(),
      phone: r.phone ? String(r.phone) : undefined,
      isOnline: true,
      status,
      activeAssignmentsCount: activeCount,
      totalDeliveries,
      lastAssignedAtMs,
      distanceKm,
      score,
      deliveryZones: zones,
    });
  }

  return eligible.sort((a, b) => {
    if (a.activeAssignmentsCount !== b.activeAssignmentsCount) {
      return a.activeAssignmentsCount - b.activeAssignmentsCount;
    }
    if (a.lastAssignedAtMs !== b.lastAssignedAtMs) {
      return a.lastAssignedAtMs - b.lastAssignedAtMs;
    }
    if (a.distanceKm !== null && b.distanceKm !== null && Math.abs(a.distanceKm - b.distanceKm) > 0.25) {
      return a.distanceKm - b.distanceKm;
    }
    return a.totalDeliveries - b.totalDeliveries;
  });
}

export interface CustomerTrackingStep {
  key: string;
  label: string;
  completed: boolean;
  active: boolean;
}

/**
 * 8-Stage Real-Time Customer Online Order Tracker (Part 8).
 */
export function buildCustomerEightStageTracker(order: {
  status?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  paymentVerificationStatus?: string;
  riderId?: string;
  kitchenPrintedAt?: string;
  autoAcceptedAt?: string;
}): CustomerTrackingStep[] {
  const st = String(order.status || 'new').trim().toLowerCase();
  const pStatus = String(order.paymentStatus || 'unpaid').trim().toLowerCase();
  const pVer = String(order.paymentVerificationStatus || '').trim().toLowerCase();
  const isDigital = isDigitalPaymentMethod(order.paymentMethod);

  const paymentDone = !isDigital || pStatus === 'paid' || pVer === 'verified';
  const acceptedDone =
    ['accepted', 'preparing', 'ready', 'dispatched', 'on_the_way', 'delivered', 'completed', 'served'].includes(st) ||
    Boolean(order.autoAcceptedAt);
  const preparingDone = ['preparing', 'ready', 'dispatched', 'on_the_way', 'delivered', 'completed', 'served'].includes(st);
  const readyDone = ['ready', 'dispatched', 'on_the_way', 'delivered', 'completed', 'served'].includes(st);
  const riderAssignedDone = Boolean(order.riderId) || ['dispatched', 'on_the_way', 'delivered', 'completed'].includes(st);
  const onWayDone = ['dispatched', 'on_the_way', 'delivered', 'completed'].includes(st);
  const deliveredDone = ['delivered', 'completed', 'served'].includes(st);

  const stages = [
    { key: 'placed', label: 'Placed', completed: true },
    { key: 'payment', label: paymentDone ? 'Payment OK' : 'Payment Check', completed: paymentDone },
    { key: 'accepted', label: 'Accepted', completed: acceptedDone },
    { key: 'preparing', label: 'Preparing', completed: preparingDone },
    { key: 'ready', label: 'Ready', completed: readyDone },
    { key: 'rider_assigned', label: 'Rider Set', completed: riderAssignedDone },
    { key: 'on_way', label: 'On Way', completed: onWayDone },
    { key: 'delivered', label: 'Delivered', completed: deliveredDone },
  ];

  let activeIndex = stages.findIndex((s) => !s.completed);
  if (activeIndex === -1) activeIndex = stages.length - 1;

  return stages.map((s, idx) => ({
    ...s,
    active: idx === activeIndex || (s.completed && idx === stages.filter((x) => x.completed).length - 1),
  }));
}

export function deriveAutomationPipelineState(order: Partial<OrderRecord> & {
  operationalMode?: unknown;
  operational_mode?: unknown;
  automationException?: unknown;
  automation_exception?: unknown;
  automationState?: unknown;
  automation_state?: unknown;
}): AutomationPipelineState {
  const mode = resolveOperationalMode(order);
  if (mode === 'LOCAL_HUMAN') return 'LOCAL_MANUAL';

  const st = String(order.status || 'new').trim().toLowerCase();
  if (st === 'cancelled') return 'CANCELLED';
  if (st === 'completed' || st === 'delivered' || st === 'served') return 'COMPLETED';

  const exc = String(order.automationException ?? order.automation_exception ?? '').trim();
  if (exc) {
    if (exc === 'PREP_DELAYED') return 'PREP_DELAYED';
    if (exc === 'NO_AVAILABLE_RIDER') return 'READY_AWAITING_RIDER';
    if (exc === 'PAYMENT_VERIFICATION_FAILED') return 'PENDING_PAYMENT_VERIFY';
    return 'EXCEPTION_HOLD';
  }

  const pVer = String(order.paymentVerificationStatus || '').toLowerCase();
  const pStatus = String(order.paymentStatus || '').toLowerCase();
  if (isDigitalPaymentMethod(order.paymentMethod) && pStatus !== 'paid' && pVer !== 'verified') {
    return 'PENDING_PAYMENT_VERIFY';
  }

  if (st === 'on_the_way' || st === 'dispatched') return 'ON_THE_WAY';
  if (st === 'ready') return order.riderId ? 'RIDER_ASSIGNED' : 'READY_AWAITING_RIDER';
  if (st === 'preparing') return 'PREPARING';
  if (st === 'accepted') return 'AUTO_ACCEPTED';
  return 'NEW_ONLINE';
}
