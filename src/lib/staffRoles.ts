import type {AdminRole, AuthorizedStaffEmail, PortalKey, StaffRoleOption} from '../types';

const ADMIN_PORTAL_ROLES = new Set<StaffRoleOption>(['owner']);

const COUNTER_PORTAL_ROLES = new Set<StaffRoleOption>([
  'owner',
  'manager',
  'cashier',
  'counter',
  'kitchen',
]);

const WAITER_PORTAL_ROLES = new Set<StaffRoleOption>([
  'owner',
  'manager',
  'waiter',
]);

const RIDER_PORTAL_ROLES = new Set<StaffRoleOption>([
  'owner',
  'manager',
  'rider',
]);

const VALID_ROLES = new Set<StaffRoleOption>([
  'owner',
  'manager',
  'cashier',
  'counter',
  'waiter',
  'kitchen',
  'accountant',
  'rider',
]);

/**
 * Resolves the deduplicated effective role list for a staff member,
 * combining the legacy single `role` field with the multi-role `roles[]` array.
 */
export function resolveEffectiveRoles(
  record?: Pick<AuthorizedStaffEmail, 'role' | 'roles'> | null,
): StaffRoleOption[] {
  if (!record) return [];
  const out = new Set<StaffRoleOption>();
  if (record.role && VALID_ROLES.has(record.role)) {
    out.add(record.role);
  }
  if (Array.isArray(record.roles)) {
    for (const r of record.roles) {
      if (r && VALID_ROLES.has(r)) {
        out.add(r);
      }
    }
  }
  return Array.from(out);
}

/**
 * Picks a deterministic primary role from a multi-role list so legacy single-role
 * checks remain backward-compatible.
 */
export function pickPrimaryRole(roles: StaffRoleOption[], fallback: StaffRoleOption = 'counter'): StaffRoleOption {
  const priority: StaffRoleOption[] = [
    'owner',
    'manager',
    'accountant',
    'counter',
    'cashier',
    'waiter',
    'kitchen',
    'rider',
  ];
  for (const r of priority) {
    if (roles.includes(r)) return r;
  }
  return fallback;
}

export function isRecordActive(
  record?: Pick<AuthorizedStaffEmail, 'active' | 'status'> | null,
): boolean {
  if (!record) return false;
  return record.active === true && (!record.status || record.status === 'active');
}

export function isRecordPending(
  record?: Pick<AuthorizedStaffEmail, 'active' | 'status'> | null,
): boolean {
  if (!record) return false;
  return record.status === 'pending';
}

export function hasPortalAccess(
  record: Pick<AuthorizedStaffEmail, 'role' | 'roles' | 'active' | 'status'> | null | undefined,
  portal: PortalKey | 'kitchen',
  isOwner = false,
): boolean {
  if (portal === 'customer') return true;
  if (portal === 'admin') return Boolean(isOwner);
  if (isOwner) return true;
  if (!isRecordActive(record)) return false;
  const roles = resolveEffectiveRoles(record);
  if (portal === 'counter' || portal === 'kitchen') {
    return roles.some((r) => COUNTER_PORTAL_ROLES.has(r));
  }
  if (portal === 'waiter') {
    return roles.some((r) => WAITER_PORTAL_ROLES.has(r));
  }
  if (portal === 'rider') {
    return roles.some((r) => RIDER_PORTAL_ROLES.has(r));
  }
  return false;
}

export function getAuthorizedPortals(
  record: Pick<AuthorizedStaffEmail, 'role' | 'roles' | 'active' | 'status'> | null | undefined,
  isOwner = false,
): Exclude<PortalKey, 'customer'>[] {
  const portals: Exclude<PortalKey, 'customer'>[] = [];
  if (hasPortalAccess(record, 'admin', isOwner)) portals.push('admin');
  if (hasPortalAccess(record, 'counter', isOwner)) portals.push('counter');
  if (hasPortalAccess(record, 'waiter', isOwner)) portals.push('waiter');
  if (hasPortalAccess(record, 'rider', isOwner)) portals.push('rider');
  return portals;
}

export function canStaffManageOffers(
  record: Pick<AuthorizedStaffEmail, 'role' | 'roles' | 'active' | 'status' | 'canManageOffers'> | null | undefined,
  isOwner = false,
): boolean {
  if (isOwner) return true;
  if (!isRecordActive(record)) return false;
  const roles = resolveEffectiveRoles(record);
  if (roles.some((r) => r === 'manager')) return true;
  if (record?.canManageOffers === true && roles.some((r) => COUNTER_PORTAL_ROLES.has(r))) {
    return true;
  }
  return false;
}

export function canStaffPrint(
  roles: StaffRoleOption[],
  isOwner = false,
): boolean {
  if (isOwner) return true;
  return roles.some((r) => r === 'owner' || r === 'manager' || r === 'counter' || r === 'cashier' || r === 'waiter' || r === 'kitchen');
}

export function toAdminRoleOrNull(roles: StaffRoleOption[]): AdminRole | null {
  const nonRider = roles.filter((r): r is AdminRole => r !== 'rider');
  if (nonRider.length === 0) return null;
  return pickPrimaryRole(nonRider, 'counter') as AdminRole;
}

export const ALL_STAFF_PERMISSION_KEYS = [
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

export type GranularPermissionKey = (typeof ALL_STAFF_PERMISSION_KEYS)[number];

export function buildDefaultPermissionsForRoles(
  roles: StaffRoleOption[],
  flags?: {canManageOffers?: boolean; canReleaseTables?: boolean},
): Record<GranularPermissionKey, boolean> {
  const set = new Set(roles);
  const isOwner = set.has('owner');
  const isManager = isOwner || set.has('manager');
  const isCounterLike = isManager || set.has('counter') || set.has('cashier') || set.has('kitchen');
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
    releaseTables: Boolean(flags?.canReleaseTables) || isManager || set.has('counter') || set.has('cashier'),
    forceFreeTable: Boolean(flags?.canReleaseTables) || isManager || set.has('counter') || set.has('cashier'),
    applyDiscount: isManager || set.has('counter') || set.has('cashier'),
    manageOffers: Boolean(flags?.canManageOffers) || isManager,
    manageMenu: isManager,
    assignRiders: isManager || set.has('counter') || set.has('cashier'),
    confirmCod: isManager || set.has('counter') || set.has('cashier'),
    viewReports: isOwner || isAccountant,
  };
}

export function resolveEffectivePermissions(
  record?: Pick<
    AuthorizedStaffEmail,
    'role' | 'roles' | 'active' | 'status' | 'canManageOffers' | 'canReleaseTables' | 'permissions'
  > | null,
  isOwner = false,
): Record<GranularPermissionKey, boolean> {
  if (isOwner) {
    return buildDefaultPermissionsForRoles(['owner'], {
      canManageOffers: true,
      canReleaseTables: true,
    });
  }
  const empty = ALL_STAFF_PERMISSION_KEYS.reduce(
    (acc, key) => ({...acc, [key]: false}),
    {} as Record<GranularPermissionKey, boolean>,
  );
  if (!isRecordActive(record)) return empty;
  const roles = resolveEffectiveRoles(record);
  const defaults = buildDefaultPermissionsForRoles(roles, {
    canManageOffers: record?.canManageOffers,
    canReleaseTables: record?.canReleaseTables,
  });
  const overrides = record?.permissions || {};
  for (const key of ALL_STAFF_PERMISSION_KEYS) {
    if (typeof overrides[key] === 'boolean') {
      defaults[key] = overrides[key];
    }
  }
  if (record?.canManageOffers === true && roles.some((r) => COUNTER_PORTAL_ROLES.has(r))) {
    defaults.manageOffers = true;
  }
  if (record?.canReleaseTables === true) {
    defaults.releaseTables = true;
    defaults.forceFreeTable = true;
  }
  return defaults;
}

export function hasStaffPermission(
  record:
    | (Pick<
        AuthorizedStaffEmail,
        'role' | 'roles' | 'active' | 'status' | 'canManageOffers' | 'canReleaseTables' | 'permissions' | 'uid'
      > & {uid?: string})
    | null
    | undefined,
  permission: GranularPermissionKey,
  isOwner = false,
  callerUid?: string,
): boolean {
  if (isOwner) return true;
  if (!isRecordActive(record)) return false;
  if (callerUid && record?.uid && record.uid.trim() !== '' && record.uid !== callerUid) {
    return false;
  }
  return resolveEffectivePermissions(record, false)[permission] === true;
}
