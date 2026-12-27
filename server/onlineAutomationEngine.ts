import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  calculateOrderPrepDurationMinutes,
  computeAcceptanceCountdown,
  computePrepRemainingSeconds,
  deriveAutomationPipelineState,
  evaluatePaymentGateForAutomation,
  isDigitalPaymentMethod,
  isEligibleForAutoAccept,
  isReadyForAutoReadyTransition,
  rankEligibleRidersForOrder,
  resolveOperationalMode,
  resolveOrderPrepTargetMinutes,
  sanitizeAutomationSettings,
  type AutomationExceptionType,
  type AutomationSettingsConfig,
} from '../src/lib/onlineAutomation.ts';
import {
  findSupabaseOrderRow,
  getSupabaseAdmin,
  listSupabaseOrdersForUi,
  mapSupabaseOrderToUiRecord,
  upsertSupabaseOrderFromUiRecord,
  upsertSupabasePrintJobFromUi,
} from './supabaseAdmin.ts';

export interface AutomationLogEntry {
  id: string;
  orderId?: string | null;
  orderNumber?: string | null;
  operationalMode: 'ONLINE_AUTOMATED' | 'LOCAL_HUMAN';
  eventType: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  exceptionCode?: string | null;
  message: string;
  details?: Record<string, unknown>;
  actorUid?: string | null;
  createdAt: string;
}

export interface AutomationRiderRecord {
  id: string;
  name: string;
  phone?: string;
  status: string;
  isOnline: boolean;
  lastLat?: number | null;
  lastLng?: number | null;
  deliveryZones: string[];
  totalDeliveries: number;
  lastAssignedAt?: string;
  lastSeenAt?: string;
}

export interface AutomationCycleSummary {
  ok: boolean;
  ranAt: string;
  reason: string;
  migration0005Ready: boolean;
  autoAccepted: number;
  kotQueued: number;
  autoReady: number;
  ridersAssigned: number;
  riderRetriesDeferred: number;
  exceptionsActive: number;
  skippedLocalOrders: number;
}

const MEMORY_LOG_LIMIT = 150;
const inMemoryLogs: AutomationLogEntry[] = [];
let inMemorySettingsCache: AutomationSettingsConfig = { ...DEFAULT_AUTOMATION_SETTINGS };
let cycleRunningPromise: Promise<AutomationCycleSummary> | null = null;
let lastCycleSummary: AutomationCycleSummary | null = null;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;

function pushInMemoryLog(entry: AutomationLogEntry): void {
  inMemoryLogs.unshift(entry);
  if (inMemoryLogs.length > MEMORY_LOG_LIMIT) {
    inMemoryLogs.length = MEMORY_LOG_LIMIT;
  }
}

function isMissingRelationError(err: unknown): boolean {
  const msg =
    err && typeof err === 'object'
      ? `${(err as { code?: unknown }).code || ''} ${(err as { message?: unknown }).message || ''}`
      : String(err || '');
  return /42P01|42703|PGRST204|PGRST205|does not exist|schema cache/i.test(msg);
}

export async function recordAutomationLog(params: {
  orderId?: string | null;
  supabaseOrderUuid?: string | null;
  orderNumber?: string | null;
  operationalMode?: 'ONLINE_AUTOMATED' | 'LOCAL_HUMAN';
  eventType: string;
  severity?: 'info' | 'success' | 'warning' | 'error';
  exceptionCode?: AutomationExceptionType | string | null;
  message: string;
  details?: Record<string, unknown>;
  actorUid?: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const entry: AutomationLogEntry = {
    id: crypto.randomUUID(),
    orderId: params.orderId || null,
    orderNumber: params.orderNumber || null,
    operationalMode: params.operationalMode || 'ONLINE_AUTOMATED',
    eventType: params.eventType,
    severity: params.severity || 'info',
    exceptionCode: params.exceptionCode || null,
    message: params.message,
    details: params.details || {},
    actorUid: params.actorUid || 'online-automation-ai',
    createdAt: nowIso,
  };
  pushInMemoryLog(entry);

  const sb = getSupabaseAdmin();
  if (!sb) return;

  try {
    let resolvedUuid = params.supabaseOrderUuid || null;
    if (!resolvedUuid && params.orderId) {
      const row = await findSupabaseOrderRow(params.orderId).catch(() => null);
      if (row?.id) resolvedUuid = String(row.id);
    }
    const { error } = await sb.from('automation_logs').insert({
      order_id: resolvedUuid,
      order_number: params.orderNumber || null,
      operational_mode: entry.operationalMode,
      event_type: entry.eventType,
      severity: entry.severity,
      exception_code: entry.exceptionCode,
      message: entry.message,
      details: entry.details,
      actor_uid: entry.actorUid,
    });
    if (error && isMissingRelationError(error)) {
      await sb.from('activity_logs').insert({
        actor_firebase_uid: entry.actorUid,
        actor_role: 'ai_automation',
        action: entry.eventType.slice(0, 80),
        entity_type: 'orders',
        entity_id: String(resolvedUuid || params.orderId || 'automation'),
        details: {
          orderNumber: entry.orderNumber,
          operationalMode: entry.operationalMode,
          severity: entry.severity,
          exceptionCode: entry.exceptionCode,
          message: entry.message,
          ...(entry.details || {}),
        },
      });
    }
  } catch {
    // Audit logging never aborts operational execution
  }
}

export async function getAutomationSettings(): Promise<{
  settings: AutomationSettingsConfig;
  migration0005Ready: boolean;
}> {
  const sb = getSupabaseAdmin();
  if (!sb) {
    return { settings: { ...inMemorySettingsCache }, migration0005Ready: false };
  }

  try {
    const { data, error } = await sb
      .from('automation_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      const normalized = sanitizeAutomationSettings(data as Record<string, unknown>);
      inMemorySettingsCache = normalized;
      return { settings: normalized, migration0005Ready: true };
    }
    if (error && !isMissingRelationError(error)) {
      return { settings: { ...inMemorySettingsCache }, migration0005Ready: true };
    }
  } catch {
    // Fall back to restaurant_settings.settings_json
  }

  // Fallback before migration 0005 is run on live Supabase: read restaurant_settings.settings_json.automation
  try {
    const { data: rsData } = await sb
      .from('restaurant_settings')
      .select('settings_json, prep_target_minutes')
      .eq('id', 'default')
      .maybeSingle();
    if (rsData) {
      const sj =
        rsData.settings_json && typeof rsData.settings_json === 'object'
          ? (rsData.settings_json as Record<string, unknown>)
          : {};
      const autoRaw =
        sj.automation && typeof sj.automation === 'object'
          ? (sj.automation as Record<string, unknown>)
          : {};
      const normalized = sanitizeAutomationSettings({
        ...autoRaw,
        prepDefaultMinutes: autoRaw.prepDefaultMinutes ?? rsData.prep_target_minutes ?? 20,
      });
      inMemorySettingsCache = normalized;
      return { settings: normalized, migration0005Ready: false };
    }
  } catch {
    // ignore
  }

  return { settings: { ...inMemorySettingsCache }, migration0005Ready: false };
}

export async function updateAutomationSettings(
  patch: Partial<AutomationSettingsConfig>,
  actorUid: string,
): Promise<{ settings: AutomationSettingsConfig; migration0005Ready: boolean }> {
  const current = await getAutomationSettings();
  const next = sanitizeAutomationSettings({
    ...current.settings,
    ...patch,
    updatedAt: new Date().toISOString(),
    updatedByUid: actorUid,
  });
  inMemorySettingsCache = next;

  const sb = getSupabaseAdmin();
  if (!sb) {
    return { settings: next, migration0005Ready: false };
  }

  let migReady = current.migration0005Ready;
  const base0005Settings = {
    id: 'default',
    customer_ai_enabled: next.customerAiEnabled,
    counter_ai_enabled: next.counterAiEnabled,
    auto_accept_enabled: next.autoAcceptEnabled,
    max_accept_minutes: next.maxAcceptMinutes,
    auto_kitchen_print_enabled: next.autoKitchenPrintEnabled,
    require_cod_verification: next.requireCodVerification,
    prep_min_minutes: next.prepMinMinutes,
    prep_default_minutes: next.prepDefaultMinutes,
    prep_max_minutes: next.prepMaxMinutes,
    auto_ready_enabled: next.autoReadyEnabled,
    rider_ai_enabled: next.riderAiEnabled,
    auto_rider_assign_enabled: next.autoRiderAssignEnabled,
    rider_retry_interval_seconds: next.riderRetryIntervalSeconds,
    rider_max_active_orders: next.riderMaxActiveOrders,
    emergency_stop_automation: next.emergencyStopAutomation,
    restaurant_lat: next.restaurantLat ?? 31.5204,
    restaurant_lng: next.restaurantLng ?? 74.3587,
    updated_by_uid: actorUid,
  };
  const extended0007Settings = {
    ...base0005Settings,
    auto_accept_seconds: next.autoAcceptSeconds,
    auto_accept_mode: next.autoAcceptMode,
    silent_print_enabled: next.silentPrintEnabled,
    prep_schedule_strategy: next.prepScheduleStrategy,
    kitchen_stations_config: {},
    menu_item_prep_times: next.menuItemPrepTimes || {},
    rider_distance_weight: next.riderDistanceWeight,
    automation_paused: next.automationPaused,
  };
  try {
    let { error } = await sb
      .from('automation_settings')
      .upsert(extended0007Settings, { onConflict: 'id' });
    if (error && isMissingRelationError(error)) {
      const retry0005 = await sb
        .from('automation_settings')
        .upsert(base0005Settings, { onConflict: 'id' });
      error = retry0005.error;
    }
    if (!error) {
      migReady = true;
    } else if (!isMissingRelationError(error)) {
      throw error;
    } else {
      migReady = false;
    }
  } catch (err) {
    if (!isMissingRelationError(err)) {
      throw err;
    }
    migReady = false;
  }

  // Always mirror into restaurant_settings.settings_json.automation for backwards resilience
  try {
    const { data: existingRs } = await sb
      .from('restaurant_settings')
      .select('settings_json')
      .eq('id', 'default')
      .maybeSingle();
    const prevJson =
      existingRs?.settings_json && typeof existingRs.settings_json === 'object'
        ? (existingRs.settings_json as Record<string, unknown>)
        : {};
    await sb
      .from('restaurant_settings')
      .upsert(
        {
          id: 'default',
          prep_target_minutes: next.prepDefaultMinutes,
          settings_json: {
            ...prevJson,
            automation: next,
          },
          updated_by_uid: actorUid,
        },
        { onConflict: 'id' },
      );
  } catch {
    // non-fatal
  }

  await recordAutomationLog({
    eventType: 'AUTOMATION_SETTINGS_UPDATED',
    severity: next.emergencyStopAutomation ? 'warning' : 'info',
    message: next.emergencyStopAutomation
      ? 'Super Admin activated Emergency Stop for Online Order Automation.'
      : 'Super Admin updated Online Order Automation settings.',
    details: next as unknown as Record<string, unknown>,
    actorUid,
  });

  return { settings: next, migration0005Ready: migReady };
}

export async function syncRiderAvailabilityToSupabase(params: {
  riderUid: string;
  riderName?: string | null;
  riderPhone?: string | null;
  status?: string;
  isOnline: boolean;
  lastLat?: number | null;
  lastLng?: number | null;
  deliveryZones?: string[];
}): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb || !params.riderUid) return;
  const nowIso = new Date().toISOString();

  try {
    await sb.from('profiles').upsert(
      {
        firebase_uid: params.riderUid,
        display_name: (params.riderName || 'Rider').slice(0, 120),
        phone: params.riderPhone ? params.riderPhone.slice(0, 40) : null,
        is_active: true,
        metadata: {
          riderAvailability: {
            isOnline: params.isOnline,
            status: params.status || 'approved',
            lastLat: params.lastLat ?? null,
            lastLng: params.lastLng ?? null,
            deliveryZones: params.deliveryZones || [],
            lastSeenAt: nowIso,
          },
        },
      },
      { onConflict: 'firebase_uid' },
    );

    const { error } = await sb.from('rider_availability').upsert(
      {
        firebase_uid: params.riderUid,
        rider_name: (params.riderName || 'Rider').slice(0, 120),
        rider_phone: params.riderPhone ? params.riderPhone.slice(0, 40) : null,
        status: ['pending', 'approved', 'suspended', 'revoked'].includes(String(params.status || ''))
          ? String(params.status)
          : 'approved',
        is_online: Boolean(params.isOnline),
        last_lat: typeof params.lastLat === 'number' && Number.isFinite(params.lastLat) ? params.lastLat : null,
        last_lng: typeof params.lastLng === 'number' && Number.isFinite(params.lastLng) ? params.lastLng : null,
        delivery_zones: Array.isArray(params.deliveryZones) ? params.deliveryZones : [],
        last_seen_at: nowIso,
      },
      { onConflict: 'firebase_uid' },
    );
    if (error && !isMissingRelationError(error)) {
      console.warn('rider_availability upsert warning:', error.message);
    }
  } catch {
    // non-fatal
  }
}

export async function listLiveRidersForAutomation(
  adminDb?: Firestore | null,
): Promise<AutomationRiderRecord[]> {
  const map = new Map<string, AutomationRiderRecord>();
  const sb = getSupabaseAdmin();

  if (sb) {
    try {
      const { data: raRows, error } = await sb.from('rider_availability').select('*');
      if (!error && Array.isArray(raRows)) {
        for (const r of raRows as Array<Record<string, unknown>>) {
          const id = String(r.firebase_uid || '').trim();
          if (!id) continue;
          map.set(id, {
            id,
            name: String(r.rider_name || 'Rider'),
            phone: r.rider_phone ? String(r.rider_phone) : undefined,
            status: String(r.status || 'approved'),
            isOnline: Boolean(r.is_online),
            lastLat: typeof r.last_lat === 'number' ? r.last_lat : r.last_lat ? Number(r.last_lat) : null,
            lastLng: typeof r.last_lng === 'number' ? r.last_lng : r.last_lng ? Number(r.last_lng) : null,
            deliveryZones: Array.isArray(r.delivery_zones) ? r.delivery_zones.map(String) : [],
            totalDeliveries: Number(r.total_deliveries || 0),
            lastAssignedAt: r.last_assigned_at ? String(r.last_assigned_at) : undefined,
            lastSeenAt: r.last_seen_at ? String(r.last_seen_at) : undefined,
          });
        }
      }
    } catch {
      // ignore if table missing before 0005
    }

    // Also pull riders from staff_roles + profiles fallback
    try {
      const { data: roleRows } = await sb
        .from('staff_roles')
        .select('firebase_uid, status')
        .eq('role', 'rider')
        .eq('status', 'approved');
      if (Array.isArray(roleRows) && roleRows.length > 0) {
        const uids = roleRows.map((x) => String(x.firebase_uid));
        const { data: profRows } = await sb
          .from('profiles')
          .select('firebase_uid, display_name, phone, metadata')
          .in('firebase_uid', uids);
        for (const p of (profRows || []) as Array<Record<string, unknown>>) {
          const uid = String(p.firebase_uid || '');
          if (!uid || map.has(uid)) continue;
          const meta = p.metadata && typeof p.metadata === 'object' ? (p.metadata as Record<string, unknown>) : {};
          const avail =
            meta.riderAvailability && typeof meta.riderAvailability === 'object'
              ? (meta.riderAvailability as Record<string, unknown>)
              : {};
          map.set(uid, {
            id: uid,
            name: String(p.display_name || 'Rider'),
            phone: p.phone ? String(p.phone) : undefined,
            status: String(avail.status || 'approved'),
            isOnline: Boolean(avail.isOnline),
            lastLat: typeof avail.lastLat === 'number' ? avail.lastLat : null,
            lastLng: typeof avail.lastLng === 'number' ? avail.lastLng : null,
            deliveryZones: Array.isArray(avail.deliveryZones) ? avail.deliveryZones.map(String) : [],
            totalDeliveries: Number(avail.totalDeliveries || 0),
            lastAssignedAt: typeof avail.lastAssignedAt === 'string' ? avail.lastAssignedAt : undefined,
            lastSeenAt: typeof avail.lastSeenAt === 'string' ? avail.lastSeenAt : undefined,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  // Merge live Firestore riders if Admin SDK is available
  if (adminDb) {
    try {
      const snap = await adminDb.collection('riders').get();
      for (const doc of snap.docs) {
        const d = (doc.data() || {}) as Record<string, unknown>;
        const id = String(d.uid || doc.id).trim();
        if (!id) continue;
        const existing = map.get(id);
        map.set(id, {
          id,
          name: String(d.name || existing?.name || 'Rider'),
          phone: typeof d.phone === 'string' && d.phone ? d.phone : existing?.phone,
          status: String(d.status || existing?.status || 'pending'),
          isOnline: typeof d.isOnline === 'boolean' ? d.isOnline : Boolean(existing?.isOnline),
          lastLat: typeof d.lastLat === 'number' ? d.lastLat : existing?.lastLat ?? null,
          lastLng: typeof d.lastLng === 'number' ? d.lastLng : existing?.lastLng ?? null,
          deliveryZones: Array.isArray(d.deliveryZones)
            ? d.deliveryZones.map(String)
            : existing?.deliveryZones || [],
          totalDeliveries:
            typeof d.totalDeliveries === 'number' ? d.totalDeliveries : existing?.totalDeliveries || 0,
          lastAssignedAt:
            typeof d.lastAssignedAt === 'string' ? d.lastAssignedAt : existing?.lastAssignedAt,
          lastSeenAt: typeof d.lastSeenAt === 'string' ? d.lastSeenAt : existing?.lastSeenAt,
        });
      }
    } catch {
      // Firestore Admin unavailable or quota reached
    }
  }

  return Array.from(map.values());
}

async function emitSupabaseNotification(params: {
  targetPortal: 'customer' | 'counter' | 'waiter' | 'rider' | 'admin' | 'kitchen';
  targetUid?: string | null;
  orderId?: string | null;
  eventType?: string;
  title: string;
  body: string;
  deliveryMode?: 'in_app' | 'fcm_push' | 'realtime_fallback';
  status?: 'pending' | 'sent' | 'failed';
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    let orderUuid: string | null = null;
    if (params.orderId) {
      const row = await findSupabaseOrderRow(params.orderId).catch(() => null);
      if (row?.id) orderUuid = String(row.id);
    }
    const eventType =
      params.eventType ||
      (typeof params.metadata?.event === 'string' && params.metadata.event.trim()
        ? params.metadata.event.trim()
        : 'automation_update');
    const safePortal =
      params.targetPortal === 'kitchen' ? 'counter' : params.targetPortal;
    const payload = {
      target_portal: safePortal,
      target_firebase_uid: params.targetUid || null,
      order_id: orderUuid,
      type: eventType.slice(0, 80),
      event_type: eventType.slice(0, 80),
      title: params.title.slice(0, 140),
      message: params.body.slice(0, 300),
      body: params.body.slice(0, 300),
      is_read: false,
      metadata: {
        ...(params.metadata || {}),
        deliveryMode: params.deliveryMode || 'realtime_fallback',
        requestedPortal: params.targetPortal,
      },
    };
    const { error } = await sb.from('notifications').insert(payload);
    if (error && /notifications_target_portal_check/i.test(error.message || '')) {
      await sb.from('notifications').insert({ ...payload, target_portal: 'counter' });
    }
  } catch {
    // non-fatal — notification failures must never block order processing
  }
}

export async function runOnlineAutomationCycle(options?: {
  reason?: string;
  orderId?: string;
  adminDb?: Firestore | null;
  verifyPaymentProofFn?: (order: Record<string, unknown>) => Promise<{
    verified: boolean;
    transactionId?: string;
    summary?: string;
  } | null>;
}): Promise<AutomationCycleSummary> {
  if (cycleRunningPromise) {
    return cycleRunningPromise;
  }

  const run = async (): Promise<AutomationCycleSummary> => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const reason = options?.reason || 'scheduled_tick';
    const { settings, migration0005Ready } = await getAutomationSettings();

    const summary: AutomationCycleSummary = {
      ok: true,
      ranAt: nowIso,
      reason,
      migration0005Ready,
      autoAccepted: 0,
      kotQueued: 0,
      autoReady: 0,
      ridersAssigned: 0,
      riderRetriesDeferred: 0,
      exceptionsActive: 0,
      skippedLocalOrders: 0,
    };

    const sb = getSupabaseAdmin();
    if (!sb) {
      lastCycleSummary = summary;
      return summary;
    }

    try {
      const allOrders = await listSupabaseOrdersForUi({ limit: 150 });
      const activeOrders = options?.orderId
        ? allOrders.filter((o) => o.id === options.orderId || o.supabaseId === options.orderId)
        : allOrders;

      // Load active rider assignments & print jobs to make idempotent, non-duplicating decisions
      const [{ data: activeAssignRows }, { data: recentPrintRows }, liveRiders] = await Promise.all([
        sb
          .from('rider_assignments')
          .select('id, order_id, rider_firebase_uid, status')
          .in('status', ['assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer']),
        sb
          .from('print_jobs')
          .select('idempotency_key, order_id, job_type, status')
          .order('created_at', { ascending: false })
          .limit(120),
        listLiveRidersForAutomation(options?.adminDb),
      ]);

      const activeAssignments = (activeAssignRows || []).map((a) => ({
        id: String(a.id),
        orderId: String(a.order_id),
        riderId: String(a.rider_firebase_uid || ''),
        status: String(a.status || 'assigned'),
      }));

      const printJobsByOrderUuid = new Map<string, Array<{ key: string; jobType: string; status: string }>>();
      for (const pj of (recentPrintRows || []) as Array<Record<string, unknown>>) {
        const oid = String(pj.order_id || '');
        if (!oid) continue;
        const arr = printJobsByOrderUuid.get(oid) || [];
        arr.push({
          key: String(pj.idempotency_key || ''),
          jobType: String(pj.job_type || ''),
          status: String(pj.status || ''),
        });
        printJobsByOrderUuid.set(oid, arr);
      }

      for (const order of activeOrders) {
        const orderId = String(order.id || '');
        const orderUuid = String(order.supabaseId || '');
        const orderNumber = String(order.orderNumber || orderId);
        const status = String(order.status || 'new').toLowerCase();

        // STRICT PART 2 ISOLATION: NEVER touch local walk-in, dine-in, waiter, or tabled orders
        const opMode = resolveOperationalMode({
          operationalMode: order.operationalMode,
          orderSource: order.orderSource ?? order.channel,
          channel: order.channel,
          orderType: order.orderType,
          tableId: order.tableId,
        });

        if (opMode === 'LOCAL_HUMAN') {
          summary.skippedLocalOrders += 1;
          continue;
        }

        if (['completed', 'delivered', 'cancelled'].includes(status)) {
          continue;
        }

        if (order.automationException) {
          summary.exceptionsActive += 1;
        }

        // If Emergency Stop or Counter AI disabled, skip automated state transitions
        if (settings.emergencyStopAutomation || !settings.counterAiEnabled) {
          continue;
        }

        const orderPrints = printJobsByOrderUuid.get(orderUuid) || [];
        const kotFailed = orderPrints.some(
          (p) => (p.jobType === 'kitchen_ticket' || p.jobType === 'kitchen_addon') && p.status === 'failed',
        );

        // -------------------------------------------------------------------
        // STAGE A: NEW ONLINE ORDER -> PAYMENT GATE -> AUTO ACCEPT & PREPARE
        // -------------------------------------------------------------------
        if (status === 'new' || status === 'pending') {
          // Run AI Vision screenshot check automatically if screenshot attached & digital payment unverified
          if (
            isDigitalPaymentMethod(order.paymentMethod) &&
            order.paymentStatus !== 'paid' &&
            order.paymentVerificationStatus !== 'verified' &&
            order.paymentVerificationStatus !== 'rejected' &&
            typeof order.paymentProofDataUrl === 'string' &&
            order.paymentProofDataUrl.startsWith('data:image/') &&
            !order.aiPaymentAutoCheckedAt &&
            options?.verifyPaymentProofFn
          ) {
            try {
              const verdict = await options.verifyPaymentProofFn(order);
              if (verdict) {
                const patch: Record<string, unknown> = {
                  aiPaymentAutoCheckedAt: nowIso,
                  updatedAt: nowIso,
                  updatedBy: 'online-automation-ai',
                };
                if (verdict.verified) {
                  patch.paymentStatus = 'paid';
                  patch.paymentVerificationStatus = 'verified';
                  patch.paidPkr = Number(order.totalPkr || 0);
                  patch.automationException = null;
                  if (verdict.transactionId) patch.transactionId = verdict.transactionId;
                  order.paymentStatus = 'paid';
                  order.paymentVerificationStatus = 'verified';
                  order.automationException = undefined;
                } else {
                  patch.automationException = 'PAYMENT_VERIFICATION_FAILED';
                  order.automationException = 'PAYMENT_VERIFICATION_FAILED';
                  await recordAutomationLog({
                    orderId,
                    supabaseOrderUuid: orderUuid,
                    orderNumber,
                    eventType: 'PAYMENT_VERIFICATION_HOLD',
                    severity: 'warning',
                    exceptionCode: 'PAYMENT_VERIFICATION_FAILED',
                    message: `Order #${orderNumber} held for manual payment check: ${verdict.summary || 'unclear screenshot'}.`,
                  });
                }
                await upsertSupabaseOrderFromUiRecord(orderId, patch);
              }
            } catch {
              // Non-fatal: hold safely for human check
            }
          }

          if (settings.automationPaused || settings.emergencyStopAutomation) continue;

          const gate = evaluatePaymentGateForAutomation(
            {
              paymentMethod: order.paymentMethod,
              paymentStatus: order.paymentStatus,
              paymentVerificationStatus: order.paymentVerificationStatus,
            },
            settings,
          );

          if (!gate.allowedToAutoAccept) {
            if (gate.exceptionType && order.automationException !== gate.exceptionType) {
              await upsertSupabaseOrderFromUiRecord(orderId, {
                automationException: gate.exceptionType,
                automationState: 'PENDING_PAYMENT_VERIFY',
                updatedAt: nowIso,
              });
              await recordAutomationLog({
                orderId,
                supabaseOrderUuid: orderUuid,
                orderNumber,
                eventType: 'PAYMENT_GATE_BLOCKED',
                severity: 'warning',
                exceptionCode: gate.exceptionType,
                message: `Order #${orderNumber}: ${gate.reason}`,
              });
            } else if (!order.automationException && order.automationState !== 'PENDING_PAYMENT_VERIFY') {
              await upsertSupabaseOrderFromUiRecord(orderId, {
                automationState: 'PENDING_PAYMENT_VERIFY',
                updatedAt: nowIso,
              });
            }
            continue;
          }

          // Compute durable acceptance_due_at if missing so countdown survives page reloads & server restarts
          const countdown = computeAcceptanceCountdown({
            createdAt: typeof order.createdAt === 'string' ? order.createdAt : nowIso,
            acceptanceDueAt: typeof order.acceptanceDueAt === 'string' ? order.acceptanceDueAt : null,
            nowMs,
            config: settings,
          });
          if (!order.acceptanceDueAt && countdown.dueAtIso) {
            await upsertSupabaseOrderFromUiRecord(orderId, {
              acceptanceDueAt: countdown.dueAtIso,
              updatedAt: nowIso,
            });
            order.acceptanceDueAt = countdown.dueAtIso;
          }

          const acceptCheck = isEligibleForAutoAccept({
            status,
            operationalMode: opMode,
            createdAt: typeof order.createdAt === 'string' ? order.createdAt : nowIso,
            acceptanceDueAt: typeof order.acceptanceDueAt === 'string' ? order.acceptanceDueAt : countdown.dueAtIso,
            kitchenHold: Boolean(order.kitchenHold),
            paymentAllowed: gate.allowedToAutoAccept,
            nowMs,
            config: settings,
          });
          if (!acceptCheck.eligible) {
            continue;
          }

          const prepCalc = calculateOrderPrepDurationMinutes({
            items: Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [],
            config: settings,
          });
          const prepTargetMinutes = Math.max(
            1,
            Number(order.prepTargetMinutes) || prepCalc.durationMinutes,
          );

          // Atomic acceptance guard prevents simultaneous manual + auto acceptance & blocks cancelled orders
          let acceptConfirmed = false;
          if (orderUuid) {
            try {
              const { data: rpcRes, error: rpcErr } = await sb.rpc('accept_order_atomic', {
                p_order_id: orderUuid,
                p_acceptance_mode: 'auto',
                p_actor_uid: 'online-automation-ai',
                p_actor_role: 'system',
                p_prep_target_minutes: prepTargetMinutes,
                p_prep_breakdown: prepCalc.breakdown,
              });
              if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
                const resObj = rpcRes as { ok?: boolean; already_accepted?: boolean };
                acceptConfirmed = Boolean(resObj.ok && !resObj.already_accepted);
                if (!resObj.ok) continue;
              } else if (rpcErr && isMissingRelationError(rpcErr)) {
                // Safe conditional update fallback when migration 0007 RPC is not yet applied
                const { data: condRows } = await sb
                  .from('orders')
                  .update({
                    status: 'accepted',
                    auto_accepted_at: nowIso,
                    accepted_at: nowIso,
                    automation_state: 'AUTO_ACCEPTED',
                    prep_target_minutes: prepTargetMinutes,
                    updated_by_uid: 'online-automation-ai',
                    updated_at: nowIso,
                  })
                  .eq('id', orderUuid)
                  .in('status', ['pending', 'new', 'NEW'])
                  .select('id');
                acceptConfirmed = Array.isArray(condRows) && condRows.length > 0;
              }
            } catch {
              continue;
            }
          }

          if (!acceptConfirmed) continue;

          // Keep JSONB metadata aligned with new ACCEPTED stage (do NOT skip straight to preparing!)
          await upsertSupabaseOrderFromUiRecord(orderId, {
            status: 'accepted',
            operationalMode: 'ONLINE_AUTOMATED',
            automationState: 'AUTO_ACCEPTED',
            acceptanceMode: 'auto',
            autoAcceptedAt: nowIso,
            acceptedAt: nowIso,
            acceptedBy: 'online-automation-ai',
            prepTargetMinutes,
            menuPrepBreakdown: prepCalc.breakdown,
            printStatus: 'pending',
            automationException: null,
            updatedBy: 'online-automation-ai',
            updatedAt: nowIso,
          });
          order.status = 'accepted';
          order.acceptanceMode = 'auto';
          order.autoAcceptedAt = nowIso;
          order.prepTargetMinutes = prepTargetMinutes;
          summary.autoAccepted += 1;

          await recordAutomationLog({
            orderId,
            supabaseOrderUuid: orderUuid,
            orderNumber,
            eventType: 'ONLINE_ORDER_AUTO_ACCEPTED',
            severity: 'success',
            message: `Auto-accepted online order #${orderNumber} after ${settings.autoAcceptSeconds}s countdown · Est. prep ${prepTargetMinutes}m (${prepCalc.strategy}). Print order to start preparing.`,
            details: {
              acceptanceMode: 'auto',
              autoAcceptSeconds: settings.autoAcceptSeconds,
              prepTargetMinutes,
              prepStrategy: prepCalc.strategy,
              paymentMethod: order.paymentMethod,
            },
          });

          await Promise.all([
            emitSupabaseNotification({
              targetPortal: 'customer',
              targetUid: typeof order.customerUid === 'string' ? order.customerUid : null,
              orderId,
              eventType: 'order_auto_accepted',
              title: `Order #${orderNumber} Accepted`,
              body: `Your order has been accepted! Estimated preparation time: ~${prepTargetMinutes} min.`,
              metadata: { event: 'auto_accepted', orderNumber, prepTargetMinutes },
            }),
            emitSupabaseNotification({
              targetPortal: 'counter',
              orderId,
              eventType: 'order_auto_accepted',
              title: `Online #${orderNumber} Auto-Accepted — Print KOT`,
              body: `Order #${orderNumber} auto-accepted. Tap PRINT ORDER to confirm kitchen ticket and start prep countdown.`,
              metadata: { event: 'auto_accepted', orderNumber },
            }),
            emitSupabaseNotification({
              targetPortal: 'admin',
              orderId,
              eventType: 'order_auto_accepted',
              title: `Online #${orderNumber} Auto-Accepted`,
              body: `Auto-accepted after ${settings.autoAcceptSeconds}s countdown (est. prep ${prepTargetMinutes}m).`,
              metadata: { event: 'auto_accepted', orderNumber },
            }),
          ]);
        }

        // -------------------------------------------------------------------
        // STAGE B: IDEMPOTENT KITCHEN TICKET (KOT) QUEUE (HONEST STATUS ONLY!)
        // Never falsely stamp kitchenPrintedAt when merely queued.
        // -------------------------------------------------------------------
        const currentStatusAfterAccept = String(order.status || 'new').toLowerCase();
        if (
          settings.autoKitchenPrintEnabled &&
          currentStatusAfterAccept === 'accepted' &&
          !order.kitchenPrintedAt &&
          order.printStatus !== 'printed'
        ) {
          const rev = Math.max(1, Number(order.orderRevision || 1));
          const kotKey = `auto_kot_${orderUuid || orderId}_rev${rev}`;
          const alreadyQueued = orderPrints.some((p) => p.key === kotKey);
          if (!alreadyQueued) {
            try {
              await upsertSupabasePrintJobFromUi(kotKey, {
                orderId: orderUuid || orderId,
                orderNumber,
                jobType: rev > 1 ? 'kitchen_addon' : 'kitchen_ticket',
                status: 'queued',
                actorUid: 'online-automation-ai',
                actorName: 'Counter Print Queue',
                items: order.items,
                orderType: order.orderType,
                customerName: order.customerName,
                notes: order.notes,
                operationalMode: 'ONLINE_AUTOMATED',
              });
              await upsertSupabaseOrderFromUiRecord(orderId, {
                lastPrintStatus: 'queued',
                printStatus: 'queued',
                updatedAt: nowIso,
              });
              order.lastPrintStatus = 'queued';
              order.printStatus = 'queued';
              summary.kotQueued += 1;
              await recordAutomationLog({
                orderId,
                supabaseOrderUuid: orderUuid,
                orderNumber,
                eventType: 'KOT_PRINT_QUEUED',
                severity: 'info',
                message: `Queued Kitchen KOT (${kotKey}) for #${orderNumber}. Awaiting confirmed printer output before moving to Preparing.`,
                details: { idempotencyKey: kotKey, revision: rev },
              });
            } catch (printErr) {
              await upsertSupabaseOrderFromUiRecord(orderId, {
                lastPrintStatus: 'failed',
                printStatus: 'failed',
                automationException: 'KITCHEN_TICKET_FAILED',
                automationState: 'EXCEPTION_HOLD',
                updatedAt: nowIso,
              });
              await recordAutomationLog({
                orderId,
                supabaseOrderUuid: orderUuid,
                orderNumber,
                eventType: 'KOT_PRINT_FAILED',
                severity: 'error',
                exceptionCode: 'KITCHEN_TICKET_FAILED',
                message: `Failed to queue KOT for #${orderNumber}: ${printErr instanceof Error ? printErr.message : 'unknown error'}`,
              });
              continue;
            }
          }
        }

        if (kotFailed && order.automationException !== 'KITCHEN_TICKET_FAILED' && order.automationException !== 'KITCHEN_PRINTER_OFFLINE') {
          await upsertSupabaseOrderFromUiRecord(orderId, {
            lastPrintStatus: 'failed',
            printStatus: 'failed',
            automationException: 'KITCHEN_TICKET_FAILED',
            automationState: 'EXCEPTION_HOLD',
            updatedAt: nowIso,
          });
          await recordAutomationLog({
            orderId,
            supabaseOrderUuid: orderUuid,
            orderNumber,
            eventType: 'KITCHEN_TICKET_FAILED',
            severity: 'error',
            exceptionCode: 'KITCHEN_TICKET_FAILED',
            message: `KOT printing failed for #${orderNumber}. Auto-READY is blocked until retried and confirmed.`,
          });
          await emitSupabaseNotification({
            targetPortal: 'admin',
            orderId,
            eventType: 'print_failed',
            title: `Print Failed — #${orderNumber}`,
            body: `Kitchen ticket failed to print. Order remains safely in queue awaiting retry.`,
            metadata: { event: 'print_failed', orderNumber },
          });
          continue;
        }

        // -------------------------------------------------------------------
        // STAGE C: DB-TIMESTAMP ITEM-BASED PREP TIMER -> AUTO READY
        // Only runs when order is in PREPARING (after confirmed RawBT print).
        // -------------------------------------------------------------------
        if (currentStatusAfterAccept === 'preparing') {
          const hasBlockingExc = Boolean(order.automationException && order.automationException !== 'PREP_DELAYED');
          const resolvedPrepTarget = resolveOrderPrepTargetMinutes(order as Record<string, unknown>, settings);
          const timer = computePrepRemainingSeconds({
            prepStartedAt: typeof order.prepStartedAt === 'string' ? order.prepStartedAt : nowIso,
            prepDueAt: typeof order.prepDueAt === 'string' ? order.prepDueAt : null,
            prepTargetMinutes: resolvedPrepTarget,
            prepExtendedMinutes: Number(order.prepExtendedMinutes || 0),
            nowMs,
            config: settings,
          });

          if (timer.isOverdue && !order.automationException) {
            await upsertSupabaseOrderFromUiRecord(orderId, {
              automationException: 'PREP_DELAYED',
              automationState: 'PREP_DELAYED',
              updatedAt: nowIso,
            });
            await recordAutomationLog({
              orderId,
              supabaseOrderUuid: orderUuid,
              orderNumber,
              eventType: 'PREP_DELAY_WARNING',
              severity: 'warning',
              exceptionCode: 'PREP_DELAYED',
              message: `Order #${orderNumber} exceeded max prep window (${settings.prepMaxMinutes}m). Counter alerted.`,
            });
          }

          const readyAllowed = isReadyForAutoReadyTransition({
            status: currentStatusAfterAccept,
            operationalMode: opMode,
            prepStartedAt: typeof order.prepStartedAt === 'string' ? order.prepStartedAt : nowIso,
            prepDueAt: typeof order.prepDueAt === 'string' ? order.prepDueAt : null,
            prepTargetMinutes: resolvedPrepTarget,
            prepExtendedMinutes: Number(order.prepExtendedMinutes || 0),
            hasBlockingException: hasBlockingExc,
            kitchenHold: Boolean(order.kitchenHold),
            printFailed: kotFailed || order.printStatus === 'failed',
            autoReadyEnabled: settings.autoReadyEnabled,
            automationPaused: settings.automationPaused,
            emergencyStopAutomation: settings.emergencyStopAutomation,
            nowMs,
            config: settings,
          });

          if (readyAllowed) {
            const nextState = order.orderType === 'delivery' ? 'READY_AWAITING_RIDER' : 'COMPLETED';
            await upsertSupabaseOrderFromUiRecord(orderId, {
              status: 'ready',
              automationState: nextState,
              prepReadyAt: nowIso,
              readyAt: nowIso,
              automationException: null,
              updatedBy: 'online-automation-ai',
              updatedAt: nowIso,
            });
            order.status = 'ready';
            order.prepReadyAt = nowIso;
            order.automationException = undefined;
            summary.autoReady += 1;

            await recordAutomationLog({
              orderId,
              supabaseOrderUuid: orderUuid,
              orderNumber,
              eventType: 'ORDER_AUTO_READY',
              severity: 'success',
              message: `Item-based prep timer elapsed — online order #${orderNumber} automatically marked READY.`,
            });

            await Promise.all([
              emitSupabaseNotification({
                targetPortal: 'customer',
                targetUid: typeof order.customerUid === 'string' ? order.customerUid : null,
                orderId,
                eventType: 'order_ready',
                title: `Order #${orderNumber} is Ready`,
                body:
                  order.orderType === 'delivery'
                    ? `Your food is ready and being matched with an online delivery rider.`
                    : `Your takeaway order #${orderNumber} is ready for pickup!`,
                metadata: { event: 'auto_ready', orderNumber },
              }),
              emitSupabaseNotification({
                targetPortal: 'counter',
                orderId,
                eventType: 'order_ready',
                title: `Order #${orderNumber} READY`,
                body: `Preparation finished — ready for ${order.orderType === 'delivery' ? 'rider dispatch' : 'pickup'}.`,
                metadata: { event: 'auto_ready', orderNumber },
              }),
            ]);
          }
        }

        // -------------------------------------------------------------------
        // STAGE D: READY DELIVERY ORDER -> RIDER SCORING, DISPATCH & RETRY
        // -------------------------------------------------------------------
        const postReadyStatus = String(order.status || '').toLowerCase();
        if (
          postReadyStatus === 'ready' &&
          order.orderType === 'delivery' &&
          !order.riderId &&
          settings.riderAiEnabled &&
          settings.autoRiderAssignEnabled
        ) {
          const lastAttemptMs =
            typeof order.lastRiderDispatchAt === 'string' ? Date.parse(order.lastRiderDispatchAt) || 0 : 0;
          const retryMs = Math.max(10, settings.riderRetryIntervalSeconds) * 1000;
          if (lastAttemptMs > 0 && nowMs - lastAttemptMs < retryMs) {
            summary.riderRetriesDeferred += 1;
            continue;
          }

          const ranked = rankEligibleRidersForOrder({
            riders: liveRiders,
            activeAssignments,
            orderDeliveryLat: typeof order.deliveryLat === 'number' ? order.deliveryLat : null,
            orderDeliveryLng: typeof order.deliveryLng === 'number' ? order.deliveryLng : null,
            restaurantLat: settings.restaurantLat ?? null,
            restaurantLng: settings.restaurantLng ?? null,
            orderZone: typeof order.deliveryAddressLabel === 'string' ? order.deliveryAddressLabel : null,
            maxActiveOrdersPerRider: settings.riderMaxActiveOrders,
            distanceWeight: settings.riderDistanceWeight,
          });

          const attempts = Number(order.riderDispatchAttempts || 0) + 1;

          if (ranked.length === 0) {
            await upsertSupabaseOrderFromUiRecord(orderId, {
              automationException: 'NO_AVAILABLE_RIDER',
              automationState: 'READY_AWAITING_RIDER',
              riderDispatchAttempts: attempts,
              lastRiderDispatchAt: nowIso,
              updatedAt: nowIso,
            });
            summary.exceptionsActive += 1;
            await recordAutomationLog({
              orderId,
              supabaseOrderUuid: orderUuid,
              orderNumber,
              eventType: 'NO_AVAILABLE_RIDER',
              severity: 'warning',
              exceptionCode: 'NO_AVAILABLE_RIDER',
              message: `Attempt #${attempts}: No free online rider for #${orderNumber}. Retrying every ${settings.riderRetryIntervalSeconds}s.`,
              details: { attempts, retryIntervalSeconds: settings.riderRetryIntervalSeconds },
            });
            await emitSupabaseNotification({
              targetPortal: 'counter',
              orderId,
              eventType: 'no_available_rider',
              title: `No Free Rider for #${orderNumber}`,
              body: `Order #${orderNumber} is READY but no online rider is free. Auto-retry continues every ${settings.riderRetryIntervalSeconds}s.`,
              metadata: { event: 'no_available_rider', orderNumber, attempts },
            });
            continue;
          }

          const chosen = ranked[0];
          try {
            if (orderUuid) {
              const { error: rpcErr } = await sb.rpc('assign_rider_atomic', {
                p_order_id: orderUuid,
                p_rider_uid: chosen.id,
                p_rider_name: chosen.name,
                p_rider_phone: chosen.phone || null,
                p_actor_uid: 'online-automation-ai',
                p_actor_role: 'admin',
              });
              if (rpcErr) throw rpcErr;
            }

            await upsertSupabaseOrderFromUiRecord(orderId, {
              riderId: chosen.id,
              riderName: chosen.name,
              riderPhone: chosen.phone || '',
              automationState: 'RIDER_ASSIGNED',
              automationException: null,
              riderDispatchAttempts: attempts,
              lastRiderDispatchAt: nowIso,
              updatedBy: 'online-automation-ai',
              updatedAt: nowIso,
            });

            // Track assignment in-memory for remaining orders in the same tick
            activeAssignments.push({
              id: `tick_${orderUuid}_${chosen.id}`,
              orderId: orderUuid,
              riderId: chosen.id,
              status: 'assigned',
            });

            // Stamp last_assigned_at for fairness scoring
            await sb
              .from('rider_availability')
              .update({ last_assigned_at: nowIso })
              .eq('firebase_uid', chosen.id)
              .then(() => {});

            summary.ridersAssigned += 1;

            await recordAutomationLog({
              orderId,
              supabaseOrderUuid: orderUuid,
              orderNumber,
              eventType: 'RIDER_AUTO_ASSIGNED',
              severity: 'success',
              message: `Assigned online rider ${chosen.name} to READY order #${orderNumber} (active: ${chosen.activeAssignmentsCount}${chosen.distanceKm !== null ? `, dist: ${chosen.distanceKm}km` : ''}).`,
              details: {
                riderId: chosen.id,
                riderName: chosen.name,
                score: chosen.score,
                distanceKm: chosen.distanceKm,
                attempts,
              },
            });

            await Promise.all([
              emitSupabaseNotification({
                targetPortal: 'rider',
                targetUid: chosen.id,
                orderId,
                title: `New Delivery #${orderNumber}`,
                body: `Pickup ready at Dera Shanwari → ${String(order.deliveryAddress || 'Customer location').slice(0, 120)}`,
                metadata: { event: 'rider_assigned', orderNumber },
              }),
              emitSupabaseNotification({
                targetPortal: 'customer',
                targetUid: typeof order.customerUid === 'string' ? order.customerUid : null,
                orderId,
                title: `Rider Assigned — #${orderNumber}`,
                body: `${chosen.name} has been assigned to deliver your order.`,
                metadata: { event: 'rider_assigned', orderNumber, riderName: chosen.name },
              }),
            ]);
          } catch (assignErr) {
            await recordAutomationLog({
              orderId,
              supabaseOrderUuid: orderUuid,
              orderNumber,
              eventType: 'RIDER_ASSIGN_ERROR',
              severity: 'error',
              exceptionCode: 'NO_AVAILABLE_RIDER',
              message: `Failed assigning rider ${chosen.name} to #${orderNumber}: ${assignErr instanceof Error ? assignErr.message : 'RPC error'}`,
            });
          }
        }
      }

      lastCycleSummary = summary;
      return summary;
    } catch (err) {
      await recordAutomationLog({
        eventType: 'AUTOMATION_CYCLE_ERROR',
        severity: 'error',
        message: err instanceof Error ? err.message : 'Automation engine cycle error',
      });
      summary.ok = false;
      lastCycleSummary = summary;
      return summary;
    }
  };

  cycleRunningPromise = run().finally(() => {
    cycleRunningPromise = null;
  });
  return cycleRunningPromise;
}

export async function overrideOnlineAutomationOrder(params: {
  orderId: string;
  action:
    | 'accept_manual'
    | 'toggle_hold'
    | 'mark_ready_early'
    | 'extend_prep'
    | 'mark_delayed'
    | 'retry_print'
    | 'retry_rider'
    | 'assign_rider'
    | 'approve_payment'
    | 'reject_payment'
    | 'resolve_exception'
    | 'cancel_order'
    | 'report_print_result';
  minutes?: number;
  riderId?: string;
  note?: string;
  hold?: boolean;
  printStatus?: 'sent_to_rawbt' | 'printed' | 'failed';
  actorUid: string;
  actorRole: string;
}): Promise<{ ok: boolean; order?: Record<string, unknown>; error?: string }> {
  const existing = await findSupabaseOrderRow(params.orderId);
  if (!existing) {
    return { ok: false, error: 'Order not found.' };
  }

  const order = mapSupabaseOrderToUiRecord(existing);
  const orderId = String(order.id || params.orderId);
  const orderUuid = String(order.supabaseId || '');
  const orderNumber = String(order.orderNumber || orderId);
  const nowIso = new Date().toISOString();
  const sb = getSupabaseAdmin();

  switch (params.action) {
    case 'mark_ready_early': {
      await upsertSupabaseOrderFromUiRecord(orderId, {
        status: 'ready',
        prepReadyAt: nowIso,
        readyAt: nowIso,
        automationState: order.orderType === 'delivery' ? 'READY_AWAITING_RIDER' : 'COMPLETED',
        automationException: null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        operationalMode: order.operationalMode === 'LOCAL_HUMAN' ? 'LOCAL_HUMAN' : 'ONLINE_AUTOMATED',
        eventType: 'MANUAL_READY_EARLY',
        severity: 'success',
        message: `${params.actorRole} marked #${orderNumber} READY early.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'extend_prep': {
      const addMins = Math.max(5, Math.min(60, Math.round(Number(params.minutes) || 10)));
      const nextExtended = Number(order.prepExtendedMinutes || 0) + addMins;
      await upsertSupabaseOrderFromUiRecord(orderId, {
        prepExtendedMinutes: nextExtended,
        automationException: null,
        automationState: 'PREPARING',
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'PREP_TIME_EXTENDED',
        severity: 'info',
        message: `${params.actorRole} extended prep time by +${addMins}m for #${orderNumber} (total ext: +${nextExtended}m).`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'mark_delayed': {
      await upsertSupabaseOrderFromUiRecord(orderId, {
        automationException: 'PREP_DELAYED',
        automationState: 'PREP_DELAYED',
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'MANUAL_PREP_DELAYED',
        severity: 'warning',
        exceptionCode: 'PREP_DELAYED',
        message: `${params.actorRole} flagged #${orderNumber} as PREP_DELAYED${params.note ? `: ${params.note}` : ''}.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'retry_print': {
      const rev = Math.max(1, Number(order.orderRevision || 1));
      const retryKey = `retry_kot_${orderUuid || orderId}_rev${rev}_${Date.now()}`;
      await upsertSupabasePrintJobFromUi(retryKey, {
        orderId: orderUuid || orderId,
        orderNumber,
        jobType: 'kitchen_ticket',
        status: 'queued',
        actorUid: params.actorUid,
        actorName: params.actorRole,
        items: order.items,
        orderType: order.orderType,
        customerName: order.customerName,
        notes: order.notes,
      });
      await upsertSupabaseOrderFromUiRecord(orderId, {
        kitchenPrintedAt: nowIso,
        lastPrintStatus: 'queued',
        automationException: order.automationException === 'KITCHEN_TICKET_FAILED' || order.automationException === 'KITCHEN_PRINTER_OFFLINE' ? null : order.automationException,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'KOT_PRINT_RETRIED',
        severity: 'info',
        message: `${params.actorRole} queued a KOT reprint (${retryKey}) for #${orderNumber}.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'accept_manual': {
      const { settings } = await getAutomationSettings();
      const prepCalc = calculateOrderPrepDurationMinutes({
        items: Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [],
        config: settings,
      });
      const prepTargetMinutes = Math.max(1, Number(order.prepTargetMinutes) || prepCalc.durationMinutes);
      const roleKey = params.actorRole.toLowerCase().includes('super')
        ? 'super_admin'
        : params.actorRole.toLowerCase().includes('counter')
          ? 'counter'
          : 'admin';
      if (sb && orderUuid) {
        const { error: rpcErr } = await sb.rpc('accept_order_atomic', {
          p_order_id: orderUuid,
          p_acceptance_mode: 'manual',
          p_actor_uid: params.actorUid,
          p_actor_role: roleKey,
          p_prep_target_minutes: prepTargetMinutes,
          p_prep_breakdown: prepCalc.breakdown,
        });
        if (rpcErr && !isMissingRelationError(rpcErr)) {
          return { ok: false, error: rpcErr.message || 'Unable to accept order.' };
        }
      }
      await upsertSupabaseOrderFromUiRecord(orderId, {
        status: 'accepted',
        acceptanceMode: 'manual',
        acceptedAt: nowIso,
        acceptedBy: params.actorUid,
        automationState: 'AUTO_ACCEPTED',
        prepTargetMinutes,
        menuPrepBreakdown: prepCalc.breakdown,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'ORDER_MANUALLY_ACCEPTED',
        severity: 'success',
        message: `${params.actorRole} manually accepted #${orderNumber} · Est. prep ${prepTargetMinutes}m.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'toggle_hold': {
      const holdState = params.hold !== undefined ? Boolean(params.hold) : !Boolean(order.kitchenHold);
      await upsertSupabaseOrderFromUiRecord(orderId, {
        kitchenHold: holdState,
        kitchenHoldReason: holdState ? (params.note?.trim() || 'Placed on hold by staff') : null,
        automationException: holdState ? 'MANUAL_HOLD' : null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: holdState ? 'ORDER_PLACED_ON_HOLD' : 'ORDER_HOLD_RELEASED',
        severity: holdState ? 'warning' : 'info',
        message: `${params.actorRole} ${holdState ? 'placed on hold' : 'released hold on'} #${orderNumber}.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'report_print_result': {
      const st =
        params.printStatus === 'failed'
          ? 'failed'
          : params.printStatus === 'sent_to_rawbt'
            ? 'sent_to_rawbt'
            : 'printed';
      const patch: Record<string, unknown> = {
        lastPrintStatus: st,
        printStatus: st,
        automationException:
          st === 'failed'
            ? 'KITCHEN_PRINTER_OFFLINE'
            : st === 'printed' &&
                (order.automationException === 'KITCHEN_PRINTER_OFFLINE' ||
                  order.automationException === 'KITCHEN_TICKET_FAILED')
              ? null
              : order.automationException,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      };
      // ONLY confirm kitchenPrintedAt & advance ACCEPTED -> PREPARING after CONFIRMED print!
      if (st === 'printed') {
        const { settings } = await getAutomationSettings();
        const prepMins = resolveOrderPrepTargetMinutes(order as Record<string, unknown>, settings);
        const prepDueAt = new Date(Date.now() + prepMins * 60_000).toISOString();
        patch.kitchenPrintedAt = nowIso;
        patch.kitchenPrintCount = Number(order.kitchenPrintCount || 0) + 1;
        if (String(order.status || '').toLowerCase() === 'accepted') {
          patch.status = 'preparing';
          patch.automationState = 'PREPARING';
          patch.prepStartedAt = nowIso;
          patch.prepTargetMinutes = prepMins;
          patch.prepDueAt = prepDueAt;
        }
      }
      await upsertSupabaseOrderFromUiRecord(orderId, patch);
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType:
          st === 'failed'
            ? 'KOT_PRINTER_OFFLINE'
            : st === 'sent_to_rawbt'
              ? 'KOT_SENT_TO_RAWBT'
              : 'KOT_PRINT_CONFIRMED',
        severity: st === 'failed' ? 'error' : st === 'sent_to_rawbt' ? 'info' : 'success',
        exceptionCode: st === 'failed' ? 'KITCHEN_PRINTER_OFFLINE' : null,
        message:
          st === 'failed'
            ? `Kitchen printer reported offline/error for #${orderNumber}${params.note ? `: ${params.note}` : ''}`
            : st === 'sent_to_rawbt'
              ? `Ticket handed to RawBT for #${orderNumber} — awaiting paper print confirmation.`
              : `Kitchen KOT confirmed printed for #${orderNumber} — Preparing countdown started.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'retry_rider': {
      await upsertSupabaseOrderFromUiRecord(orderId, {
        lastRiderDispatchAt: null,
        automationException: null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'RIDER_DISPATCH_RETRY_TRIGGERED',
        severity: 'info',
        message: `${params.actorRole} triggered immediate rider dispatch retry for #${orderNumber}.`,
        actorUid: params.actorUid,
      });
      void runOnlineAutomationCycle({ reason: 'manual_retry_rider', orderId });
      break;
    }

    case 'assign_rider': {
      const targetRiderId = String(params.riderId || '').trim();
      if (!targetRiderId) return { ok: false, error: 'Target riderId is required.' };
      const riders = await listLiveRidersForAutomation();
      const chosen = riders.find((r) => r.id === targetRiderId);
      if (!chosen) return { ok: false, error: 'Selected rider not found.' };
      const roleKey = params.actorRole.toLowerCase().includes('super')
        ? 'super_admin'
        : params.actorRole.toLowerCase().includes('counter')
          ? 'counter'
          : 'admin';
      if (sb && orderUuid) {
        const { error: rpcErr } = await sb.rpc('assign_rider_atomic', {
          p_order_id: orderUuid,
          p_rider_uid: chosen.id,
          p_rider_name: chosen.name,
          p_rider_phone: chosen.phone || null,
          p_actor_uid: params.actorUid,
          p_actor_role: roleKey,
        });
        if (rpcErr) {
          return { ok: false, error: rpcErr.message || 'Atomic rider assignment failed.' };
        }
      }
      await upsertSupabaseOrderFromUiRecord(orderId, {
        riderId: chosen.id,
        riderName: chosen.name,
        riderPhone: chosen.phone || '',
        automationState: 'RIDER_ASSIGNED',
        automationException: null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await emitSupabaseNotification({
        targetPortal: 'rider',
        targetUid: chosen.id,
        orderId,
        eventType: 'rider_assigned',
        title: `New Delivery #${orderNumber}`,
        body: `Pickup ready at Dera Shanwari → ${String(order.deliveryAddress || 'Customer location').slice(0, 120)}`,
        metadata: { event: 'rider_assigned', orderNumber },
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'MANUAL_RIDER_ASSIGNED',
        severity: 'success',
        message: `${params.actorRole} assigned rider ${chosen.name} to #${orderNumber}.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'approve_payment': {
      await upsertSupabaseOrderFromUiRecord(orderId, {
        paymentStatus: 'paid',
        paymentVerificationStatus: 'verified',
        paymentRejectedReason: '',
        paidPkr: Number(order.totalPkr || 0),
        automationException: null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'PAYMENT_MANUALLY_APPROVED',
        severity: 'success',
        message: `${params.actorRole} approved payment for #${orderNumber}. Automation unlocked.`,
        actorUid: params.actorUid,
      });
      void runOnlineAutomationCycle({ reason: 'payment_approved', orderId });
      break;
    }

    case 'reject_payment': {
      const reason = params.note?.trim() || 'Payment proof could not be verified.';
      await upsertSupabaseOrderFromUiRecord(orderId, {
        paymentStatus: 'unpaid',
        paymentVerificationStatus: 'rejected',
        paymentRejectedReason: reason,
        automationException: 'PAYMENT_VERIFICATION_FAILED',
        automationState: 'PENDING_PAYMENT_VERIFY',
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'PAYMENT_MANUALLY_REJECTED',
        severity: 'warning',
        exceptionCode: 'PAYMENT_VERIFICATION_FAILED',
        message: `${params.actorRole} rejected payment proof for #${orderNumber}: ${reason}`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'resolve_exception': {
      await upsertSupabaseOrderFromUiRecord(orderId, {
        automationException: null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'EXCEPTION_CLEARED',
        severity: 'info',
        message: `${params.actorRole} cleared exception flag on #${orderNumber}.`,
        actorUid: params.actorUid,
      });
      break;
    }

    case 'cancel_order': {
      const reason = params.note?.trim() || `Cancelled by ${params.actorRole}`;
      await upsertSupabaseOrderFromUiRecord(orderId, {
        status: 'cancelled',
        cancelReason: reason,
        automationState: 'CANCELLED',
        automationException: null,
        updatedBy: params.actorUid,
        updatedAt: nowIso,
      });
      await recordAutomationLog({
        orderId,
        supabaseOrderUuid: orderUuid,
        orderNumber,
        eventType: 'ORDER_CANCELLED',
        severity: 'warning',
        exceptionCode: 'CUSTOMER_CANCELLATION',
        message: `${params.actorRole} cancelled #${orderNumber}: ${reason}`,
        actorUid: params.actorUid,
      });
      break;
    }
  }

  const updatedRow = await findSupabaseOrderRow(orderId);
  return {
    ok: true,
    order: updatedRow ? mapSupabaseOrderToUiRecord(updatedRow) : order,
  };
}

export async function getAutomationDashboardState(adminDb?: Firestore | null): Promise<{
  ok: boolean;
  settings: AutomationSettingsConfig;
  migration0005Ready: boolean;
  lastCycle: AutomationCycleSummary | null;
  onlineOrders: Record<string, unknown>[];
  localOrders: Record<string, unknown>[];
  riders: AutomationRiderRecord[];
  printJobs: Record<string, unknown>[];
  logs: AutomationLogEntry[];
  summary: {
    newOnline: number;
    pendingPaymentVerify: number;
    preparingOnline: number;
    readyAwaitingRider: number;
    onTheWay: number;
    completedToday: number;
    exceptionsCount: number;
    failedPrints: number;
    localActiveCount: number;
    onlineRidersCount: number;
  };
}> {
  const { settings, migration0005Ready } = await getAutomationSettings();
  const sb = getSupabaseAdmin();
  const allOrders = sb ? await listSupabaseOrdersForUi({ limit: 150 }).catch(() => []) : [];

  const onlineOrders: Record<string, unknown>[] = [];
  const localOrders: Record<string, unknown>[] = [];
  for (const o of allOrders) {
    const mode = resolveOperationalMode(o);
    if (mode === 'LOCAL_HUMAN') localOrders.push(o);
    else onlineOrders.push(o);
  }

  const riders = await listLiveRidersForAutomation(adminDb);

  let printJobs: Record<string, unknown>[] = [];
  let dbLogs: AutomationLogEntry[] = [];
  if (sb) {
    const { data: pj } = await sb
      .from('print_jobs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (Array.isArray(pj)) {
      printJobs = pj.map((r) => ({
        id: String(r.idempotency_key || r.id),
        orderId: r.order_id,
        orderNumber: r.order_number,
        jobType: r.job_type,
        printerChannel: r.printer_channel,
        status: r.status,
        errorMessage: r.error_message,
        createdAt: r.created_at,
        printedAt: r.printed_at,
      }));
    }

    try {
      const { data: logRows, error: logErr } = await sb
        .from('automation_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(80);
      if (!logErr && Array.isArray(logRows)) {
        dbLogs = logRows.map((r) => ({
          id: String(r.id),
          orderId: r.order_id ? String(r.order_id) : null,
          orderNumber: r.order_number ? String(r.order_number) : null,
          operationalMode: r.operational_mode === 'LOCAL_HUMAN' ? 'LOCAL_HUMAN' : 'ONLINE_AUTOMATED',
          eventType: String(r.event_type || ''),
          severity: (r.severity as AutomationLogEntry['severity']) || 'info',
          exceptionCode: r.exception_code ? String(r.exception_code) : null,
          message: String(r.message || ''),
          details: (r.details as Record<string, unknown>) || {},
          actorUid: r.actor_uid ? String(r.actor_uid) : null,
          createdAt: String(r.created_at || ''),
        }));
      }
    } catch {
      // Fallback cleanly to in-memory ring buffer
    }
  }

  // Merge DB logs with recent in-memory logs
  const mergedLogMap = new Map<string, AutomationLogEntry>();
  for (const l of dbLogs) mergedLogMap.set(l.id, l);
  for (const l of inMemoryLogs) {
    if (!mergedLogMap.has(l.id)) mergedLogMap.set(l.id, l);
  }
  const logs = Array.from(mergedLogMap.values())
    .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
    .slice(0, 80);

  const summary = {
    newOnline: onlineOrders.filter((o) => deriveAutomationPipelineState(o) === 'NEW_ONLINE').length,
    pendingPaymentVerify: onlineOrders.filter(
      (o) => deriveAutomationPipelineState(o) === 'PENDING_PAYMENT_VERIFY',
    ).length,
    preparingOnline: onlineOrders.filter((o) =>
      ['AUTO_ACCEPTED', 'PREPARING', 'PREP_DELAYED'].includes(deriveAutomationPipelineState(o)),
    ).length,
    readyAwaitingRider: onlineOrders.filter(
      (o) => deriveAutomationPipelineState(o) === 'READY_AWAITING_RIDER',
    ).length,
    onTheWay: onlineOrders.filter((o) =>
      ['RIDER_ASSIGNED', 'ON_THE_WAY'].includes(deriveAutomationPipelineState(o)),
    ).length,
    completedToday: onlineOrders.filter((o) => deriveAutomationPipelineState(o) === 'COMPLETED').length,
    exceptionsCount: onlineOrders.filter((o) => Boolean(o.automationException)).length,
    failedPrints: printJobs.filter((j) => j.status === 'failed').length,
    localActiveCount: localOrders.filter(
      (o) => !['completed', 'delivered', 'cancelled'].includes(String(o.status || '').toLowerCase()),
    ).length,
    onlineRidersCount: riders.filter((r) => r.status === 'approved' && r.isOnline).length,
  };

  return {
    ok: true,
    settings,
    migration0005Ready,
    lastCycle: lastCycleSummary,
    onlineOrders,
    localOrders,
    riders,
    printJobs,
    logs,
    summary,
  };
}

export function startBackendAutomationScheduler(
  runOnce: () => Promise<unknown>,
  intervalMs = 10_000,
): () => void {
  if (schedulerHandle) return () => {};
  const initialTimer = setTimeout(() => {
    void runOnce().catch(() => {});
  }, 3_500);
  schedulerHandle = setInterval(() => {
    void runOnce().catch(() => {});
  }, Math.max(5_000, intervalMs));

  return () => {
    clearTimeout(initialTimer);
    if (schedulerHandle) {
      clearInterval(schedulerHandle);
      schedulerHandle = null;
    }
  };
}
