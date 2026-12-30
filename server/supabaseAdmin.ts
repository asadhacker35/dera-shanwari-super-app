import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  normalizeCanonicalOrderSource,
  resolveOperationalMode,
  deriveAutomationPipelineState,
} from '../src/lib/onlineAutomation.ts';
import type { OrderRecord } from '../src/types.ts';

const SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const CANONICAL_TO_UI_STATUS: Record<CanonicalOrderStatus, string> = {
  pending: 'new',
  accepted: 'accepted',
  preparing: 'preparing',
  ready: 'ready',
  dispatched: 'dispatched',
  delivered: 'delivered',
  completed: 'completed',
  cancelled: 'cancelled',
};

const EXPECTED_SUPABASE_TABLES = [
  'profiles',
  'staff_roles',
  'staff_permissions',
  'restaurant_settings',
  'restaurant_tables',
  'daily_order_counters',
  'orders',
  'order_items',
  'order_status_history',
  'rider_assignments',
  'delivery_records',
  'payments',
  'print_jobs',
  'device_tokens',
  'notifications',
  'activity_logs',
] as const;

export function isValidUuid(value?: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function toCanonicalOrderStatus(raw?: unknown): CanonicalOrderStatus {
  const key = String(raw || 'pending').trim().toLowerCase();
  return LEGACY_TO_CANONICAL_STATUS[key] || 'pending';
}

export function isValidCanonicalTransition(from: CanonicalOrderStatus, to: CanonicalOrderStatus): boolean {
  if (from === to) return true;
  if (from === 'pending') return ['accepted', 'preparing', 'ready', 'cancelled'].includes(to);
  if (from === 'accepted') return ['preparing', 'ready', 'cancelled'].includes(to);
  if (from === 'preparing') return ['ready', 'dispatched', 'completed', 'cancelled'].includes(to);
  if (from === 'ready') return ['dispatched', 'delivered', 'completed', 'cancelled'].includes(to);
  if (from === 'dispatched') return ['delivered', 'completed', 'cancelled'].includes(to);
  if (from === 'delivered') return to === 'completed';
  return false;
}

function cleanEnvVal(raw?: string): string {
  return String(raw || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
}

function normalizeSupabaseUrl(raw?: string): string {
  const cleaned = cleanEnvVal(raw);
  if (!cleaned) return '';
  let candidate = cleaned;
  if (/^[a-z0-9-]+\.supabase\.co(?:\/.*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (/^[a-z]{16,28}$/.test(candidate)) {
    candidate = `https://${candidate}.supabase.co`;
  }
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.includes('.')) {
      return parsed.origin;
    }
  } catch {
    // invalid URL
  }
  return '';
}

function getSupabaseServerUrl(): string {
  return (
    normalizeSupabaseUrl(process.env.SUPABASE_URL) ||
    normalizeSupabaseUrl(process.env.VITE_SUPABASE_URL)
  );
}

function getSupabaseServerKey(): string {
  return cleanEnvVal(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(getSupabaseServerUrl() && getSupabaseServerKey());
}

let cachedAdminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseAdminConfigured()) return null;
  if (cachedAdminClient) return cachedAdminClient;
  cachedAdminClient = createClient(getSupabaseServerUrl(), getSupabaseServerKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedAdminClient;
}

/**
 * Read-only schema check against the live Supabase database.
 * Returns ONLY table readiness counts and non-sensitive boolean flags.
 */
export async function verifySupabaseLiveSchema(): Promise<{
  configured: boolean;
  tablesReady: number;
  totalExpectedTables: number;
  missingTables: string[];
  profilesFirebaseUidReady: boolean;
  riderViewReady: boolean;
  migration0005Ready?: boolean;
  ordersCount: number;
}> {
  const sb = getSupabaseAdmin();
  if (!sb) {
    return {
      configured: false,
      tablesReady: 0,
      totalExpectedTables: EXPECTED_SUPABASE_TABLES.length,
      missingTables: [...EXPECTED_SUPABASE_TABLES],
      profilesFirebaseUidReady: false,
      riderViewReady: false,
      migration0005Ready: false,
      ordersCount: 0,
    };
  }

  let tablesReady = 0;
  let ordersCount = 0;
  const missingTables: string[] = [];

  await Promise.all(
    EXPECTED_SUPABASE_TABLES.map(async (tableName) => {
      const { count, error } = await sb.from(tableName).select('*', { count: 'exact', head: true });
      if (error) {
        missingTables.push(tableName);
      } else {
        tablesReady++;
        if (tableName === 'orders') {
          ordersCount = Number(count || 0);
        }
      }
    }),
  );

  const [{ error: uidColErr }, { error: viewErr }, { error: mig0005Err }] = await Promise.all([
    sb.from('profiles').select('firebase_uid').limit(1),
    sb.from('rider_delivery_assignments').select('id', { head: true }),
    sb.from('automation_settings').select('id').limit(1),
  ]);

  return {
    configured: true,
    tablesReady,
    totalExpectedTables: EXPECTED_SUPABASE_TABLES.length,
    missingTables: missingTables.sort(),
    profilesFirebaseUidReady: !uidColErr,
    riderViewReady: !viewErr,
    migration0005Ready: !mig0005Err,
    ordersCount,
  };
}

/**
 * Guarantees a public.profiles row exists for a Firebase UID before writing to
 * child tables with FK references to public.profiles(firebase_uid).
 */
export async function ensureSupabaseProfile(
  sb: SupabaseClient,
  profile: {
    firebaseUid: string;
    email?: string | null;
    displayName?: string | null;
    phone?: string | null;
    avatarUrl?: string | null;
  },
): Promise<void> {
  const uid = String(profile.firebaseUid || '').trim();
  if (!uid) return;
  const payload: Record<string, unknown> = {
    firebase_uid: uid,
    email: profile.email && String(profile.email).trim() ? String(profile.email).trim().toLowerCase() : '',
    metadata: {},
    is_active: true,
  };
  if (profile.displayName && String(profile.displayName).trim()) {
    payload.display_name = String(profile.displayName).trim().slice(0, 120);
  }
  if (profile.phone && String(profile.phone).trim()) {
    payload.phone = String(profile.phone).trim().slice(0, 40);
  }
  if (profile.avatarUrl && String(profile.avatarUrl).trim()) {
    payload.avatar_url = String(profile.avatarUrl).trim().slice(0, 500);
  }
  const { error } = await sb
    .from('profiles')
    .upsert(payload, { onConflict: 'firebase_uid' });
  if (error) {
    throw error;
  }
}

export interface VerifiedStaffAccess {
  uid: string;
  email: string;
  isSuperAdmin: boolean;
  roles: string[];
  permissions: {
    canViewFinancialReports: boolean;
    canFreeTables: boolean;
    canSettleBills: boolean;
    canManageStaff: boolean;
  };
}

export async function resolveSupabaseStaffAccess(
  uid: string,
  email?: string | null,
): Promise<VerifiedStaffAccess> {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const isSuperAdmin = normalizedEmail === SUPER_ADMIN_EMAIL;
  const base: VerifiedStaffAccess = {
    uid,
    email: normalizedEmail,
    isSuperAdmin,
    roles: isSuperAdmin ? ['super_admin', 'admin'] : [],
    permissions: {
      canViewFinancialReports: isSuperAdmin,
      canFreeTables: isSuperAdmin,
      canSettleBills: isSuperAdmin,
      canManageStaff: isSuperAdmin,
    },
  };
  const sb = getSupabaseAdmin();
  if (!sb) return base;

  try {
    const [{ data: roleRows }, { data: permRow }] = await Promise.all([
      sb
        .from('staff_roles')
        .select('role, status')
        .eq('firebase_uid', uid)
        .eq('status', 'approved'),
      sb
        .from('staff_permissions')
        .select('can_view_financial_reports, can_free_tables, can_settle_bills, can_manage_staff')
        .eq('firebase_uid', uid)
        .maybeSingle(),
    ]);
    const dbRoles = Array.isArray(roleRows) ? roleRows.map((r) => String(r.role)) : [];
    const roles = Array.from(new Set([...base.roles, ...dbRoles]));
    const isAdmin = isSuperAdmin || roles.includes('super_admin') || roles.includes('admin');
    const isCounterOrManager =
      isAdmin || roles.includes('manager') || roles.includes('counter') || roles.includes('cashier');
    return {
      uid,
      email: normalizedEmail,
      isSuperAdmin: isSuperAdmin || roles.includes('super_admin'),
      roles,
      permissions: {
        canViewFinancialReports:
          isAdmin || roles.includes('accountant') || Boolean(permRow?.can_view_financial_reports),
        canFreeTables: isCounterOrManager || Boolean(permRow?.can_free_tables),
        canSettleBills: isCounterOrManager || Boolean(permRow?.can_settle_bills),
        canManageStaff: isSuperAdmin || roles.includes('super_admin'),
      },
    };
  } catch {
    return base;
  }
}

/**
 * Strips all payment, total, cash collection, and financial fields before sending
 * delivery assignment records to the Rider portal.
 */
export function sanitizeRiderAssignmentRecord(
  row: Record<string, unknown>,
): Record<string, unknown> {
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
    assignedAt: row.assigned_at ?? row.assignedAt,
    acceptedAt: row.accepted_at ?? row.acceptedAt,
    pickedUpAt: row.picked_up_at ?? row.pickedUpAt,
    deliveredAt: row.delivered_at ?? row.deliveredAt,
    updatedAt: row.updated_at ?? row.updatedAt,
  };
}

export function mapSupabaseOrderToUiRecord(row: Record<string, unknown>): Record<string, unknown> {
  const metadata =
    row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {};
  const canonical = toCanonicalOrderStatus(row.status);
  const rawOrderItems = Array.isArray(row.order_items) ? (row.order_items as Array<Record<string, unknown>>) : [];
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
    if (['customer_web', 'counter_app', 'pos_walkin', 'waiter_app', 'whatsapp', 'phone_call', 'qr_dine_in', 'counter_pos'].includes(low)) {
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
          paymentStatus: normalizePaymentStatusForDb(row.payment_status ?? metadata.paymentStatus) as OrderRecord['paymentStatus'],
          paymentVerificationStatus: (metadata.paymentVerificationStatus as OrderRecord['paymentVerificationStatus']) ?? undefined,
          riderId: (row.assigned_rider_uid ?? metadata.riderId) as string | undefined,
          automationException: (row.automation_exception ?? metadata.automationException) as string | undefined,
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
    menuPrepBreakdown: row.menu_prep_breakdown ?? metadata.menuPrepBreakdown ?? undefined,
    automationException: row.automation_exception ?? metadata.automationException ?? undefined,
    riderDispatchAttempts: Number(row.rider_dispatch_attempts ?? metadata.riderDispatchAttempts ?? 0),
    lastRiderDispatchAt: row.last_rider_dispatch_at ?? metadata.lastRiderDispatchAt ?? undefined,
    orderType: String(row.order_type || metadata.orderType || 'delivery'),
    status: CANONICAL_TO_UI_STATUS[canonical] || rawUiStatus || 'new',
    canonicalStatus: canonical,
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
    deliveryLat: toFiniteCoord(row.delivery_lat ?? metadata.deliveryLat),
    deliveryLng: toFiniteCoord(row.delivery_lng ?? metadata.deliveryLng),
    locationMapUrl: row.location_map_url ?? metadata.locationMapUrl,
    riderLat: toFiniteCoord(metadata.riderLat),
    riderLng: toFiniteCoord(metadata.riderLng),
    riderLocationUpdatedAt:
      typeof metadata.riderLocationUpdatedAt === 'string' && metadata.riderLocationUpdatedAt.trim()
        ? metadata.riderLocationUpdatedAt.trim()
        : undefined,
    riderLocationMapUrl:
      typeof metadata.riderLocationMapUrl === 'string' && metadata.riderLocationMapUrl.trim()
        ? metadata.riderLocationMapUrl.trim()
        : undefined,
    subtotalPkr: Number(row.subtotal_pkr ?? metadata.subtotalPkr ?? 0),
    discountPkr: Number(row.discount_pkr ?? metadata.discountPkr ?? 0),
    taxPkr: Number(row.tax_pkr ?? metadata.taxPkr ?? 0),
    deliveryFeePkr: Number(row.delivery_fee_pkr ?? metadata.deliveryFeePkr ?? 0),
    extraChargesPkr: Number(row.extra_charges_pkr ?? metadata.extraChargesPkr ?? 0),
    totalPkr: Number(row.total_pkr ?? metadata.totalPkr ?? 0),
    paidPkr: Number(row.paid_pkr ?? metadata.paidPkr ?? 0),
    paymentMethod: String(row.payment_method || metadata.paymentMethod || 'Cash'),
    paymentStatus: String(row.payment_status || metadata.payment_status || metadata.paymentStatus || 'unpaid'),
    orderRevision: Number(row.order_revision ?? metadata.orderRevision ?? 1),
    notes: row.notes ?? metadata.notes,
    createdAt: row.created_at ?? metadata.createdAt,
    updatedAt: row.updated_at ?? metadata.updatedAt,
    pendingSync: false,
  };
}

function toFiniteCoord(value: unknown): number | undefined {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isFinite(num) && Math.abs(num) <= 180 ? num : undefined;
}

const VALID_LEGACY_ORDER_SOURCES = new Set([
  'customer_web',
  'counter_pos',
  'waiter_app',
  'whatsapp',
  'admin',
  'qr_dine_in',
]);

const VALID_CANONICAL_ORDER_SOURCES = new Set([
  'CUSTOMER_WEBSITE',
  'CUSTOMER_AI_CHATBOT',
  'ONLINE_TAKEAWAY',
  'WALK_IN',
  'DINE_IN',
  'WAITER_ORDER',
  'WHATSAPP_ORDER',
]);

function normalizeOrderSourceForLegacyDb(raw?: unknown): string {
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

function normalizeOrderSourceForDb(raw?: unknown, orderType?: unknown, tableId?: unknown): string {
  const trimmed = String(raw || '').trim();
  if (VALID_CANONICAL_ORDER_SOURCES.has(trimmed)) return trimmed;
  if (VALID_LEGACY_ORDER_SOURCES.has(trimmed.toLowerCase())) return trimmed.toLowerCase();
  return normalizeCanonicalOrderSource(raw, orderType, tableId);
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

const supabaseSeqMutexByDateKey = new Map<string, Promise<number>>();

export async function nextSupabaseDailyOrderSequence(dateKey: string): Promise<number> {
  const sb = getSupabaseAdmin();
  if (!sb) return Math.floor(Date.now() % 1000) + 1;
  const { data, error } = await sb.rpc('next_daily_order_sequence', { p_date_key: dateKey });
  if (!error && typeof data === 'number' && Number.isFinite(data)) {
    return Math.max(1, Math.floor(data));
  }
  const previous = supabaseSeqMutexByDateKey.get(dateKey) ?? Promise.resolve(0);
  const nextPromise = previous
    .catch(() => 0)
    .then(async () => {
      const { data: existing } = await sb
        .from('daily_order_counters')
        .select('seq')
        .eq('date_key', dateKey)
        .maybeSingle();
      const nextSeq = (Number(existing?.seq) || 0) + 1;
      await sb
        .from('daily_order_counters')
        .upsert({ date_key: dateKey, seq: nextSeq, updated_at: new Date().toISOString() }, { onConflict: 'date_key' });
      return nextSeq;
    });
  supabaseSeqMutexByDateKey.set(dateKey, nextPromise);
  return nextPromise;
}

export async function getSupabaseRestaurantSettings(): Promise<{
  defaultDeliveryFeePkr: number;
  taxPercent: number;
  minDeliveryOrderPkr: number;
  pauseOnlineOrders: boolean;
  pauseOnlineOrdersMessage: string;
} | null> {
  const sb = getSupabaseAdmin();
  if (!sb) return null;
  const { data, error } = await sb
    .from('restaurant_settings')
    .select('default_delivery_fee_pkr, tax_percent, min_delivery_order_pkr, pause_online_orders, pause_online_orders_message')
    .eq('id', 'default')
    .maybeSingle();
  if (error || !data) return null;
  return {
    defaultDeliveryFeePkr: Number(data.default_delivery_fee_pkr ?? 150),
    taxPercent: Number(data.tax_percent ?? 0),
    minDeliveryOrderPkr: Number(data.min_delivery_order_pkr ?? 0),
    pauseOnlineOrders: Boolean(data.pause_online_orders),
    pauseOnlineOrdersMessage: String(data.pause_online_orders_message || ''),
  };
}

let remoteUsesLegacyOrderSchema = false;

export async function findSupabaseOrderRow(orderIdOrExternalId: string): Promise<Record<string, unknown> | null> {
  const sb = getSupabaseAdmin();
  if (!sb) return null;
  const clean = String(orderIdOrExternalId || '').trim();
  if (!clean) return null;

  if (/^[a-zA-Z0-9_.:-]{1,120}$/.test(clean)) {
    const clauses = isValidUuid(clean)
      ? `id.eq.${clean},external_id.eq.${clean},idempotency_key.eq.${clean}`
      : `external_id.eq.${clean},idempotency_key.eq.${clean}`;
    const { data, error } = await sb
      .from('orders')
      .select('*, order_items(*)')
      .or(clauses)
      .limit(1)
      .maybeSingle();
    if (!error) return data ? (data as unknown as Record<string, unknown>) : null;
  }

  const { data: byExt } = await sb
    .from('orders')
    .select('*, order_items(*)')
    .eq('external_id', clean)
    .maybeSingle();
  if (byExt) return byExt as unknown as Record<string, unknown>;

  const { data: byIdem } = await sb
    .from('orders')
    .select('*, order_items(*)')
    .eq('idempotency_key', clean)
    .maybeSingle();
  return byIdem ? (byIdem as unknown as Record<string, unknown>) : null;
}

export async function getSupabaseOrderForUi(orderId: string): Promise<Record<string, unknown> | null> {
  const row = await findSupabaseOrderRow(orderId);
  return row ? mapSupabaseOrderToUiRecord(row) : null;
}

export async function listSupabaseOrdersForUi(options?: {
  orderType?: string;
  customerFirebaseUid?: string;
  includeArchived?: boolean;
  limit?: number;
}): Promise<Record<string, unknown>[]> {
  const sb = getSupabaseAdmin();
  if (!sb) return [];
  const limit = Math.max(1, Math.min(250, Number(options?.limit) || 150));
  let query = sb
    .from('orders')
    .select('*, order_items(*)')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!options?.includeArchived) {
    query = query.eq('is_archived', false);
  }
  if (options?.orderType && ['dine_in', 'takeaway', 'delivery'].includes(options.orderType)) {
    query = query.eq('order_type', options.orderType);
  }
  if (options?.customerFirebaseUid && options.customerFirebaseUid.trim()) {
    query = query.eq('customer_firebase_uid', options.customerFirebaseUid.trim());
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((row) => mapSupabaseOrderToUiRecord(row as unknown as Record<string, unknown>));
}

export async function upsertSupabaseOrderFromUiRecord(
  orderId: string,
  orderDoc: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sb = getSupabaseAdmin();
  if (!sb) {
    throw new Error('Supabase admin client is not configured.');
  }

  const cleanId = String(orderId || orderDoc.id || '').trim();
  const existing = await findSupabaseOrderRow(cleanId);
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
    orderDoc.orderSource ?? orderDoc.channel ?? existing?.order_source ?? existingMeta.orderSource ?? existingMeta.channel,
    orderType,
    orderDoc.tableId ?? existing?.table_code,
  );
  const operationalMode = resolveOperationalMode({
    operationalMode: orderDoc.operationalMode ?? existing?.operational_mode ?? existingMeta.operationalMode,
    orderSource: canonicalOrderSource,
    channel: orderDoc.channel ?? existing?.order_source,
    orderType,
    tableId: orderDoc.tableId ?? existing?.table_code,
  });
  mergedMeta.orderSource = canonicalOrderSource;
  mergedMeta.canonicalOrderSource = canonicalOrderSource;
  mergedMeta.operationalMode = operationalMode;

  const orderSource = normalizeOrderSourceForDb(
    orderDoc.orderSource ?? orderDoc.channel ?? existing?.order_source ?? existingMeta.channel,
    orderType,
    orderDoc.tableId ?? existing?.table_code,
  );
  const idempotencyKey = String(
    orderDoc.idempotencyKey || orderDoc.clientOrderId || existing?.idempotency_key || cleanId || `ord_${Date.now()}`,
  ).slice(0, 120);
  const orderNumber = String(
    orderDoc.orderNumber || existing?.order_number || existingMeta.orderNumber || cleanId.slice(-6) || 'DS-001',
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
          paymentStatus: normalizePaymentStatusForDb(orderDoc.paymentStatus ?? existing?.payment_status) as OrderRecord['paymentStatus'],
          paymentVerificationStatus: ((orderDoc.paymentVerificationStatus ?? existingMeta.paymentVerificationStatus) as OrderRecord['paymentVerificationStatus']) ?? undefined,
          riderId: (orderDoc.riderId ?? existing?.assigned_rider_uid) as string | undefined,
          automationException: (orderDoc.automationException ?? existing?.automation_exception) as string | undefined,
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
        ? (orderDoc.automationException ? String(orderDoc.automationException).slice(0, 80) : null)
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
    delivery_fee_pkr: Math.max(0, Number(orderDoc.deliveryFeePkr ?? existing?.delivery_fee_pkr ?? 0) || 0),
    extra_charges_pkr: Math.max(0, Number(orderDoc.extraChargesPkr ?? existing?.extra_charges_pkr ?? 0) || 0),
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

  const executeOrderWrite = async (payloadToSave: Record<string, unknown>) => {
    if (existing?.id) {
      return sb
        .from('orders')
        .update(payloadToSave)
        .eq('id', existing.id)
        .select('*, order_items(*)')
        .single();
    }
    return sb
      .from('orders')
      .upsert(payloadToSave, { onConflict: 'idempotency_key' })
      .select('*, order_items(*)')
      .single();
  };

  const buildLegacyOrderPayload = (): Record<string, unknown> => {
    const legacyPayload: Record<string, unknown> = {
      ...rowPayload,
      order_source: normalizeOrderSourceForLegacyDb(orderSource),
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
    return legacyPayload;
  };

  let savedRow: Record<string, unknown>;
  const firstAttempt = await executeOrderWrite(
    remoteUsesLegacyOrderSchema ? buildLegacyOrderPayload() : rowPayload,
  );
  if (!firstAttempt.error && firstAttempt.data) {
    savedRow = firstAttempt.data as unknown as Record<string, unknown>;
  } else {
    const errText = `${firstAttempt.error?.code || ''} ${firstAttempt.error?.message || ''}`;
    // Safe fallback if remote Supabase SQL Editor has not executed migration 0005 yet
    if (
      !remoteUsesLegacyOrderSchema &&
      /23514|42703|PGRST204|order_source|operational_mode|automation_state/i.test(errText)
    ) {
      remoteUsesLegacyOrderSchema = true;
      const retryAttempt = await executeOrderWrite(buildLegacyOrderPayload());
      if (retryAttempt.error || !retryAttempt.data) {
        throw retryAttempt.error || firstAttempt.error || new Error('Failed to persist Supabase order');
      }
      savedRow = retryAttempt.data as unknown as Record<string, unknown>;
    } else {
      throw firstAttempt.error || new Error('Failed to persist Supabase order');
    }
  }

  // Sync normalized order_items on initial creation or when items array explicitly updated
  const itemsList = Array.isArray(orderDoc.items) ? (orderDoc.items as Array<Record<string, unknown>>) : [];
  const existingItemCount = Array.isArray(existing?.order_items) ? existing.order_items.length : 0;
  const shouldSyncOrderItems =
    Boolean(savedRow.id) &&
    itemsList.length > 0 &&
    (!existing ||
      orderDoc.syncOrderItems === true ||
      existingItemCount === 0 ||
      existingItemCount !== itemsList.length);
  if (shouldSyncOrderItems && savedRow.id) {
    const normalizedItems = itemsList.slice(0, 100).map((it, idx) => {
      const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
      const unitPrice = Math.max(0, Math.round(Number(it.unitPricePkr ?? it.pricePkr ?? 0) || 0));
      const lineTotal = Math.max(0, Math.round(Number(it.lineTotalPkr ?? unitPrice * qty) || 0));
      const rawItemId = it.itemId ? String(it.itemId).trim().slice(0, 120) : '';
      const lineId = String(it.lineId || `${String(savedRow.external_id || savedRow.id)}_line_${idx + 1}`).slice(0, 120);
      return {
        order_id: savedRow.id,
        line_id: lineId,
        item_external_id: rawItemId || lineId,
        menu_item_id: isValidUuid(rawItemId) ? rawItemId : null,
        name: String(it.name || 'Menu Item').trim().slice(0, 160),
        variant_label: it.variantLabel ? String(it.variantLabel).trim().slice(0, 80) : null,
        modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
        unit_price_pkr: unitPrice,
        quantity: qty,
        line_total_pkr: lineTotal,
        notes: it.notes ? String(it.notes).trim().slice(0, 240) : null,
      };
    });
    if (existing) {
      await sb.from('order_items').delete().eq('order_id', savedRow.id);
    }
    const { error: itemsErr } = await sb.from('order_items').insert(normalizedItems);
    if (itemsErr) {
      console.warn('[SupabaseOrders] order_items sync warning:', itemsErr.message);
    }
  }

  // Log status change in order_status_history when created or status changed
  const prevStatus = existing ? String(existing.status || '') : null;
  if ((!existing || prevStatus !== canonicalStatus) && savedRow.id) {
    await sb
      .from('order_status_history')
      .insert({
        order_id: savedRow.id,
        previous_status: prevStatus,
        new_status: canonicalStatus,
        actor_firebase_uid:
          typeof orderDoc.updatedBy === 'string'
            ? orderDoc.updatedBy.slice(0, 120)
            : typeof orderDoc.customerUid === 'string'
              ? orderDoc.customerUid.slice(0, 120)
              : null,
        actor_role: existing ? 'staff' : 'customer',
        reason: existing ? 'Order status synced' : 'Order created',
      })
      .then(() => {});
  }

  return mapSupabaseOrderToUiRecord(savedRow);
}

export async function deleteSupabaseOrder(orderId: string): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const existing = await findSupabaseOrderRow(orderId);
  if (!existing?.id) return;
  const { error } = await sb.from('orders').delete().eq('id', existing.id);
  if (error) throw error;
}

export async function addSupabaseOrderEvent(
  orderId: string,
  eventData: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Supabase admin client is not configured.');
  const existing = await findSupabaseOrderRow(orderId);
  if (existing?.id) {
    await sb.from('order_status_history').insert({
      order_id: existing.id,
      previous_status: existing.status ? String(existing.status) : null,
      new_status: String(eventData.eventType || eventData.status || existing.status || 'UPDATED'),
      actor_firebase_uid: eventData.actorUid ? String(eventData.actorUid).slice(0, 120) : null,
      actor_role: eventData.actorRole ? String(eventData.actorRole).slice(0, 40) : 'staff',
      actor_name: eventData.actorName ? String(eventData.actorName).slice(0, 120) : null,
      reason: eventData.note ? String(eventData.note).slice(0, 240) : null,
      metadata: eventData,
    });
  }
  await sb.from('activity_logs').insert({
    actor_firebase_uid: eventData.actorUid ? String(eventData.actorUid).slice(0, 120) : null,
    actor_role: eventData.actorRole ? String(eventData.actorRole).slice(0, 40) : 'staff',
    action: String(eventData.eventType || 'ORDER_EVENT').slice(0, 80),
    entity_type: 'orders',
    entity_id: String(existing?.id || orderId),
    details: eventData,
  });
  return { ok: true, orderId, ...eventData };
}

export async function getSupabasePublicOrderTracking(orderId: string): Promise<Record<string, unknown> | null> {
  const ui = await getSupabaseOrderForUi(orderId);
  if (!ui) return null;

  let riderId = String(ui.riderId || '').trim() || undefined;
  let riderName = String(ui.riderName || '').trim() || undefined;
  let riderPhone = String(ui.riderPhone || '').trim() || undefined;
  let riderLat = toFiniteCoord(ui.riderLat);
  let riderLng = toFiniteCoord(ui.riderLng);
  let riderLocationUpdatedAt =
    typeof ui.riderLocationUpdatedAt === 'string' && ui.riderLocationUpdatedAt.trim()
      ? ui.riderLocationUpdatedAt.trim()
      : undefined;
  const deliveryLat = toFiniteCoord(ui.deliveryLat);
  const deliveryLng = toFiniteCoord(ui.deliveryLng);

  const statusLower = String(ui.status || '').toLowerCase();
  const isFinished =
    statusLower === 'delivered' || statusLower === 'completed' || statusLower === 'cancelled';

  const sb = getSupabaseAdmin();
  if (sb && !isFinished && (riderId || riderName)) {
    try {
      // Backfill rider identity/phone from rider_assignments if missing on order row
      if (!riderId || !riderPhone || !riderName) {
        const orderRow = await findSupabaseOrderRow(orderId);
        if (orderRow?.id) {
          const { data: assignRow } = await sb
            .from('rider_assignments')
            .select('rider_firebase_uid, rider_name, rider_phone, status, assigned_at')
            .eq('order_id', orderRow.id)
            .in('status', ['assigned', 'accepted', 'picked_up'])
            .order('assigned_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (assignRow) {
            if (!riderId && assignRow.rider_firebase_uid) {
              riderId = String(assignRow.rider_firebase_uid).trim() || undefined;
            }
            if (!riderName && assignRow.rider_name) {
              riderName = String(assignRow.rider_name).trim() || undefined;
            }
            if (!riderPhone && assignRow.rider_phone) {
              riderPhone = String(assignRow.rider_phone).trim() || undefined;
            }
          }
        }
      }

      // Enrich phone & freshest live GPS from rider_availability
      if (riderId) {
        const { data: raRow } = await sb
          .from('rider_availability')
          .select('rider_name, rider_phone, last_lat, last_lng, last_seen_at, updated_at')
          .eq('firebase_uid', riderId)
          .maybeSingle();
        if (raRow) {
          if (!riderName && raRow.rider_name) {
            riderName = String(raRow.rider_name).trim() || undefined;
          }
          if (!riderPhone && raRow.rider_phone) {
            riderPhone = String(raRow.rider_phone).trim() || undefined;
          }
          const raLat = toFiniteCoord(raRow.last_lat);
          const raLng = toFiniteCoord(raRow.last_lng);
          const raUpdatedAt = String(raRow.last_seen_at || raRow.updated_at || '').trim() || undefined;
          if (raLat !== undefined && raLng !== undefined) {
            const currentTs = riderLocationUpdatedAt ? Date.parse(riderLocationUpdatedAt) : 0;
            const raTs = raUpdatedAt ? Date.parse(raUpdatedAt) : 0;
            if (riderLat === undefined || riderLng === undefined || raTs >= currentTs) {
              riderLat = raLat;
              riderLng = raLng;
              riderLocationUpdatedAt = raUpdatedAt || riderLocationUpdatedAt;
            }
          }
        }
      }
    } catch {
      // Non-fatal: keep base order tracking data if enrichment table unavailable
    }
  }

  const riderLocationMapUrl =
    riderLat !== undefined && riderLng !== undefined
      ? `https://www.google.com/maps?q=${riderLat},${riderLng}`
      : typeof ui.riderLocationMapUrl === 'string'
        ? ui.riderLocationMapUrl
        : undefined;

  // Never show stale NO_AVAILABLE_RIDER warning once a rider is assigned
  const rawException = ui.automationException ? String(ui.automationException) : undefined;
  const automationException =
    rawException === 'NO_AVAILABLE_RIDER' && (riderId || riderName) ? undefined : rawException;

  return {
    id: ui.id,
    orderId: ui.id,
    orderNumber: ui.orderNumber,
    status: ui.status,
    orderType: ui.orderType,
    orderSource: ui.orderSource,
    operationalMode: ui.operationalMode,
    automationState: ui.automationState,
    autoAcceptedAt: ui.autoAcceptedAt,
    kitchenPrintedAt: ui.kitchenPrintedAt,
    prepTargetMinutes: ui.prepTargetMinutes,
    prepStartedAt: ui.prepStartedAt,
    prepReadyAt: ui.prepReadyAt,
    prepExtendedMinutes: ui.prepExtendedMinutes,
    automationException,
    customerName: ui.customerName,
    tableLabel: ui.tableLabel,
    riderId,
    riderName,
    riderPhone,
    riderLat: !isFinished ? riderLat : undefined,
    riderLng: !isFinished ? riderLng : undefined,
    riderLocationUpdatedAt: !isFinished ? riderLocationUpdatedAt : undefined,
    riderLocationMapUrl: !isFinished ? riderLocationMapUrl : undefined,
    deliveryLat,
    deliveryLng,
    locationMapUrl: ui.locationMapUrl,
    subtotalPkr: ui.subtotalPkr,
    deliveryFeePkr: ui.deliveryFeePkr,
    taxPkr: ui.taxPkr,
    discountPkr: ui.discountPkr,
    totalPkr: ui.totalPkr,
    paymentMethod: ui.paymentMethod,
    paymentStatus: ui.paymentStatus,
    paymentVerificationStatus: ui.paymentVerificationStatus,
    paymentRejectedReason: ui.paymentRejectedReason,
    cancelReason: ui.cancelReason,
    operationalState: ui.operationalState,
    riderAcceptedAt: ui.riderAcceptedAt,
    dispatchedAt: ui.dispatchedAt,
    deliveredAt: ui.deliveredAt,
    completedAt: ui.completedAt,
    riderFailureReason: ui.riderFailureReason,
    items: ui.items,
    createdAt: ui.createdAt,
    updatedAt: ui.updatedAt,
  };
}

export async function syncActiveRiderGpsToSupabaseOrders(params: {
  riderUid: string;
  riderName?: string | null;
  riderPhone?: string | null;
  lat: number;
  lng: number;
  updatedAt?: string;
  orderIds?: string[];
}): Promise<number> {
  const sb = getSupabaseAdmin();
  if (!sb) return 0;
  const riderUid = String(params.riderUid || '').trim();
  const lat = toFiniteCoord(params.lat);
  const lng = toFiniteCoord(params.lng);
  if (!riderUid || lat === undefined || lng === undefined) return 0;

  const updatedAt = params.updatedAt || new Date().toISOString();
  const riderLocationMapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
  const cleanPhone = params.riderPhone ? String(params.riderPhone).trim().slice(0, 40) : '';
  const cleanName = params.riderName ? String(params.riderName).trim().slice(0, 120) : '';

  try {
    const targetIds = new Set<string>(
      Array.isArray(params.orderIds) ? params.orderIds.map((id) => String(id || '').trim()).filter(Boolean) : [],
    );
    const { data: activeRows } = await sb
      .from('orders')
      .select('id, external_id, assigned_rider_uid, assigned_rider_name, assigned_rider_phone, status, metadata')
      .eq('assigned_rider_uid', riderUid)
      .not('status', 'in', '(delivered,completed,cancelled)')
      .limit(20);

    const rowsToUpdate = new Map<string, Record<string, unknown>>();
    for (const r of (activeRows || []) as Array<Record<string, unknown>>) {
      if (r.id) rowsToUpdate.set(String(r.id), r);
    }

    for (const extId of targetIds) {
      const found = await findSupabaseOrderRow(extId);
      if (found?.id) {
        const st = String(found.status || '').toLowerCase();
        if (!['delivered', 'completed', 'cancelled'].includes(st)) {
          rowsToUpdate.set(String(found.id), found);
        }
      }
    }

    let updatedCount = 0;
    for (const [rowId, row] of rowsToUpdate.entries()) {
      const prevMeta =
        row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {};
      const nextMeta: Record<string, unknown> = {
        ...prevMeta,
        riderId: row.assigned_rider_uid || riderUid,
        riderName: cleanName || row.assigned_rider_name || prevMeta.riderName,
        ...(cleanPhone ? { riderPhone: cleanPhone } : {}),
        riderLat: lat,
        riderLng: lng,
        riderLocationUpdatedAt: updatedAt,
        riderLocationMapUrl,
      };
      const patch: Record<string, unknown> = {
        metadata: nextMeta,
        updated_at: updatedAt,
      };
      if (cleanPhone && !row.assigned_rider_phone) patch.assigned_rider_phone = cleanPhone;
      if (cleanName && !row.assigned_rider_name) patch.assigned_rider_name = cleanName;
      const { error } = await sb.from('orders').update(patch).eq('id', rowId);
      if (!error) updatedCount += 1;
    }
    return updatedCount;
  } catch {
    return 0;
  }
}

export async function syncActiveRiderPhoneToSupabaseOrders(params: {
  riderUid: string;
  riderName?: string | null;
  riderPhone: string;
  updatedAt?: string;
  orderIds?: string[];
}): Promise<number> {
  const sb = getSupabaseAdmin();
  if (!sb) return 0;
  const riderUid = String(params.riderUid || '').trim();
  const cleanPhone = String(params.riderPhone || '').trim().slice(0, 40);
  if (!riderUid || !cleanPhone) return 0;
  const cleanName = params.riderName ? String(params.riderName).trim().slice(0, 120) : '';
  const updatedAt = params.updatedAt || new Date().toISOString();

  try {
    const targetIds = new Set<string>(
      Array.isArray(params.orderIds) ? params.orderIds.map((id) => String(id || '').trim()).filter(Boolean) : [],
    );
    const { data: activeRows } = await sb
      .from('orders')
      .select('id, external_id, assigned_rider_uid, assigned_rider_name, assigned_rider_phone, status, metadata')
      .eq('assigned_rider_uid', riderUid)
      .not('status', 'in', '(delivered,completed,cancelled)')
      .limit(20);

    const rowsToUpdate = new Map<string, Record<string, unknown>>();
    for (const r of (activeRows || []) as Array<Record<string, unknown>>) {
      if (r.id) rowsToUpdate.set(String(r.id), r);
    }

    for (const extId of targetIds) {
      const found = await findSupabaseOrderRow(extId);
      if (found?.id) {
        const st = String(found.status || '').toLowerCase();
        const rowRiderUid = String(found.assigned_rider_uid || '').trim();
        if (!['delivered', 'completed', 'cancelled'].includes(st) && (!rowRiderUid || rowRiderUid === riderUid)) {
          rowsToUpdate.set(String(found.id), found);
        }
      }
    }

    let updatedCount = 0;
    for (const [rowId, row] of rowsToUpdate.entries()) {
      const prevMeta =
        row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {};
      const patch: Record<string, unknown> = {
        assigned_rider_phone: cleanPhone,
        metadata: {
          ...prevMeta,
          riderPhone: cleanPhone,
          ...(cleanName ? { riderName: cleanName } : {}),
        },
        updated_at: updatedAt,
      };
      if (cleanName && !row.assigned_rider_name) patch.assigned_rider_name = cleanName;
      const { error } = await sb.from('orders').update(patch).eq('id', rowId);
      if (!error) updatedCount += 1;
    }
    return updatedCount;
  } catch {
    return 0;
  }
}

export async function listSupabaseRiderAssignmentsForUi(riderId?: string): Promise<Record<string, unknown>[]> {
  const sb = getSupabaseAdmin();
  if (!sb) return [];
  let query = sb
    .from('rider_delivery_assignments')
    .select('*')
    .order('assigned_at', { ascending: false })
    .limit(100);
  if (riderId && riderId.trim()) {
    query = query.eq('rider_firebase_uid', riderId.trim());
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((row) => sanitizeRiderAssignmentRecord(row as Record<string, unknown>));
}

export function extractMissingSchemaColumn(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(e.code || '');
  const text = `${String(e.message || '')} ${String(e.details || '')}`;
  if (code !== 'PGRST204' && code !== '42703' && !/schema cache|does not exist/i.test(text)) {
    return null;
  }
  const patterns = [
    /Could not find the '([a-zA-Z0-9_]+)' column/i,
    /column "([a-zA-Z0-9_]+)" of relation/i,
    /column [a-zA-Z0-9_]+\.([a-zA-Z0-9_]+) does not exist/i,
    /column "([a-zA-Z0-9_]+)" does not exist/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function extractNotNullSchemaColumn(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(e.code || '');
  const text = `${String(e.message || '')} ${String(e.details || '')}`;
  if (code !== '23502' && !/null value in column/i.test(text)) return null;
  const m = text.match(/null value in column "([a-zA-Z0-9_]+)"/i);
  return m?.[1] || null;
}

function inferOrderIdFromAssignmentId(assignmentId: string, payload: Record<string, unknown>): string {
  const direct = String(payload.orderId || payload.order_id || '').trim();
  if (direct) return direct;
  const clean = String(assignmentId || '').trim();
  return clean.startsWith('assign_') ? clean.slice(7).trim() : '';
}

const OPTIONAL_RIDER_ASSIGNMENT_COLS = new Set([
  'rider_name',
  'rider_phone',
  'customer_name',
  'customer_phone',
  'delivery_address',
  'delivery_instructions',
  'delivery_lat',
  'delivery_lng',
  'location_map_url',
  'failure_reason',
  'decline_reason',
  'accepted_at',
  'picked_up_at',
  'delivered_at',
  'assigned_by_uid',
  'updated_at',
]);

interface LegacyRiderLookupMeta {
  riderUid?: string;
  riderDocId?: string;
  riderPhone?: string;
  riderName?: string;
  riderEmail?: string;
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = String(e.code || '');
  const msg = String(e.message || '');
  return code === '42P01' || code === 'PGRST205' || /could not find the table|relation .* does not exist/i.test(msg);
}

export async function resolveOrEnsureLegacyRiderId(
  sb: SupabaseClient,
  meta: LegacyRiderLookupMeta | undefined,
  options?: { preferProfiles?: boolean; skipRawUuid?: boolean },
): Promise<string | null> {
  if (!meta) return null;
  const riderUid = String(meta.riderUid || '').trim();
  const riderDocId = String(meta.riderDocId || '').trim();
  const riderPhone = String(meta.riderPhone || '').trim();
  const riderEmail = String(meta.riderEmail || '').trim().toLowerCase();
  const riderName = String(meta.riderName || 'Rider').trim().slice(0, 120) || 'Rider';

  if (!options?.skipRawUuid) {
    if (riderUid && isValidUuid(riderUid)) return riderUid;
    if (riderDocId && isValidUuid(riderDocId)) return riderDocId;
  }

  const lookupInTable = async (table: 'riders' | 'profiles'): Promise<{ id: string | null; tableMissing: boolean; uidColMissing?: boolean }> => {
    const checkCol = async (col: string, val: string): Promise<{ id: string | null; tableMissing: boolean; colMissing: boolean }> => {
      if (!val) return { id: null, tableMissing: false, colMissing: false };
      const { data, error } = await sb.from(table).select('id').eq(col, val).limit(1).maybeSingle();
      if (error) {
        return {
          id: null,
          tableMissing: isMissingTableError(error),
          colMissing: extractMissingSchemaColumn(error) === col,
        };
      }
      return { id: data?.id ? String(data.id) : null, tableMissing: false, colMissing: false };
    };

    const byUid = await checkCol('firebase_uid', riderUid);
    if (byUid.tableMissing) return { id: null, tableMissing: true };
    if (byUid.id) return { id: byUid.id, tableMissing: false, uidColMissing: byUid.colMissing };

    if (riderEmail) {
      const byEmail = await checkCol('email', riderEmail);
      if (byEmail.id) return { id: byEmail.id, tableMissing: false, uidColMissing: byUid.colMissing };
    }
    if (riderPhone) {
      const byPhone = await checkCol('phone', riderPhone);
      if (byPhone.id) return { id: byPhone.id, tableMissing: false, uidColMissing: byUid.colMissing };
    }
    if (table === 'riders' && byUid.colMissing && riderName && riderName !== 'Rider') {
      const { data: byName } = await sb
        .from('riders')
        .select('id')
        .ilike('name', riderName)
        .limit(1)
        .maybeSingle();
      if (byName?.id) return { id: String(byName.id), tableMissing: false, uidColMissing: true };
    }
    return { id: null, tableMissing: false, uidColMissing: byUid.colMissing };
  };

  const ensureInProfiles = async (): Promise<string | null> => {
    const found = await lookupInTable('profiles');
    if (found.id) return found.id;
    if (found.tableMissing || !riderUid) return null;

    const working: Record<string, unknown> = {
      firebase_uid: riderUid,
      display_name: riderName,
      is_active: true,
    };
    if (riderEmail) working.email = riderEmail;
    if (riderPhone) working.phone = riderPhone;

    const triedStatuses = new Set<string>();
    for (let i = 0; i < 10; i += 1) {
      const { data, error } = await sb.from('profiles').insert(working).select('id').single();
      if (!error && data?.id) return String(data.id);
      const errObj = (error || {}) as { code?: unknown; message?: unknown; details?: unknown };
      const errCode = String(errObj.code || '');
      const errText = `${String(errObj.message || '')} ${String(errObj.details || '')}`;
      if (errCode === '23505') {
        const retry = await lookupInTable('profiles');
        if (retry.id) return retry.id;
        // Unique conflict on email or phone belonging to another row -> drop and retry insert
        if (/email/i.test(errText) && 'email' in working) {
          delete working.email;
          continue;
        }
        if (/phone/i.test(errText) && 'phone' in working) {
          delete working.phone;
          continue;
        }
      }
      const missingCol = extractMissingSchemaColumn(error);
      if (missingCol && missingCol in working && missingCol !== 'firebase_uid') {
        delete working[missingCol];
        continue;
      }
      const notNullCol = extractNotNullSchemaColumn(error);
      if (notNullCol && (working[notNullCol] === undefined || working[notNullCol] === null)) {
        if (notNullCol === 'id') working.id = crypto.randomUUID();
        else if (['name', 'full_name', 'display_name'].includes(notNullCol)) working[notNullCol] = riderName;
        else if (notNullCol === 'email') working.email = riderEmail || `rider_${riderUid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}@rider.local`;
        else if (notNullCol === 'phone') working.phone = riderPhone || '';
        else if (notNullCol === 'role') working.role = 'rider';
        else working[notNullCol] = '';
        continue;
      }
      if (errCode === '23514' && 'role' in working && !triedStatuses.has('drop_role')) {
        triedStatuses.add('drop_role');
        delete working.role;
        continue;
      }
      if (errCode === '23503' && /profiles_id_fkey|table "users"/i.test(errText)) {
        // Legacy profiles.id references auth.users(id), so random UUID inserts cannot succeed.
        // Skip silently and let caller resolve via public.riders or existing rows.
        return null;
      }
      console.warn(
        '[SupabaseAdmin] ensureInProfiles failed:',
        JSON.stringify({ code: errCode, message: errObj.message, details: errObj.details, riderUid }),
      );
      break;
    }
    return null;
  };

  const ensureInRiders = async (): Promise<string | null> => {
    const found = await lookupInTable('riders');
    if (found.id) return found.id;
    if (found.tableMissing || !riderUid) return null;

    const working: Record<string, unknown> = {
      name: riderName,
      status: 'approved',
    };
    if (!found.uidColMissing) working.firebase_uid = riderUid;
    if (riderPhone) working.phone = riderPhone;
    if (riderEmail) working.email = riderEmail;

    const triedStatuses = new Set<string>(['approved']);
    for (let i = 0; i < 12; i += 1) {
      const { data, error } = await sb.from('riders').insert(working).select('id').single();
      if (!error && data?.id) return String(data.id);
      const errObj = (error || {}) as { code?: unknown; message?: unknown; details?: unknown };
      const errCode = String(errObj.code || '');
      const errText = `${String(errObj.message || '')} ${String(errObj.details || '')}`;
      if (errCode === '23505') {
        const retry = await lookupInTable('riders');
        if (retry.id) return retry.id;
        // Unique conflict on email/phone -> drop colliding field and retry insert
        if (/email/i.test(errText) && 'email' in working) {
          delete working.email;
          continue;
        }
        if (/phone/i.test(errText) && 'phone' in working) {
          delete working.phone;
          continue;
        }
      }
      const missingCol = extractMissingSchemaColumn(error);
      if (missingCol && missingCol in working) {
        delete working[missingCol];
        continue;
      }
      const notNullCol = extractNotNullSchemaColumn(error);
      if (notNullCol && (working[notNullCol] === undefined || working[notNullCol] === null)) {
        if (notNullCol === 'id') working.id = crypto.randomUUID();
        else if (['name', 'full_name', 'display_name'].includes(notNullCol)) working[notNullCol] = riderName;
        else if (notNullCol === 'phone') working.phone = riderPhone || '';
        else if (notNullCol === 'email') working.email = riderEmail || `rider_${riderUid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}@rider.local`;
        else if (notNullCol === 'role') working.role = 'rider';
        else if (notNullCol === 'vehicle_type') working.vehicle_type = 'Bike';
        else if (notNullCol === 'plate_number') working.plate_number = '';
        else if (notNullCol === 'is_online') working.is_online = false;
        else if (notNullCol === 'is_active') working.is_active = true;
        else if (notNullCol === 'total_deliveries') working.total_deliveries = 0;
        else if (notNullCol === 'status') working.status = 'approved';
        else working[notNullCol] = '';
        continue;
      }
      if (errCode === '23514' && 'status' in working) {
        if (!triedStatuses.has('active')) {
          triedStatuses.add('active');
          working.status = 'active';
          continue;
        }
        delete working.status;
        continue;
      }
      if (errCode === '23503') {
        // Legacy riders row may reference profiles(id)
        const profileUuid = await ensureInProfiles();
        if (profileUuid && working.profile_id === undefined) {
          working.profile_id = profileUuid;
          continue;
        }
      }
      console.warn(
        '[SupabaseAdmin] ensureInRiders failed:',
        JSON.stringify({ code: errCode, message: errObj.message, details: errObj.details, riderUid }),
      );
      break;
    }
    return null;
  };

  if (options?.preferProfiles) {
    const profileId = await ensureInProfiles();
    if (profileId) return profileId;
  }

  const ridersId = await ensureInRiders();
  if (ridersId) return ridersId;

  const fallbackProfileId = await ensureInProfiles();
  if (fallbackProfileId) return fallbackProfileId;

  return null;
}

async function executeRiderAssignmentWriteWithCompat(
  sb: SupabaseClient,
  mode: 'insert' | 'update',
  initialPayload: Record<string, unknown>,
  matchId?: string,
  meta?: LegacyRiderLookupMeta,
): Promise<{ data: Record<string, unknown> | null; error: unknown }> {
  const working: Record<string, unknown> = { ...initialPayload };
  const triedStatuses = new Set<string>([String(working.status || '')]);
  const triedRiderIds = new Set<string>();
  let preferProfilesForRiderId = false;

  for (let attempt = 0; attempt < 14; attempt += 1) {
    const query =
      mode === 'update' && matchId
        ? sb.from('rider_assignments').update(working).eq('id', matchId).select('*').maybeSingle()
        : sb.from('rider_assignments').insert(working).select('*').single();
    const { data, error } = await query;
    if (!error) {
      return { data: (data as Record<string, unknown> | null) || working, error: null };
    }

    const errCode = String((error as { code?: unknown }).code || '');
    const errText = `${errCode} ${String((error as { message?: unknown }).message || '')} ${String((error as { details?: unknown }).details || '')}`;

    // 1. Missing column in live schema cache / legacy table -> strip optional column and retry
    const missingCol = extractMissingSchemaColumn(error);
    if (missingCol && missingCol in working && OPTIONAL_RIDER_ASSIGNMENT_COLS.has(missingCol)) {
      delete working[missingCol];
      continue;
    }

    // 2. Legacy NOT NULL column violation -> apply non-financial safe default or ensure rider UUID
    const notNullCol = extractNotNullSchemaColumn(error);
    if (notNullCol) {
      if (
        ['rider_name', 'rider_phone', 'customer_name', 'customer_phone', 'delivery_address', 'order_number'].includes(notNullCol) &&
        working[notNullCol] !== ''
      ) {
        working[notNullCol] = String(working[notNullCol] ?? '');
        continue;
      }
      if (notNullCol === 'total_pkr' && working.total_pkr === undefined) {
        working.total_pkr = 0;
        continue;
      }
      if (notNullCol === 'rider_id' && (working.rider_id == null || working.rider_id === '')) {
        const resolvedRiderUuid =
          (await resolveOrEnsureLegacyRiderId(sb, meta, {
            preferProfiles: preferProfilesForRiderId,
          })) ||
          (!preferProfilesForRiderId
            ? await resolveOrEnsureLegacyRiderId(sb, meta, { preferProfiles: true })
            : null);
        if (resolvedRiderUuid && !triedRiderIds.has(resolvedRiderUuid)) {
          triedRiderIds.add(resolvedRiderUuid);
          working.rider_id = resolvedRiderUuid;
          continue;
        }
      }
    }

    // 2b. Foreign-key violation on rider_id -> switch between public.riders and public.profiles
    if (errCode === '23503' && /rider_id/i.test(errText)) {
      if (/profiles/i.test(errText) && !preferProfilesForRiderId) {
        preferProfilesForRiderId = true;
      }
      const altUuid = await resolveOrEnsureLegacyRiderId(sb, meta, {
        preferProfiles: preferProfilesForRiderId || /profiles/i.test(errText),
        skipRawUuid: true,
      });
      if (altUuid && !triedRiderIds.has(altUuid)) {
        triedRiderIds.add(altUuid);
        working.rider_id = altUuid;
        continue;
      }
    }

    // 3. Legacy status CHECK constraint mismatch -> fall back to broadly accepted value
    if (errCode === '23514' || /status.*check/i.test(errText)) {
      const curStatus = String(working.status || '');
      const fallback =
        curStatus === 'declined'
          ? 'failed'
          : curStatus === 'failed'
            ? 'cancelled'
            : null;
      if (fallback && !triedStatuses.has(fallback)) {
        triedStatuses.add(fallback);
        working.status = fallback;
        continue;
      }
    }

    return { data: null, error };
  }

  return { data: null, error: new Error('Exceeded compatibility retries saving rider assignment.') };
}

export async function upsertSupabaseRiderAssignmentFromUi(
  assignmentId: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Supabase admin client is not configured.');
  const rawOrderId = inferOrderIdFromAssignmentId(assignmentId, payload);
  const orderRow = rawOrderId ? await findSupabaseOrderRow(rawOrderId) : null;
  if (!orderRow?.id) {
    return sanitizeRiderAssignmentRecord({ id: assignmentId, ...payload });
  }
  const riderUid = String(payload.riderId || payload.riderFirebaseUid || payload.rider_firebase_uid || '').trim();
  if (!riderUid) {
    return sanitizeRiderAssignmentRecord({ id: assignmentId, ...payload });
  }
  const rawStatus = String(payload.status || 'assigned').trim().toLowerCase();
  const safeStatus = ['assigned', 'accepted', 'picked_up', 'delivered', 'failed', 'declined', 'cancelled'].includes(
    rawStatus,
  )
    ? rawStatus
    : rawStatus === 'delivery_failed'
      ? 'failed'
      : rawStatus === 'arrived_restaurant'
        ? 'accepted'
        : rawStatus === 'arrived_customer' || rawStatus === 'on_way' || rawStatus === 'out_for_delivery'
          ? 'picked_up'
          : 'assigned';

  const riderName = payload.riderName ? String(payload.riderName).slice(0, 120) : '';
  const riderPhone = payload.riderPhone ? String(payload.riderPhone).slice(0, 40) : '';
  const customerName = payload.customerName
    ? String(payload.customerName).slice(0, 120)
    : String(orderRow.customer_name || '');
  const customerPhone = payload.customerPhone
    ? String(payload.customerPhone).slice(0, 40)
    : String(orderRow.customer_phone || '');
  const deliveryAddress = payload.deliveryAddress
    ? String(payload.deliveryAddress).slice(0, 300)
    : String(orderRow.delivery_address || '');

  // Use empty string defaults for common legacy NOT NULL text columns so Postgres DEFAULT '' is never overridden with NULL.
  const writeRow: Record<string, unknown> = {
    order_id: orderRow.id,
    order_number: String(payload.orderNumber || orderRow.order_number || '').slice(0, 60),
    rider_firebase_uid: riderUid,
    rider_name: riderName,
    rider_phone: riderPhone,
    customer_name: customerName,
    customer_phone: customerPhone,
    delivery_address: deliveryAddress,
    status: safeStatus,
    updated_at: new Date().toISOString(),
  };

  const instructions = payload.deliveryInstructions
    ? String(payload.deliveryInstructions).slice(0, 240)
    : orderRow.delivery_instructions
      ? String(orderRow.delivery_instructions).slice(0, 240)
      : '';
  if (instructions) writeRow.delivery_instructions = instructions;

  const lat =
    typeof payload.deliveryLat === 'number' && Number.isFinite(payload.deliveryLat)
      ? payload.deliveryLat
      : typeof orderRow.delivery_lat === 'number' && Number.isFinite(orderRow.delivery_lat)
        ? orderRow.delivery_lat
        : undefined;
  const lng =
    typeof payload.deliveryLng === 'number' && Number.isFinite(payload.deliveryLng)
      ? payload.deliveryLng
      : typeof orderRow.delivery_lng === 'number' && Number.isFinite(orderRow.delivery_lng)
        ? orderRow.delivery_lng
        : undefined;
  if (lat !== undefined) writeRow.delivery_lat = lat;
  if (lng !== undefined) writeRow.delivery_lng = lng;

  const mapUrl = payload.locationMapUrl
    ? String(payload.locationMapUrl).slice(0, 500)
    : orderRow.location_map_url
      ? String(orderRow.location_map_url).slice(0, 500)
      : '';
  if (mapUrl) writeRow.location_map_url = mapUrl;

  if (payload.failureReason) writeRow.failure_reason = String(payload.failureReason).slice(0, 240);
  if (payload.declineReason) writeRow.decline_reason = String(payload.declineReason).slice(0, 240);
  if (payload.acceptedAt) writeRow.accepted_at = String(payload.acceptedAt);
  if (payload.pickedUpAt) writeRow.picked_up_at = String(payload.pickedUpAt);
  if (payload.deliveredAt) writeRow.delivered_at = String(payload.deliveredAt);

  // Select-then-update-or-insert avoids Postgres 42P10 when live schema has a partial unique index
  // (e.g. WHERE rider_firebase_uid IS NOT NULL from migration 0008) instead of a full UNIQUE constraint.
  const findExisting = async (byOrderOnly = false): Promise<{ id?: string } | null> => {
    let q = sb.from('rider_assignments').select('id').eq('order_id', orderRow.id);
    if (!byOrderOnly) {
      q = q.eq('rider_firebase_uid', riderUid);
    }
    const { data: rows } = await q.limit(1);
    const first = Array.isArray(rows) ? (rows[0] as { id?: string } | undefined) : undefined;
    return first?.id ? first : null;
  };

  let existing = await findExisting(false);
  if (!existing?.id && isValidUuid(assignmentId)) {
    existing = { id: assignmentId };
  }

  const riderEmail = payload.riderEmail ? String(payload.riderEmail).trim().toLowerCase().slice(0, 160) : '';
  const riderDocId = payload.riderDocId ? String(payload.riderDocId).trim() : '';
  const meta: LegacyRiderLookupMeta = {
    riderUid,
    riderDocId: riderDocId || undefined,
    riderPhone: riderPhone || undefined,
    riderName: riderName || undefined,
    riderEmail: riderEmail || undefined,
  };
  let savedRow: Record<string, unknown> | null = null;

  if (existing?.id) {
    const upd = await executeRiderAssignmentWriteWithCompat(sb, 'update', writeRow, existing.id, meta);
    if (upd.error) throw upd.error;
    savedRow = upd.data;
  } else {
    const ins = await executeRiderAssignmentWriteWithCompat(sb, 'insert', writeRow, undefined, meta);
    if (!ins.error) {
      savedRow = ins.data;
    } else if (String((ins.error as { code?: unknown }).code || '') === '23505') {
      // Unique conflict race or legacy UNIQUE(order_id) -> re-lookup and update existing row
      const conflictRow = (await findExisting(false)) || (await findExisting(true));
      if (!conflictRow?.id) throw ins.error;
      const upd = await executeRiderAssignmentWriteWithCompat(sb, 'update', writeRow, conflictRow.id, meta);
      if (upd.error) throw upd.error;
      savedRow = upd.data;
    } else {
      throw ins.error;
    }
  }

  // Keep authoritative orders.assigned_rider_* synchronized for Rider & Counter portals
  if (safeStatus === 'assigned' || safeStatus === 'accepted' || safeStatus === 'picked_up') {
    const { error: orderSyncErr } = await sb
      .from('orders')
      .update({
        assigned_rider_uid: riderUid,
        assigned_rider_name: riderName || null,
        assigned_rider_phone: riderPhone || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderRow.id);
    if (orderSyncErr) {
      console.warn(
        'Supabase order rider sync warning:',
        JSON.stringify({
          code: (orderSyncErr as { code?: unknown }).code,
          message: (orderSyncErr as { message?: unknown }).message,
        }),
      );
    }
  }
  return sanitizeRiderAssignmentRecord((savedRow || { id: assignmentId, ...payload }) as Record<string, unknown>);
}

export async function listSupabasePrintJobsForUi(limit = 60): Promise<Record<string, unknown>[]> {
  const sb = getSupabaseAdmin();
  if (!sb) return [];
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 60));
  const { data, error } = await sb
    .from('print_jobs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(safeLimit);
  if (error) throw error;
  return (data || []).map((row) => ({
    ...(row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {}),
    id: String(row.idempotency_key || row.id || ''),
    orderId: row.order_id || (row.payload as Record<string, unknown>)?.orderId || '',
    orderNumber: row.order_number || '',
    jobType: row.job_type || 'kitchen_ticket',
    status: row.status || 'printed',
    createdAt: row.created_at,
  }));
}

export async function upsertSupabasePrintJobFromUi(
  jobId: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Supabase admin client is not configured.');
  const rawType = String(payload.jobType || payload.type || 'kitchen_ticket').trim().toLowerCase();
  const allowedJobTypes = [
    'kitchen_ticket',
    'kitchen_addon',
    'kitchen_addon_ticket',
    'customer_bill',
    'customer_receipt',
    'duplicate_receipt',
    'table_bill',
    'takeaway_receipt',
    'delivery_receipt',
    'counter_pos_receipt',
    'waiter_table_order',
    'rider_delivery_slip',
  ];
  const jobType = allowedJobTypes.includes(rawType)
    ? rawType
    : rawType.includes('bill') || rawType.includes('customer')
      ? 'customer_bill'
      : 'kitchen_ticket';
  const legacyJobType = [
    'kitchen_ticket',
    'kitchen_addon',
    'customer_bill',
    'table_bill',
    'takeaway_receipt',
    'delivery_receipt',
  ].includes(jobType)
    ? jobType
    : jobType.includes('kitchen') || jobType.includes('waiter')
      ? 'kitchen_ticket'
      : 'customer_bill';
  const rawOrderId = String(payload.orderId || '').trim();
  const orderRow = rawOrderId ? await findSupabaseOrderRow(rawOrderId) : null;
  const normalizedStatus = ['queued', 'printing', 'sent_to_rawbt', 'printed', 'failed'].includes(String(payload.status || ''))
    ? String(payload.status)
    : 'queued';
  const dbStatus = normalizedStatus === 'sent_to_rawbt' ? 'printing' : normalizedStatus;
  const baseRow = {
    idempotency_key: String(jobId || `pj_${Date.now()}`).slice(0, 120),
    order_id: orderRow?.id ?? null,
    order_number: payload.orderNumber ? String(payload.orderNumber).slice(0, 40) : (orderRow?.order_number ?? null),
    job_type: jobType,
    printer_channel: 'rawbt',
    printer_target: String(payload.printerTarget || (jobType.includes('kitchen') ? 'kitchen' : 'counter')).slice(0, 40),
    paper_width: String(payload.paperWidth || '80mm').slice(0, 16),
    payload_text: String(payload.receiptText || payload.payloadText || ''),
    status: dbStatus,
    requested_by_uid: payload.actorUid ? String(payload.actorUid).slice(0, 120) : null,
    requested_by_name: payload.actorName ? String(payload.actorName).slice(0, 120) : null,
    payload,
    error_message: payload.lastError ? String(payload.lastError).slice(0, 300) : null,
    // NEVER falsely stamp printed_at until printer actually confirms 'printed'
    printed_at: normalizedStatus === 'printed' ? new Date().toISOString() : null,
  };
  let { data, error } = await sb
    .from('print_jobs')
    .upsert(baseRow, { onConflict: 'idempotency_key' })
    .select('*')
    .single();
  if (error && /23514|print_jobs_job_type_check/i.test(`${error.code || ''} ${error.message || ''}`) && legacyJobType !== jobType) {
    const retry = await sb
      .from('print_jobs')
      .upsert({ ...baseRow, job_type: legacyJobType }, { onConflict: 'idempotency_key' })
      .select('*')
      .single();
    data = retry.data;
    error = retry.error;
  }
  if (error) throw error;
  return { id: jobId, ...(data as Record<string, unknown>) };
}

export type BillPrintOutcome = 'printed' | 'failed';

export interface BillPrintClaimResult {
  ok: boolean;
  claimed: boolean;
  duplicateBlocked: boolean;
  idempotencyKey: string;
  jobId?: string;
  existingStatus?: string;
  orderRevision: number;
  message: string;
}

const activeBillClaimLocks = new Map<string, Promise<unknown>>();
const BILL_PRINT_INFLIGHT_STALE_MS = 25_000;

export function normalizeBillPrinterChannel(
  raw?: unknown,
): 'rawbt' | 'bluetooth' | 'wifi_tcp' | 'browser_print' | 'usb_serial' {
  const clean = String(raw || 'rawbt').trim().toLowerCase();
  if (clean === 'bluetooth' || clean === 'bluetooth_ble') return 'bluetooth';
  if (clean === 'wifi_tcp' || clean === 'wifi_lan_tcp') return 'wifi_tcp';
  if (clean === 'browser' || clean === 'browser_print') return 'browser_print';
  if (clean === 'usb_serial') return 'usb_serial';
  return 'rawbt';
}

export function evaluateBillPrintClaimRow(
  existingRow: { id?: unknown; status?: unknown; created_at?: unknown; printed_at?: unknown; payload?: unknown } | null,
  options?: { allowReprint?: boolean; nowMs?: number },
): { canClaim: boolean; reason?: 'already_printed' | 'in_flight'; existingStatus?: string } {
  if (!existingRow) return { canClaim: true };
  if (options?.allowReprint) return { canClaim: true };
  const status = String(existingRow.status || '').trim().toLowerCase();
  if (status === 'printed') {
    return { canClaim: false, reason: 'already_printed', existingStatus: 'printed' };
  }
  if (status === 'printing') {
    const payload =
      existingRow.payload && typeof existingRow.payload === 'object'
        ? (existingRow.payload as Record<string, unknown>)
        : {};
    const claimedAtIso = String(payload.claimedAt || existingRow.created_at || '');
    const claimedMs = new Date(claimedAtIso).getTime();
    const nowMs = options?.nowMs ?? Date.now();
    if (Number.isFinite(claimedMs) && nowMs - claimedMs < BILL_PRINT_INFLIGHT_STALE_MS) {
      return { canClaim: false, reason: 'in_flight', existingStatus: 'printing' };
    }
  }
  return { canClaim: true, existingStatus: status || 'queued' };
}

async function runWithBillClaimMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = activeBillClaimLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  activeBillClaimLocks.set(key, next);
  try {
    return await next;
  } finally {
    if (activeBillClaimLocks.get(key) === next) {
      activeBillClaimLocks.delete(key);
    }
  }
}

export async function claimSupabaseBillPrintJob(params: {
  orderId: string;
  orderNumber?: string;
  orderRevision?: number;
  isTableBill?: boolean;
  printerChannel?: string;
  requestedByUid?: string;
  requestedByName?: string;
  allowReprint?: boolean;
}): Promise<BillPrintClaimResult> {
  const cleanOrderId = String(params.orderId || '').trim();
  const rev = Math.max(1, Math.floor(Number(params.orderRevision) || 1));
  const idempotencyKey = `${cleanOrderId}:bill:r${rev}`.slice(0, 120);
  const sb = getSupabaseAdmin();
  if (!sb) {
    return {
      ok: false,
      claimed: false,
      duplicateBlocked: false,
      idempotencyKey,
      orderRevision: rev,
      message: 'Supabase admin client is not configured.',
    };
  }

  return runWithBillClaimMutex(idempotencyKey, async () => {
    const orderRow = cleanOrderId ? await findSupabaseOrderRow(cleanOrderId) : null;
    const { data: existing, error: lookupErr } = await sb
      .from('print_jobs')
      .select('id, status, created_at, printed_at, payload')
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    if (lookupErr) throw lookupErr;

    const decision = evaluateBillPrintClaimRow(existing, { allowReprint: params.allowReprint });
    if (!decision.canClaim) {
      return {
        ok: true,
        claimed: false,
        duplicateBlocked: true,
        idempotencyKey,
        jobId: existing?.id ? String(existing.id) : undefined,
        existingStatus: decision.existingStatus,
        orderRevision: rev,
        message:
          decision.reason === 'in_flight'
            ? `Bill print already in progress for revision #${rev}.`
            : `Bill already printed for revision #${rev}.`,
      };
    }

    const nowIso = new Date().toISOString();
    const effectiveKey =
      params.allowReprint && existing?.status === 'printed'
        ? `${idempotencyKey}:reprint:${Date.now()}`.slice(0, 120)
        : idempotencyKey;
    const printerChannel = normalizeBillPrinterChannel(params.printerChannel);
    const jobType = params.isTableBill ? 'table_bill' : 'customer_bill';
    const orderNum = params.orderNumber
      ? String(params.orderNumber).slice(0, 40)
      : orderRow?.order_number
        ? String(orderRow.order_number)
        : null;
    const claimPayload = {
      orderId: cleanOrderId,
      orderNumber: orderNum,
      orderRevision: rev,
      claimedAt: nowIso,
      isReprint: Boolean(params.allowReprint && existing?.status === 'printed'),
    };

    if (existing && effectiveKey === idempotencyKey) {
      const { data: updated, error: updErr } = await sb
        .from('print_jobs')
        .update({
          order_id: orderRow?.id ?? null,
          order_number: orderNum,
          job_type: jobType,
          printer_channel: printerChannel,
          order_revision: rev,
          status: 'printing',
          error_message: null,
          requested_by_uid: params.requestedByUid ? String(params.requestedByUid).slice(0, 120) : null,
          requested_by_name: params.requestedByName ? String(params.requestedByName).slice(0, 120) : null,
          payload: claimPayload,
          printed_at: null,
        })
        .eq('idempotency_key', effectiveKey)
        .select('id')
        .single();
      if (updErr) throw updErr;
      return {
        ok: true,
        claimed: true,
        duplicateBlocked: false,
        idempotencyKey: effectiveKey,
        jobId: updated?.id ? String(updated.id) : undefined,
        orderRevision: rev,
        message: 'Bill print claim acquired.',
      };
    }

    const { data: inserted, error: insErr } = await sb
      .from('print_jobs')
      .insert({
        idempotency_key: effectiveKey,
        order_id: orderRow?.id ?? null,
        order_number: orderNum,
        job_type: jobType,
        printer_channel: printerChannel,
        order_revision: rev,
        status: 'printing',
        error_message: null,
        requested_by_uid: params.requestedByUid ? String(params.requestedByUid).slice(0, 120) : null,
        requested_by_name: params.requestedByName ? String(params.requestedByName).slice(0, 120) : null,
        payload: claimPayload,
        printed_at: null,
      })
      .select('id')
      .single();

    if (insErr) {
      if (insErr.code === '23505') {
        return {
          ok: true,
          claimed: false,
          duplicateBlocked: true,
          idempotencyKey: effectiveKey,
          existingStatus: 'printing',
          orderRevision: rev,
          message: `Concurrent bill print blocked for revision #${rev}.`,
        };
      }
      throw insErr;
    }

    return {
      ok: true,
      claimed: true,
      duplicateBlocked: false,
      idempotencyKey: effectiveKey,
      jobId: inserted?.id ? String(inserted.id) : undefined,
      orderRevision: rev,
      message: 'Bill print claim acquired.',
    };
  });
}

export async function finalizeSupabaseBillPrintJob(params: {
  idempotencyKey: string;
  orderId: string;
  orderRevision?: number;
  outcome: BillPrintOutcome;
  printerChannel?: string;
  errorMessage?: string;
  actorUid?: string;
  actorName?: string;
  clientJobId?: string;
}): Promise<{ ok: boolean; status: BillPrintOutcome; idempotencyKey: string }> {
  const sb = getSupabaseAdmin();
  if (!sb) {
    throw new Error('Supabase admin client is not configured.');
  }
  const cleanKey = String(params.idempotencyKey || '').trim().slice(0, 120);
  const rev = Math.max(1, Math.floor(Number(params.orderRevision) || 1));
  const nowIso = new Date().toISOString();
  const isSuccess = params.outcome === 'printed';

  const { data: existing } = await sb
    .from('print_jobs')
    .select('id, payload, order_id, order_number')
    .eq('idempotency_key', cleanKey)
    .maybeSingle();

  const existingPayload =
    existing?.payload && typeof existing.payload === 'object'
      ? (existing.payload as Record<string, unknown>)
      : {};

  const nextPayload = {
    ...existingPayload,
    orderId: params.orderId,
    orderRevision: rev,
    ...(params.clientJobId ? { clientJobId: params.clientJobId } : {}),
    finalizedAt: nowIso,
    outcome: isSuccess ? 'printed' : 'failed',
  };

  if (existing) {
    const { error: updErr } = await sb
      .from('print_jobs')
      .update({
        status: isSuccess ? 'printed' : 'failed',
        printer_channel: normalizeBillPrinterChannel(params.printerChannel),
        error_message: isSuccess ? null : String(params.errorMessage || 'Print dispatch failed').slice(0, 300),
        printed_at: isSuccess ? nowIso : null,
        payload: nextPayload,
      })
      .eq('idempotency_key', cleanKey);
    if (updErr) throw updErr;
  } else {
    const orderRow = params.orderId ? await findSupabaseOrderRow(params.orderId) : null;
    const { error: insErr } = await sb
      .from('print_jobs')
      .upsert(
        {
          idempotency_key: cleanKey,
          order_id: orderRow?.id ?? null,
          order_number: orderRow?.order_number ? String(orderRow.order_number) : null,
          job_type: 'customer_bill',
          printer_channel: normalizeBillPrinterChannel(params.printerChannel),
          order_revision: rev,
          status: isSuccess ? 'printed' : 'failed',
          error_message: isSuccess ? null : String(params.errorMessage || 'Print dispatch failed').slice(0, 300),
          requested_by_uid: params.actorUid ? String(params.actorUid).slice(0, 120) : null,
          requested_by_name: params.actorName ? String(params.actorName).slice(0, 120) : null,
          printed_at: isSuccess ? nowIso : null,
          payload: nextPayload,
        },
        { onConflict: 'idempotency_key' },
      );
    if (insErr) throw insErr;
  }

  // Record printed revision inside orders.metadata only when print actually succeeded
  if (isSuccess && params.orderId) {
    try {
      const orderRow = await findSupabaseOrderRow(params.orderId);
      if (orderRow?.id) {
        const currentMeta =
          orderRow.metadata && typeof orderRow.metadata === 'object'
            ? (orderRow.metadata as Record<string, unknown>)
            : {};
        const prevCount = Number(currentMeta.customerPrintCount || 0);
        await sb
          .from('orders')
          .update({
            updated_at: nowIso,
            metadata: {
              ...currentMeta,
              customerPrintCount: prevCount + 1,
              customerPrintedRevision: rev,
              billPrintedAt: nowIso,
              billPrintedBy: params.actorName || params.actorUid || 'counter',
            },
          })
          .eq('id', orderRow.id);
      }
    } catch {
      // Non-fatal: print_jobs already holds the authoritative printed record
    }
  }

  return {
    ok: true,
    status: isSuccess ? 'printed' : 'failed',
    idempotencyKey: cleanKey,
  };
}

