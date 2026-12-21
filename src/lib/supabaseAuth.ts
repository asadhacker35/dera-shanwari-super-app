import type {Session, User} from '@supabase/supabase-js';
import type {AdminUser, AuthorizedStaffEmail, PortalKey, StaffRoleOption} from '../types';
import {
  hasPortalAccess,
  isRecordActive,
  resolveEffectivePermissions,
  resolveEffectiveRoles,
  toAdminRoleOrNull,
} from './staffRoles';
import {getSupabaseBrowserClient} from './supabaseClient';
import {mapSupabaseRowToStaffAccess} from './firebaseToSupabaseMapper';

export const AUTHORIZED_OWNER_EMAIL = 'derashanwariresturantfastfood@gmail.com';

export interface AuthIdentityInput {
  id: string;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
  createdAt?: string | null;
}

export interface SupabaseAuthProfile {
  user: User | AuthIdentityInput;
  email: string;
  isOwner: boolean;
  staffRecord: AuthorizedStaffEmail | null;
  adminProfile: AdminUser | null;
  roles: StaffRoleOption[];
  authorized: boolean;
  denialReason?: string;
}

export function isOwnerEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === AUTHORIZED_OWNER_EMAIL;
}

/**
 * NOTE: Google Sign-In across ALL Dera Shanwari portals uses Firebase Authentication ONLY.
 * Supabase Google OAuth has been intentionally removed so the app never fails with
 * "Unsupported provider: provider is not enabled".
 */

/**
 * Initiates Email + Password sign-in via Supabase Auth.
 */
export async function signInWithEmailPasswordSupabase(
  email: string,
  password: string,
): Promise<Session> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Supabase is not configured.');
  }
  const cleanEmail = email.trim().toLowerCase();
  const {data, error} = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });
  if (error) throw error;
  if (!data.session) {
    throw new Error('Sign-in succeeded but no active session was returned.');
  }
  return data.session;
}

export async function signOutSupabase(): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function getCurrentSupabaseSession(): Promise<Session | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const {data} = await supabase.auth.getSession();
  return data.session || null;
}

/**
 * Resolves the signed-in user's real DB-backed staff_access record & portal permissions.
 * Replaces fragile hardcoded checks with live PostgreSQL RLS-governed authorization.
 */
export async function resolveSupabaseStaffAccess(
  user: User | AuthIdentityInput,
  portal: PortalKey,
  firebaseIdToken?: string,
): Promise<SupabaseAuthProfile> {
  const email = String(user.email || '').trim().toLowerCase();
  const owner = isOwnerEmail(email);
  const metaName =
    'user_metadata' in user && user.user_metadata
      ? (user.user_metadata.full_name as string | undefined)
      : undefined;
  const metaAvatar =
    'user_metadata' in user && user.user_metadata
      ? (user.user_metadata.avatar_url as string | undefined)
      : undefined;
  const displayName =
    metaName || ('displayName' in user ? user.displayName || undefined : undefined) || 'Restaurant Owner';
  const photoUrl =
    metaAvatar || ('photoURL' in user ? user.photoURL || undefined : undefined) || undefined;
  const createdAt =
    ('created_at' in user ? user.created_at : undefined) ||
    ('createdAt' in user ? user.createdAt || undefined : undefined) ||
    new Date().toISOString();

  // Primary path: verify Firebase ID token on the server using Supabase service_role
  // so browser clients never fail on anon RLS (42501) or non-UUID Firebase UIDs.
  if (firebaseIdToken) {
    try {
      const resp = await fetch(`/api/ops/staff-access/me?portal=${encodeURIComponent(portal)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${firebaseIdToken}`,
        },
      });
      const body = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        authorized?: boolean;
        isOwner?: boolean;
        email?: string;
        roles?: StaffRoleOption[];
        permissions?: Record<string, boolean>;
        record?: AuthorizedStaffEmail | null;
        denialReason?: string;
        error?: string;
      };
      if (resp.ok && body.ok) {
        const resolvedOwner = Boolean(body.isOwner || owner);
        const staffRecord = body.record || null;
        const resolvedRoles: StaffRoleOption[] =
          Array.isArray(body.roles) && body.roles.length > 0
            ? body.roles
            : resolvedOwner
              ? ['owner']
              : staffRecord
                ? resolveEffectiveRoles(staffRecord)
                : [];
        const resolvedPermissions =
          body.permissions && Object.keys(body.permissions).length > 0
            ? body.permissions
            : (resolveEffectivePermissions(staffRecord, resolvedOwner) as Record<string, boolean>);

        if (body.authorized) {
          const primaryRole = resolvedOwner ? 'owner' : toAdminRoleOrNull(resolvedRoles) || 'counter';
          const adminProfile: AdminUser | null =
            portal === 'customer' && !resolvedOwner
              ? null
              : {
                  uid: user.id,
                  email: body.email || email,
                  name: staffRecord?.name || displayName || email.split('@')[0],
                  role: primaryRole,
                  roles: resolvedRoles,
                  canManageOffers: resolvedOwner || Boolean(staffRecord?.canManageOffers),
                  canReleaseTables: resolvedOwner || Boolean(staffRecord?.canReleaseTables),
                  active: true,
                  permissions: resolvedPermissions,
                };
          return {
            user,
            email: body.email || email,
            isOwner: resolvedOwner,
            staffRecord,
            adminProfile,
            roles: resolvedRoles,
            authorized: true,
          };
        }

        return {
          user,
          email: body.email || email,
          isOwner: false,
          staffRecord,
          adminProfile: null,
          roles: resolvedRoles,
          authorized: false,
          denialReason:
            body.denialReason ||
            (portal === 'admin'
              ? 'Only the authorized restaurant owner account can open the Admin App.'
              : `Access not authorized for ${email}. Ask the Restaurant Owner to enable your account in Staff Access Control.`),
        };
      }
      // If server returned an explicit auth/403 error and caller is not owner, surface cleanly
      if (!owner && body.error && resp.status >= 400 && resp.status < 500) {
        return {
          user,
          email,
          isOwner: false,
          staffRecord: null,
          adminProfile: null,
          roles: [],
          authorized: false,
          denialReason: body.error,
        };
      }
    } catch {
      // Network/offline fallback handled below
    }
  }

  if (owner) {
    const ownerRecord: AuthorizedStaffEmail = {
      id: email,
      email,
      name: displayName,
      role: 'owner',
      roles: ['owner'],
      canManageOffers: true,
      canReleaseTables: true,
      permissions: resolveEffectivePermissions(null, true),
      status: 'active',
      active: true,
      uid: user.id,
      photoUrl,
      createdBy: 'system',
      createdAt,
      updatedAt: new Date().toISOString(),
    };
    return {
      user,
      email,
      isOwner: true,
      staffRecord: ownerRecord,
      adminProfile: {
        uid: user.id,
        email,
        name: ownerRecord.name,
        role: 'owner',
        roles: ['owner'],
        canManageOffers: true,
        canReleaseTables: true,
        active: true,
        permissions: ownerRecord.permissions as Record<string, boolean>,
      },
      roles: ['owner'],
      authorized: true,
    };
  }

  if (portal === 'customer') {
    return {
      user,
      email,
      isOwner: false,
      staffRecord: null,
      adminProfile: null,
      roles: [],
      authorized: true,
    };
  }

  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    return {
      user,
      email,
      isOwner: false,
      staffRecord: null,
      adminProfile: null,
      roles: [],
      authorized: false,
      denialReason: 'Operational service is temporarily unavailable. Please retry in a moment.',
    };
  }

  // Fallback for direct Supabase Auth sessions (never pass non-UUID Firebase UID to uuid user_id filter)
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(user.id || ''));
  const quotedEmail = `"${email.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const query = supabase.from('staff_access').select('*');
  const {data, error} = isUuid
    ? await query.or(`user_id.eq."${user.id}",email.eq.${quotedEmail}`).maybeSingle()
    : await query.eq('email', email).maybeSingle();

  if (error) {
    return {
      user,
      email,
      isOwner: false,
      staffRecord: null,
      adminProfile: null,
      roles: [],
      authorized: false,
      denialReason:
        'Unable to verify your staff access right now. Please sign in again or contact the Restaurant Owner.',
    };
  }

  if (!data) {
    return {
      user,
      email,
      isOwner: false,
      staffRecord: null,
      adminProfile: null,
      roles: [],
      authorized: false,
      denialReason:
        portal === 'admin'
          ? 'Only the authorized restaurant owner account can open the Admin App.'
          : `Access not authorized for ${email}. Ask the Restaurant Owner to enable your account in Staff Access Control.`,
    };
  }

  const staffRecord = mapSupabaseRowToStaffAccess(data as Record<string, unknown>);
  const roles = resolveEffectiveRoles(staffRecord);
  const active = isRecordActive(staffRecord);
  const allowedForPortal = hasPortalAccess(staffRecord, portal, false);

  if (!active) {
    return {
      user,
      email,
      isOwner: false,
      staffRecord,
      adminProfile: null,
      roles,
      authorized: false,
      denialReason:
        staffRecord.status === 'pending'
          ? 'Your staff access request is pending Owner approval.'
          : `Your staff access is currently ${staffRecord.status}. Contact the Restaurant Owner.`,
    };
  }

  if (!allowedForPortal) {
    return {
      user,
      email,
      isOwner: false,
      staffRecord,
      adminProfile: null,
      roles,
      authorized: false,
      denialReason: `Your assigned role (${roles.join(', ')}) does not include access to the ${portal} portal.`,
    };
  }

  const primaryRole = toAdminRoleOrNull(roles) || 'counter';
  const adminProfile: AdminUser = {
    uid: user.id,
    email,
    name: staffRecord.name || email.split('@')[0],
    role: primaryRole,
    roles,
    canManageOffers: staffRecord.canManageOffers,
    canReleaseTables: staffRecord.canReleaseTables,
    active: true,
    permissions: resolveEffectivePermissions(staffRecord, false) as Record<string, boolean>,
  };

  return {
    user,
    email,
    isOwner: false,
    staffRecord,
    adminProfile,
    roles,
    authorized: true,
  };
}

/**
 * Subscribes to live Supabase Auth state changes.
 */
export function onSupabaseAuthChange(
  callback: (session: Session | null) => void,
): () => void {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return () => {};
  const {data} = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session);
  });
  return () => data.subscription.unsubscribe();
}

/**
 * Formats Supabase / PostgREST / PostgreSQL RLS errors into clear, actionable messages.
 */
export function formatSupabaseFriendlyError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as {message?: unknown}).message || '')
        : String(err || '');

  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as {code?: unknown}).code || '')
      : '';

  if (code === '42501' || /row-level security|permission denied|insufficient_privilege/i.test(raw)) {
    return 'Access denied by database security policy. Verify your staff account is Active with the required role permission in Admin → Staff Access Control.';
  }
  if (code === '23505' || /duplicate key/i.test(raw)) {
    return 'This record already exists (duplicate prevented automatically).';
  }
  if (code === 'PGRST116') {
    return 'Requested record was not found.';
  }
  if (/JWT expired|invalid JWT|not authenticated/i.test(raw)) {
    return 'Your session has expired. Please sign in again.';
  }
  return raw || 'Database operation failed. Please retry.';
}
