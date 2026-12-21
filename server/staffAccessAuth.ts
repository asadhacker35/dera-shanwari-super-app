/**
 * Server-side Staff Access Control & RBAC Resolution Engine.
 *
 * Pure, decoupled logic used by /api/ops/staff-access* endpoints in server.ts.
 * Ensures:
 *  - Verified Firebase Auth users (whose email is verified via Firebase Admin SDK /
 *    Identity Toolkit) are resolved against public.staff_access via server-side
 *    Firebase Cloud Firestore security rules, NEVER via unauthenticated queries.
 *  - Primary Owner (derashanwariresturantfastfood@gmail.com) is always reliably
 *    authorized even when user_id is NULL and public.profiles is empty.
 *  - Role and granular permission assignments are strictly validated server-side.
 *  - Duplicate email records are prevented via normalized lowercase email keys.
 */

export const PRIMARY_OWNER_EMAIL = 'derashanwariresturantfastfood@gmail.com';

export type ServerStaffRoleOption =
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'counter'
  | 'waiter'
  | 'kitchen'
  | 'accountant'
  | 'rider';

export type ServerStaffAccessStatus = 'pending' | 'active' | 'suspended' | 'revoked';

export type ServerPortalKey = 'customer' | 'admin' | 'counter' | 'waiter' | 'rider';

export const ALL_SERVER_PERMISSION_KEYS = [
  'readOrders',
  'acceptOrders',
  'updateOrderStatus',
  'updateOrderInfo',
  'kitchenAccess',
  'printReceipts',
  'managePos',
  'manageTables',
  'releaseTables',
  'forceFreeTable',
  'applyDiscount',
  'manageOffers',
  'manageMenu',
  'assignRiders',
  'confirmCod',
  'viewReports',
] as const;

export type ServerGranularPermissionKey = (typeof ALL_SERVER_PERMISSION_KEYS)[number];
export type ServerStaffPermissions = Record<ServerGranularPermissionKey, boolean>;

export interface ServerAuthorizedStaffRecord {
  id: string;
  email: string;
  name: string;
  role: ServerStaffRoleOption;
  roles: ServerStaffRoleOption[];
  canManageOffers: boolean;
  canReleaseTables: boolean;
  permissions: ServerStaffPermissions;
  status: ServerStaffAccessStatus;
  active: boolean;
  uid?: string;
  photoUrl?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  lastActivityAt?: string;
}

const VALID_ROLES = new Set<ServerStaffRoleOption>([
  'owner',
  'manager',
  'cashier',
  'counter',
  'waiter',
  'kitchen',
  'accountant',
  'rider',
]);

const VALID_STATUSES = new Set<ServerStaffAccessStatus>([
  'pending',
  'active',
  'suspended',
  'revoked',
]);

const COUNTER_PORTAL_ROLES = new Set<ServerStaffRoleOption>([
  'owner',
  'manager',
  'cashier',
  'counter',
  'kitchen',
]);

const WAITER_PORTAL_ROLES = new Set<ServerStaffRoleOption>(['owner', 'manager', 'waiter']);
const RIDER_PORTAL_ROLES = new Set<ServerStaffRoleOption>(['owner', 'manager', 'rider']);

const ROLE_PRIORITY: ServerStaffRoleOption[] = [
  'owner',
  'manager',
  'accountant',
  'counter',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

export function normalizeStaffEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidStaffEmail(raw: unknown): boolean {
  const email = normalizeStaffEmail(raw);
  return email.length >= 5 && email.length <= 254 && EMAIL_REGEX.test(email);
}

export function isOwnerStaffEmail(raw: unknown): boolean {
  return normalizeStaffEmail(raw) === PRIMARY_OWNER_EMAIL;
}

export function pickPrimaryStaffRole(
  roles: ServerStaffRoleOption[],
  fallback: ServerStaffRoleOption = 'counter',
): ServerStaffRoleOption {
  for (const r of ROLE_PRIORITY) {
    if (roles.includes(r)) return r;
  }
  return fallback;
}

export function sanitizeStaffRoles(
  inputRole: unknown,
  inputRoles: unknown,
  isOwnerAccount: boolean,
): ServerStaffRoleOption[] {
  if (isOwnerAccount) return ['owner'];
  const out = new Set<ServerStaffRoleOption>();
  const addRole = (candidate: unknown) => {
    const clean = String(candidate || '').trim().toLowerCase() as ServerStaffRoleOption;
    if (VALID_ROLES.has(clean) && clean !== 'owner') {
      out.add(clean);
    }
  };
  if (Array.isArray(inputRoles)) {
    for (const r of inputRoles) addRole(r);
  }
  if (out.size === 0 && inputRole) {
    addRole(inputRole);
  }
  return Array.from(out);
}

export function sanitizeStaffStatus(
  inputStatus: unknown,
  fallback: ServerStaffAccessStatus = 'active',
): ServerStaffAccessStatus {
  const clean = String(inputStatus || '').trim().toLowerCase();
  if (VALID_STATUSES.has(clean as ServerStaffAccessStatus)) {
    return clean as ServerStaffAccessStatus;
  }
  if (clean === 'disabled' || clean === 'inactive') return 'suspended';
  if (clean === 'rejected') return 'revoked';
  return fallback;
}

export function buildRoleDefaultPermissions(
  roles: ServerStaffRoleOption[],
  flags?: {canManageOffers?: boolean; canReleaseTables?: boolean},
): ServerStaffPermissions {
  const set = new Set(roles);
  const isOwner = set.has('owner');
  const isManager = isOwner || set.has('manager');
  const isCounterLike =
    isManager || set.has('counter') || set.has('cashier') || set.has('kitchen');
  const isWaiter = set.has('waiter');
  const isAccountant = set.has('accountant');

  return {
    readOrders: isCounterLike || isWaiter || set.has('rider'),
    acceptOrders: isCounterLike,
    updateOrderStatus: isCounterLike || set.has('rider'),
    updateOrderInfo: isCounterLike || isWaiter,
    kitchenAccess: isCounterLike,
    printReceipts: isCounterLike || isWaiter,
    managePos: isManager || set.has('counter') || set.has('cashier'),
    manageTables: isManager || set.has('counter') || set.has('cashier') || isWaiter,
    releaseTables:
      Boolean(flags?.canReleaseTables) || isManager || set.has('counter') || set.has('cashier'),
    forceFreeTable: isManager || set.has('counter') || set.has('cashier'),
    applyDiscount: isManager || set.has('counter') || set.has('cashier'),
    manageOffers: Boolean(flags?.canManageOffers) || isManager,
    manageMenu: isManager,
    assignRiders: isManager || set.has('counter') || set.has('cashier'),
    confirmCod: isManager || set.has('counter') || set.has('cashier'),
    viewReports: isOwner || isAccountant,
  };
}

export function sanitizeExplicitPermissions(
  raw: unknown,
): Partial<Record<ServerGranularPermissionKey, boolean>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<Record<ServerGranularPermissionKey, boolean>> = {};
  for (const key of ALL_SERVER_PERMISSION_KEYS) {
    if (typeof obj[key] === 'boolean') {
      out[key] = obj[key] as boolean;
    }
  }
  return out;
}

export function resolveServerEffectivePermissions(
  record:
    | Pick<
        ServerAuthorizedStaffRecord,
        'role' | 'roles' | 'active' | 'status' | 'canManageOffers' | 'canReleaseTables' | 'permissions'
      >
    | null
    | undefined,
  isOwnerAccount = false,
): ServerStaffPermissions {
  if (isOwnerAccount) {
    return buildRoleDefaultPermissions(['owner'], {
      canManageOffers: true,
      canReleaseTables: true,
    });
  }
  const empty = ALL_SERVER_PERMISSION_KEYS.reduce(
    (acc, key) => ({...acc, [key]: false}),
    {} as ServerStaffPermissions,
  );
  if (!record || record.active !== true || record.status !== 'active') {
    return empty;
  }
  const roles = sanitizeStaffRoles(record.role, record.roles, false);
  if (roles.length === 0) return empty;

  const defaults = buildRoleDefaultPermissions(roles, {
    canManageOffers: record.canManageOffers,
    canReleaseTables: record.canReleaseTables,
  });
  const overrides = sanitizeExplicitPermissions(record.permissions);
  for (const key of ALL_SERVER_PERMISSION_KEYS) {
    if (typeof overrides[key] === 'boolean') {
      defaults[key] = overrides[key] as boolean;
    }
  }
  if (record.canManageOffers === true && roles.some((r) => COUNTER_PORTAL_ROLES.has(r))) {
    defaults.manageOffers = true;
  }
  if (record.canReleaseTables === true) {
    defaults.releaseTables = true;
  }
  return defaults;
}

export function hasServerPortalAccess(
  record: Pick<ServerAuthorizedStaffRecord, 'role' | 'roles' | 'active' | 'status'> | null | undefined,
  portal: ServerPortalKey,
  isOwnerAccount = false,
): boolean {
  if (portal === 'customer') return true;
  if (portal === 'admin') return Boolean(isOwnerAccount);
  if (isOwnerAccount) return true;
  if (!record || record.active !== true || record.status !== 'active') return false;
  const roles = sanitizeStaffRoles(record.role, record.roles, false);
  if (portal === 'counter') return roles.some((r) => COUNTER_PORTAL_ROLES.has(r));
  if (portal === 'waiter') return roles.some((r) => WAITER_PORTAL_ROLES.has(r));
  if (portal === 'rider') return roles.some((r) => RIDER_PORTAL_ROLES.has(r));
  return false;
}

function safeIso(val: unknown): string {
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

export function mapDbRowToStaffRecord(row: Record<string, unknown>): ServerAuthorizedStaffRecord {
  const email = normalizeStaffEmail(row.email || row.external_id);
  const owner = isOwnerStaffEmail(email);
  const roles = sanitizeStaffRoles(row.role, row.roles, owner);
  const primaryRole = owner ? 'owner' : pickPrimaryStaffRole(roles, 'counter');
  const status: ServerStaffAccessStatus = owner
    ? 'active'
    : sanitizeStaffStatus(row.status, row.active === true ? 'active' : 'pending');
  const active = owner ? true : Boolean(row.active === true && status === 'active');
  const canManageOffers = owner ? true : Boolean(row.can_manage_offers);
  const canReleaseTables = owner ? true : Boolean(row.can_release_tables);

  const baseForPerms = {
    role: primaryRole,
    roles: roles.length > 0 ? roles : [primaryRole],
    active,
    status,
    canManageOffers,
    canReleaseTables,
    permissions: sanitizeExplicitPermissions(row.permissions) as ServerStaffPermissions,
  };

  return {
    id: email,
    email,
    name: String(row.name || (owner ? 'Restaurant Owner' : email.split('@')[0] || 'Staff')).trim(),
    role: primaryRole,
    roles: baseForPerms.roles,
    canManageOffers,
    canReleaseTables,
    permissions: resolveServerEffectivePermissions(baseForPerms, owner),
    status,
    active,
    uid: isValidUuid(row.user_id) ? String(row.user_id) : undefined,
    photoUrl: typeof row.photo_url === 'string' && row.photo_url.trim() ? row.photo_url.trim() : undefined,
    notes: typeof row.notes === 'string' && row.notes.trim() ? row.notes.trim() : undefined,
    createdBy: String(row.created_by || PRIMARY_OWNER_EMAIL),
    createdAt: safeIso(row.created_at),
    updatedAt: safeIso(row.updated_at),
    lastLoginAt: typeof row.last_login_at === 'string' && row.last_login_at ? row.last_login_at : undefined,
    lastActivityAt:
      typeof row.last_activity_at === 'string' && row.last_activity_at ? row.last_activity_at : undefined,
  };
}

export function buildOwnerFallbackRecord(identity?: {
  email?: string;
  name?: string;
  photoUrl?: string;
  firebaseUid?: string;
  existingDbRow?: Record<string, unknown> | null;
}): ServerAuthorizedStaffRecord {
  if (identity?.existingDbRow) {
    const mapped = mapDbRowToStaffRecord(identity.existingDbRow);
    return {
      ...mapped,
      id: PRIMARY_OWNER_EMAIL,
      email: PRIMARY_OWNER_EMAIL,
      name: mapped.name || identity.name || 'Restaurant Owner',
      role: 'owner',
      roles: ['owner'],
      status: 'active',
      active: true,
      canManageOffers: true,
      canReleaseTables: true,
      permissions: resolveServerEffectivePermissions(null, true),
      photoUrl: mapped.photoUrl || identity.photoUrl,
    };
  }
  const nowIso = new Date().toISOString();
  return {
    id: PRIMARY_OWNER_EMAIL,
    email: PRIMARY_OWNER_EMAIL,
    name: (identity?.name || '').trim() || 'Restaurant Owner',
    role: 'owner',
    roles: ['owner'],
    canManageOffers: true,
    canReleaseTables: true,
    permissions: resolveServerEffectivePermissions(null, true),
    status: 'active',
    active: true,
    photoUrl: identity?.photoUrl,
    notes: 'Primary Restaurant Owner (Super Admin)',
    createdBy: 'system',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface StaffUpsertInput {
  email: string;
  name?: string;
  role?: unknown;
  roles?: unknown;
  status?: unknown;
  active?: unknown;
  canManageOffers?: unknown;
  canReleaseTables?: unknown;
  permissions?: unknown;
  photoUrl?: unknown;
  notes?: unknown;
  actorEmail: string;
  existingRow?: Record<string, unknown> | null;
}

export interface StaffUpsertValidationResult {
  ok: boolean;
  statusCode?: 400 | 403;
  error?: string;
  dbRow?: Record<string, unknown>;
  normalizedEmail?: string;
}

export function buildStaffUpsertDbRow(input: StaffUpsertInput): StaffUpsertValidationResult {
  const normalizedEmail = normalizeStaffEmail(input.email);
  if (!isValidStaffEmail(normalizedEmail)) {
    return {ok: false, statusCode: 400, error: 'A valid staff email address is required.'};
  }

  const ownerAccount = isOwnerStaffEmail(normalizedEmail);
  const existing = input.existingRow || null;

  const requestedStatus =
    input.status !== undefined
      ? sanitizeStaffStatus(input.status, 'active')
      : existing
        ? sanitizeStaffStatus(existing.status, 'active')
        : 'active';

  if (ownerAccount && requestedStatus !== 'active') {
    return {
      ok: false,
      statusCode: 403,
      error: 'The Primary Owner account cannot be suspended, deactivated, or revoked.',
    };
  }

  const rawRoles =
    input.roles !== undefined || input.role !== undefined
      ? sanitizeStaffRoles(input.role, input.roles, ownerAccount)
      : existing
        ? sanitizeStaffRoles(existing.role, existing.roles, ownerAccount)
        : [];

  if (rawRoles.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      error: 'At least one valid staff role (counter, waiter, kitchen, rider, manager, cashier, accountant) is required.',
    };
  }

  const primaryRole = ownerAccount ? 'owner' : pickPrimaryStaffRole(rawRoles, rawRoles[0]);
  const finalStatus: ServerStaffAccessStatus = ownerAccount ? 'active' : requestedStatus;
  const finalActive = ownerAccount
    ? true
    : input.active !== undefined
      ? Boolean(input.active) && finalStatus === 'active'
      : finalStatus === 'active';

  const canManageOffers = ownerAccount
    ? true
    : input.canManageOffers !== undefined
      ? Boolean(input.canManageOffers)
      : Boolean(existing?.can_manage_offers);

  const canReleaseTables = ownerAccount
    ? true
    : input.canReleaseTables !== undefined
      ? Boolean(input.canReleaseTables)
      : Boolean(existing?.can_release_tables);

  const defaults = buildRoleDefaultPermissions(rawRoles, {
    canManageOffers,
    canReleaseTables,
  });
  const existingPerms = sanitizeExplicitPermissions(existing?.permissions);
  const incomingPerms = sanitizeExplicitPermissions(input.permissions);
  const mergedPermissions: ServerStaffPermissions = ownerAccount
    ? resolveServerEffectivePermissions(null, true)
    : {
        ...defaults,
        // Preserve existing explicit overrides only when updating without a fresh full permissions object
        ...(input.permissions === undefined ? existingPerms : {}),
        ...incomingPerms,
      };
  if (!ownerAccount) {
    if (canManageOffers && rawRoles.some((r) => COUNTER_PORTAL_ROLES.has(r))) {
      mergedPermissions.manageOffers = true;
    }
    if (canReleaseTables) {
      mergedPermissions.releaseTables = true;
    }
  }

  const existingName = typeof existing?.name === 'string' ? existing.name.trim() : '';
  const cleanName =
    typeof input.name === 'string' && input.name.trim()
      ? input.name.trim().slice(0, 120)
      : existingName || (ownerAccount ? 'Restaurant Owner' : normalizedEmail.split('@')[0] || 'Staff');

  const cleanNotes =
    input.notes !== undefined
      ? String(input.notes || '').trim().slice(0, 300) || null
      : typeof existing?.notes === 'string'
        ? existing.notes
        : null;

  const cleanPhotoUrl =
    typeof input.photoUrl === 'string' && input.photoUrl.trim()
      ? input.photoUrl.trim().slice(0, 500)
      : typeof existing?.photo_url === 'string'
        ? existing.photo_url
        : null;

  const nowIso = new Date().toISOString();

  // IMPORTANT: public.staff_access.user_id is a PostgreSQL UUID FK to auth.users(id).
  // Firebase UIDs are NOT UUIDs and MUST NEVER be written into user_id.
  const preservedUserId = isValidUuid(existing?.user_id) ? String(existing?.user_id) : null;

  const dbRow: Record<string, unknown> = {
    external_id: normalizedEmail,
    email: normalizedEmail,
    user_id: preservedUserId,
    name: cleanName,
    role: primaryRole,
    roles: rawRoles,
    status: finalStatus,
    active: finalActive,
    can_manage_offers: canManageOffers,
    can_release_tables: canReleaseTables,
    permissions: mergedPermissions,
    photo_url: cleanPhotoUrl,
    notes: cleanNotes,
    created_by:
      typeof existing?.created_by === 'string' && existing.created_by.trim()
        ? existing.created_by
        : normalizeStaffEmail(input.actorEmail) || PRIMARY_OWNER_EMAIL,
    created_at:
      typeof existing?.created_at === 'string' && existing.created_at
        ? existing.created_at
        : nowIso,
    updated_at: nowIso,
  };

  return {
    ok: true,
    dbRow,
    normalizedEmail,
  };
}

export function filterAndDeduplicateStaffRecords(
  records: ServerAuthorizedStaffRecord[],
  filters?: {search?: string; role?: string; status?: string},
): ServerAuthorizedStaffRecord[] {
  const deduped = new Map<string, ServerAuthorizedStaffRecord>();

  for (const rec of records) {
    const key = normalizeStaffEmail(rec.email || rec.id);
    if (!key) continue;
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, {...rec, id: key, email: key});
      continue;
    }
    const prevTime = Date.parse(prev.updatedAt || '') || 0;
    const nextTime = Date.parse(rec.updatedAt || '') || 0;
    if (nextTime >= prevTime) {
      deduped.set(key, {...rec, id: key, email: key});
    }
  }

  const search = String(filters?.search || '').trim().toLowerCase();
  const roleFilter = String(filters?.role || 'all').trim().toLowerCase();
  const statusFilter = String(filters?.status || 'all').trim().toLowerCase();

  return Array.from(deduped.values())
    .filter((entry) => {
      if (roleFilter && roleFilter !== 'all') {
        const hasRole =
          entry.role === roleFilter ||
          (Array.isArray(entry.roles) && entry.roles.some((r) => r === roleFilter));
        if (!hasRole) return false;
      }
      if (statusFilter && statusFilter !== 'all') {
        if (entry.status !== statusFilter) return false;
      }
      if (search) {
        const haystack = [
          entry.email,
          entry.name,
          entry.role,
          ...(entry.roles || []),
          entry.notes || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aOwner = isOwnerStaffEmail(a.email) ? 1 : 0;
      const bOwner = isOwnerStaffEmail(b.email) ? 1 : 0;
      if (aOwner !== bOwner) return bOwner - aOwner;
      return (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0);
    });
}
