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

export type PrepScheduleStrategy = 'parallel_max' | 'station_batch' | 'sequential_buffer';

export interface MenuItemPrepConfig {
  prepMinutes: number;
  station?: string;
  variantPrepMinutes?: Record<string, number>;
}

export interface AutomationSettingsConfig {
  customerAiEnabled: boolean;
  counterAiEnabled: boolean;
  autoAcceptEnabled: boolean;
  autoAcceptMode: 'auto' | 'manual';
  autoAcceptSeconds: number;
  maxAcceptMinutes: number;
  autoKitchenPrintEnabled: boolean;
  silentPrintEnabled: boolean;
  requireCodVerification: boolean;
  prepMinMinutes: number;
  prepDefaultMinutes: number;
  prepMaxMinutes: number;
  prepScheduleStrategy: PrepScheduleStrategy;
  menuItemPrepTimes: Record<string, MenuItemPrepConfig>;
  autoReadyEnabled: boolean;
  riderAiEnabled: boolean;
  autoRiderAssignEnabled: boolean;
  riderRetryIntervalSeconds: number;
  riderMaxActiveOrders: number;
  riderDistanceWeight: number;
  automationPaused: boolean;
  emergencyStopAutomation: boolean;
  restaurantLat?: number | null;
  restaurantLng?: number | null;
  updatedAt?: string;
  updatedByUid?: string | null;
}

export const AUTO_ACCEPT_PRESET_SECONDS = [30, 60, 90, 120] as const;

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettingsConfig = {
  customerAiEnabled: true,
  counterAiEnabled: true,
  autoAcceptEnabled: true,
  autoAcceptMode: 'auto',
  autoAcceptSeconds: 60,
  maxAcceptMinutes: 1,
  autoKitchenPrintEnabled: true,
  silentPrintEnabled: false,
  requireCodVerification: false,
  prepMinMinutes: 15,
  prepDefaultMinutes: 20,
  prepMaxMinutes: 45,
  prepScheduleStrategy: 'parallel_max',
  menuItemPrepTimes: {},
  autoReadyEnabled: true,
  riderAiEnabled: true,
  autoRiderAssignEnabled: true,
  riderRetryIntervalSeconds: 45,
  riderMaxActiveOrders: 1,
  riderDistanceWeight: 1,
  automationPaused: false,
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

  const rawAcceptMode = String(src.autoAcceptMode ?? src.auto_accept_mode ?? '').trim().toLowerCase();
  const autoAcceptEnabled = boolVal('autoAcceptEnabled', src.auto_accept_enabled, true);
  const autoAcceptMode: 'auto' | 'manual' =
    rawAcceptMode === 'manual' || !autoAcceptEnabled ? 'manual' : 'auto';
  const rawSeconds = src.autoAcceptSeconds ?? src.auto_accept_seconds;
  const fallbackSeconds =
    rawSeconds !== undefined
      ? DEFAULT_AUTOMATION_SETTINGS.autoAcceptSeconds
      : Number.isFinite(Number(src.maxAcceptMinutes ?? src.max_accept_minutes))
        ? Math.min(600, Math.max(0, Math.round(Number(src.maxAcceptMinutes ?? src.max_accept_minutes) * 60)))
        : DEFAULT_AUTOMATION_SETTINGS.autoAcceptSeconds;
  const autoAcceptSeconds = numVal(rawSeconds, fallbackSeconds, 0, 600);

  const rawStrategy = String(src.prepScheduleStrategy ?? src.prep_schedule_strategy ?? 'parallel_max').trim().toLowerCase();
  const prepScheduleStrategy: PrepScheduleStrategy =
    rawStrategy === 'station_batch' || rawStrategy === 'sequential_buffer'
      ? rawStrategy
      : 'parallel_max';

  const rawPrepMap = src.menuItemPrepTimes ?? src.menu_item_prep_times;
  const menuItemPrepTimes: Record<string, MenuItemPrepConfig> = {};
  if (rawPrepMap && typeof rawPrepMap === 'object' && !Array.isArray(rawPrepMap)) {
    for (const [k, v] of Object.entries(rawPrepMap as Record<string, unknown>)) {
      const cleanKey = String(k || '').trim();
      if (!cleanKey || !v || typeof v !== 'object') continue;
      const entry = v as Record<string, unknown>;
      const prepMinutes = numVal(entry.prepMinutes ?? entry.prep_minutes, prepDef, 1, 180);
      const station =
        typeof entry.station === 'string' && entry.station.trim()
          ? entry.station.trim().slice(0, 40)
          : undefined;
      const variantPrepMinutes: Record<string, number> = {};
      const rawVariants = entry.variantPrepMinutes ?? entry.variant_prep_minutes;
      if (rawVariants && typeof rawVariants === 'object' && !Array.isArray(rawVariants)) {
        for (const [vk, vv] of Object.entries(rawVariants as Record<string, unknown>)) {
          const cleanVk = String(vk || '').trim();
          if (!cleanVk) continue;
          variantPrepMinutes[cleanVk] = numVal(vv, prepMinutes, 1, 180);
        }
      }
      menuItemPrepTimes[cleanKey] = {
        prepMinutes,
        ...(station ? { station } : {}),
        ...(Object.keys(variantPrepMinutes).length > 0 ? { variantPrepMinutes } : {}),
      };
    }
  }

  const distWeightRaw = Number(src.riderDistanceWeight ?? src.rider_distance_weight);
  const riderDistanceWeight = Number.isFinite(distWeightRaw)
    ? Math.max(0.1, Math.min(10, Number(distWeightRaw.toFixed(2))))
    : 1;

  return {
    customerAiEnabled: boolVal('customerAiEnabled', src.customer_ai_enabled, true),
    counterAiEnabled: boolVal('counterAiEnabled', src.counter_ai_enabled, true),
    autoAcceptEnabled: autoAcceptMode === 'manual' ? false : autoAcceptEnabled,
    autoAcceptMode,
    autoAcceptSeconds,
    maxAcceptMinutes: Math.max(0, Math.min(30, Math.ceil(autoAcceptSeconds / 60))),
    autoKitchenPrintEnabled: boolVal('autoKitchenPrintEnabled', src.auto_kitchen_print_enabled, true),
    silentPrintEnabled: boolVal('silentPrintEnabled', src.silent_print_enabled, false),
    requireCodVerification: boolVal('requireCodVerification', src.require_cod_verification, false),
    prepMinMinutes: prepMin,
    prepDefaultMinutes: prepDef,
    prepMaxMinutes: prepMax,
    prepScheduleStrategy,
    menuItemPrepTimes,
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
    riderDistanceWeight,
    automationPaused: boolVal('automationPaused', src.automation_paused, false),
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

export interface PrepBreakdownEntry {
  itemId: string;
  name: string;
  variantLabel?: string;
  station: string;
  quantity: number;
  basePrepMinutes: number;
  source: 'variant' | 'item' | 'default';
}

/**
 * Pure item-based & variant-based kitchen preparation duration calculator.
 * Avoids blindly summing parallel items across kitchen stations.
 */
export function calculateOrderPrepDurationMinutes(params: {
  items?: Array<{
    itemId?: string;
    name?: string;
    variantLabel?: string;
    variantName?: string;
    quantity?: number;
    prepStation?: string;
    department?: string;
  }>;
  config?: AutomationSettingsConfig;
}): {
  durationMinutes: number;
  strategy: PrepScheduleStrategy;
  stationMinutes: Record<string, number>;
  breakdown: PrepBreakdownEntry[];
} {
  const cfg = params.config || DEFAULT_AUTOMATION_SETTINGS;
  const strategy = cfg.prepScheduleStrategy || 'parallel_max';
  const map = cfg.menuItemPrepTimes || {};
  const list = Array.isArray(params.items) ? params.items : [];

  if (list.length === 0) {
    return {
      durationMinutes: cfg.prepDefaultMinutes,
      strategy,
      stationMinutes: { main: cfg.prepDefaultMinutes },
      breakdown: [],
    };
  }

  const breakdown: PrepBreakdownEntry[] = [];
  const stationTotals = new Map<string, number>();

  for (const it of list) {
    const itemId = String(it.itemId || '').trim();
    const itemName = String(it.name || 'Item').trim();
    const variantLabel = String(it.variantLabel || it.variantName || '').trim();
    const qty = Math.max(1, Number(it.quantity) || 1);

    const byId = itemId ? map[itemId] : undefined;
    const byName = !byId
      ? map[itemName.toLowerCase()] || map[itemName]
      : undefined;
    const cfgEntry = byId || byName;

    let baseMins = cfg.prepDefaultMinutes;
    let source: PrepBreakdownEntry['source'] = 'default';
    if (cfgEntry) {
      if (variantLabel && cfgEntry.variantPrepMinutes) {
        const exact = cfgEntry.variantPrepMinutes[variantLabel];
        const lowerKey = Object.keys(cfgEntry.variantPrepMinutes).find(
          (k) => k.toLowerCase() === variantLabel.toLowerCase(),
        );
        const variantMins =
          typeof exact === 'number'
            ? exact
            : lowerKey
              ? cfgEntry.variantPrepMinutes[lowerKey]
              : undefined;
        if (typeof variantMins === 'number' && Number.isFinite(variantMins) && variantMins >= 1) {
          baseMins = variantMins;
          source = 'variant';
        } else {
          baseMins = cfgEntry.prepMinutes;
          source = 'item';
        }
      } else {
        baseMins = cfgEntry.prepMinutes;
        source = 'item';
      }
    }

    const station = String(cfgEntry?.station || it.prepStation || it.department || 'main').trim() || 'main';
    // Parallel scaling for multiples of same dish: +2m per extra batch beyond 2 units (never blindly multiplying)
    const batchExtra = qty > 2 ? Math.min(12, Math.floor((qty - 1) / 2) * 2) : 0;
    const effective = Math.min(cfg.prepMaxMinutes, baseMins + batchExtra);

    const prevStation = stationTotals.get(station) || 0;
    if (strategy === 'station_batch') {
      // Same-station items partially queue (+30% of secondary item time)
      stationTotals.set(
        station,
        prevStation === 0
          ? effective
          : Math.min(cfg.prepMaxMinutes, Math.max(prevStation, effective) + Math.round(Math.min(prevStation, effective) * 0.25)),
      );
    } else if (strategy === 'sequential_buffer') {
      stationTotals.set(
        station,
        prevStation === 0 ? effective : Math.min(cfg.prepMaxMinutes + 15, prevStation + Math.max(2, Math.round(effective * 0.35))),
      );
    } else {
      // parallel_max: longest single item governs completion time
      stationTotals.set(station, Math.max(prevStation, effective));
    }

    breakdown.push({
      itemId: itemId || itemName.toLowerCase(),
      name: itemName,
      ...(variantLabel ? { variantLabel } : {}),
      station,
      quantity: qty,
      basePrepMinutes: baseMins,
      source,
    });
  }

  const stationMinutes: Record<string, number> = {};
  let maxStation = 0;
  for (const [st, mins] of stationTotals.entries()) {
    stationMinutes[st] = mins;
    if (mins > maxStation) maxStation = mins;
  }

  const clamped = Math.max(1, Math.min(cfg.prepMaxMinutes + 30, Math.round(maxStation || cfg.prepDefaultMinutes)));
  return { durationMinutes: clamped, strategy, stationMinutes, breakdown };
}

export function resolveOrderPrepTargetMinutes(
  order: {
    prepTargetMinutes?: unknown;
    prep_target_minutes?: unknown;
    prepExtendedMinutes?: unknown;
    prep_extended_minutes?: unknown;
    items?: Array<{
      itemId?: string;
      name?: string;
      variantLabel?: string;
      variantName?: string;
      quantity?: number;
      prepStation?: string;
      department?: string;
    }>;
  },
  config: AutomationSettingsConfig,
): number {
  const explicit = Number(order.prepTargetMinutes ?? order.prep_target_minutes);
  const base =
    Number.isFinite(explicit) && explicit >= 1
      ? Math.round(explicit)
      : calculateOrderPrepDurationMinutes({ items: order.items, config }).durationMinutes;
  const extended = Math.max(0, Math.round(Number(order.prepExtendedMinutes ?? order.prep_extended_minutes) || 0));
  return Math.max(1, Math.min(config.prepMaxMinutes + 60, base + extended));
}

export function computeAcceptanceCountdown(params: {
  createdAt?: string | null;
  acceptanceDueAt?: string | null;
  nowMs?: number;
  config?: AutomationSettingsConfig;
}): {
  mode: 'auto' | 'manual';
  targetSeconds: number;
  remainingSeconds: number;
  isDue: boolean;
  dueAtIso: string | null;
} {
  const cfg = params.config || DEFAULT_AUTOMATION_SETTINGS;
  const nowMs = params.nowMs ?? Date.now();
  if (
    cfg.autoAcceptMode === 'manual' ||
    !cfg.autoAcceptEnabled ||
    cfg.autoAcceptSeconds <= 0 ||
    cfg.automationPaused ||
    cfg.emergencyStopAutomation
  ) {
    return {
      mode: 'manual',
      targetSeconds: 0,
      remainingSeconds: 0,
      isDue: false,
      dueAtIso: null,
    };
  }
  const targetSeconds = Math.max(5, Math.min(600, Math.round(cfg.autoAcceptSeconds)));
  const dueMs = params.acceptanceDueAt
    ? Date.parse(params.acceptanceDueAt)
    : params.createdAt
      ? Date.parse(params.createdAt) + targetSeconds * 1000
      : NaN;
  if (!Number.isFinite(dueMs)) {
    return {
      mode: 'auto',
      targetSeconds,
      remainingSeconds: targetSeconds,
      isDue: false,
      dueAtIso: null,
    };
  }
  const remainingSeconds = Math.max(0, Math.ceil((dueMs - nowMs) / 1000));
  return {
    mode: 'auto',
    targetSeconds,
    remainingSeconds,
    isDue: nowMs >= dueMs,
    dueAtIso: new Date(dueMs).toISOString(),
  };
}

export function isEligibleForAutoAccept(params: {
  status: string;
  operationalMode: OperationalMode;
  createdAt?: string | null;
  acceptanceDueAt?: string | null;
  kitchenHold?: boolean;
  paymentAllowed: boolean;
  nowMs?: number;
  config?: AutomationSettingsConfig;
}): { eligible: boolean; reason: string; remainingSeconds: number } {
  const cfg = params.config || DEFAULT_AUTOMATION_SETTINGS;
  if (params.operationalMode !== 'ONLINE_AUTOMATED') {
    return { eligible: false, reason: 'LOCAL_HUMAN_ORDER', remainingSeconds: 0 };
  }
  if (cfg.emergencyStopAutomation) {
    return { eligible: false, reason: 'EMERGENCY_STOP', remainingSeconds: 0 };
  }
  if (cfg.automationPaused) {
    return { eligible: false, reason: 'AUTOMATION_PAUSED', remainingSeconds: 0 };
  }
  if (cfg.autoAcceptMode === 'manual' || !cfg.autoAcceptEnabled) {
    return { eligible: false, reason: 'MANUAL_MODE', remainingSeconds: 0 };
  }
  const st = String(params.status || '').trim().toLowerCase();
  if (st !== 'new' && st !== 'pending') {
    return { eligible: false, reason: 'ALREADY_HANDLED_OR_CANCELLED', remainingSeconds: 0 };
  }
  if (params.kitchenHold) {
    return { eligible: false, reason: 'ORDER_ON_HOLD', remainingSeconds: 0 };
  }
  if (!params.paymentAllowed) {
    return { eligible: false, reason: 'PAYMENT_GATE_BLOCKED', remainingSeconds: 0 };
  }
  const countdown = computeAcceptanceCountdown({
    createdAt: params.createdAt,
    acceptanceDueAt: params.acceptanceDueAt,
    nowMs: params.nowMs,
    config: cfg,
  });
  if (!countdown.isDue) {
    return {
      eligible: false,
      reason: 'COUNTDOWN_RUNNING',
      remainingSeconds: countdown.remainingSeconds,
    };
  }
  return { eligible: true, reason: 'COUNTDOWN_EXPIRED', remainingSeconds: 0 };
}

export function computePrepRemainingSeconds(params: {
  prepStartedAt?: string | null;
  prepDueAt?: string | null;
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
  const dueMs = params.prepDueAt ? Date.parse(params.prepDueAt) : NaN;
  const targetMinutes =
    Math.max(1, Math.round(Number(params.prepTargetMinutes) || cfg.prepDefaultMinutes)) +
    Math.max(0, Math.round(Number(params.prepExtendedMinutes) || 0));
  const targetSeconds = targetMinutes * 60;
  if (Number.isFinite(dueMs)) {
    const remainingSeconds = Math.max(0, Math.ceil((dueMs - nowMs) / 1000));
    const elapsedSeconds = Number.isFinite(startedMs)
      ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
      : Math.max(0, targetSeconds - remainingSeconds);
    const maxSeconds = Math.max(targetSeconds, cfg.prepMaxMinutes * 60);
    return {
      elapsedSeconds,
      targetSeconds,
      remainingSeconds,
      isElapsed: nowMs >= dueMs,
      isOverdue: elapsedSeconds > maxSeconds,
    };
  }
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
  prepDueAt?: string | null;
  prepTargetMinutes?: number;
  prepExtendedMinutes?: number;
  hasBlockingException?: boolean;
  kitchenHold?: boolean;
  printFailed?: boolean;
  autoReadyEnabled: boolean;
  automationPaused?: boolean;
  emergencyStopAutomation: boolean;
  nowMs?: number;
  config?: AutomationSettingsConfig;
}): boolean {
  if (params.operationalMode !== 'ONLINE_AUTOMATED') return false;
  if (!params.autoReadyEnabled || params.automationPaused || params.emergencyStopAutomation) return false;
  if (params.hasBlockingException || params.kitchenHold || params.printFailed) return false;
  const st = String(params.status || '').trim().toLowerCase();
  // Only orders actively in PREPARING (after confirmed RawBT print) auto-advance to READY
  if (st !== 'preparing') return false;
  const timer = computePrepRemainingSeconds({
    prepStartedAt: params.prepStartedAt,
    prepDueAt: params.prepDueAt,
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
  distanceWeight?: number;
}): EligibleRiderCandidate[] {
  const maxActive = Math.max(1, Math.min(5, Number(params.maxActiveOrdersPerRider) || 1));
  const distanceWeight = Math.max(0.1, Math.min(10, Number(params.distanceWeight) || 1));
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
    // 2. Shortest travel distance when GPS is granted (weighted)
    // 3. Fair round-robin by oldest lastAssignedAt + lowest totalDeliveries
    const distPenalty = distanceKm !== null ? distanceKm * 10 * distanceWeight : 50 * distanceWeight;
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

  // Score hi tartib hai: active bojh, phir totalDeliveries aur distance ka
  // mila jula hisaab. Pehle sort distance ko round-robin se pehle rakh kar
  // score ko nazarandaz karta tha, is liye qareeb wala rider har dafa jeet
  // jata tha aur purana intezar wala rider peeche reh jata tha.
  return eligible.sort((a, b) => {
    if (a.activeAssignmentsCount !== b.activeAssignmentsCount) {
      return a.activeAssignmentsCount - b.activeAssignmentsCount;
    }
    if (a.score !== b.score) {
      return a.score - b.score;
    }
    if (a.lastAssignedAtMs !== b.lastAssignedAtMs) {
      return a.lastAssignedAtMs - b.lastAssignedAtMs;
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
