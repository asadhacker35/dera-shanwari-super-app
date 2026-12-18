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
  return record.active === true && record.status === 'active';
}

export function isRecordPending(
  record?: Pick<AuthorizedStaffEmail, 'active' | 'status'> | null,
): boolean {
  if (!record) return false;
  return record.status === 'pending';
}

export function hasPortalAccess(
  record: Pick<AuthorizedStaffEmail, 'role' | 'roles' | 'active' | 'status'> | null | undefined,
  portal: PortalKey,
  isOwner = false,
): boolean {
  if (portal === 'customer') return true;
  if (portal === 'admin') {
    // Exclusive Super Admin lock: NEVER grant Admin portal access via frontend/Firestore staff role docs.
    return Boolean(isOwner);
  }
  if (isOwner) return true;
  if (!isRecordActive(record)) return false;
  const roles = resolveEffectiveRoles(record);
  if (portal === 'counter') {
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
  if (record?.canManageOffers === true && roles.some((r) => COUNTER_PORTAL_ROLES.has(r) && !ADMIN_PORTAL_ROLES.has(r))) {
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
