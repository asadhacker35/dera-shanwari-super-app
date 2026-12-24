import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';

export type CanonicalOrderStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'ON_THE_WAY'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REJECTED';

const LEGACY_TO_CANONICAL_STATUS: Record<string, CanonicalOrderStatus> = {
  new: 'NEW',
  pending: 'NEW',
  accepted: 'ACCEPTED',
  preparing: 'PREPARING',
  in_kitchen: 'PREPARING',
  ready: 'READY',
  served: 'READY',
  dispatched: 'ON_THE_WAY',
  on_the_way: 'ON_THE_WAY',
  out_for_delivery: 'ON_THE_WAY',
  delivered: 'COMPLETED',
  completed: 'COMPLETED',
  cancelled: 'CANCELLED',
  rejected: 'REJECTED',
};

const CANONICAL_TO_UI_STATUS: Record<CanonicalOrderStatus, string> = {
  NEW: 'new',
  ACCEPTED: 'preparing',
  PREPARING: 'preparing',
  READY: 'ready',
  ON_THE_WAY: 'dispatched',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  REJECTED: 'cancelled',
};

export function toCanonicalOrderStatus(raw?: unknown): CanonicalOrderStatus {
  const key = String(raw || 'new').trim().toLowerCase();
  return LEGACY_TO_CANONICAL_STATUS[key] || 'NEW';
}

export function isValidCanonicalTransition(from: CanonicalOrderStatus, to: CanonicalOrderStatus): boolean {
  if (from === to) return true;
  if (from === 'NEW') return ['ACCEPTED', 'PREPARING', 'READY', 'CANCELLED', 'REJECTED'].includes(to);
  if (from === 'ACCEPTED') return ['PREPARING', 'READY', 'CANCELLED'].includes(to);
  if (from === 'PREPARING') return ['READY', 'COMPLETED', 'CANCELLED'].includes(to);
  if (from === 'READY') return ['ON_THE_WAY', 'COMPLETED', 'CANCELLED'].includes(to);
  if (from === 'ON_THE_WAY') return ['COMPLETED', 'CANCELLED'].includes(to);
  return false;
}

export function isSupabaseAdminConfigured(): boolean {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SECRET_KEY || '').trim();
  return Boolean(url && key);
}

let cachedAdminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseAdminConfigured()) return null;
  if (cachedAdminClient) return cachedAdminClient;
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SECRET_KEY || '').trim();
  cachedAdminClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedAdminClient;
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
  return {
    ...metadata,
    id: String(row.external_id || row.id || ''),
    supabaseId: String(row.id || ''),
    firestoreDocId: String(row.external_id || row.id || ''),
    orderNumber: String(row.order_number || ''),
    idempotencyKey: row.idempotency_key,
    channel: String(row.order_source || metadata.channel || 'customer_web'),
    orderType: String(row.order_type || 'delivery'),
    status: CANONICAL_TO_UI_STATUS[canonical] || 'new',
    canonicalStatus: canonical,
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
    paymentStatus: String(row.payment_status || metadata.paymentStatus || 'unpaid'),
    orderRevision: Number(row.order_revision ?? metadata.orderRevision ?? 1),
    notes: row.notes ?? metadata.notes,
    createdAt: row.created_at ?? metadata.createdAt,
    updatedAt: row.updated_at ?? metadata.updatedAt,
    pendingSync: false,
  };
}
