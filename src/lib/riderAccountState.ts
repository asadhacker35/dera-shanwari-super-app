import type {AuthorizedStaffEmail, RiderRecord} from '../types';
import {resolveEffectiveRoles} from './staffRoles.ts';

export interface RiderApprovalResolution {
  isGmailPreAuthorizedRider: boolean;
  isEffectiveApproved: boolean;
  isSuspended: boolean;
  canSelfHealStatus: boolean;
}

/**
 * Resolves a rider's effective authorization and paused state without trusting
 * stale client flags. Verified owners and active Gmail-authorized riders are
 * always granted access even before their `riders/{uid}` document exists.
 */
export function resolveRiderApprovalState(params: {
  hasUser: boolean;
  isOwnerEmail: boolean;
  effectiveProfile: Pick<RiderRecord, 'status'> | null;
  gmailAuthEntry: AuthorizedStaffEmail | null;
}): RiderApprovalResolution {
  const {hasUser, isOwnerEmail, effectiveProfile, gmailAuthEntry} = params;
  const roles = gmailAuthEntry ? resolveEffectiveRoles(gmailAuthEntry) : [];
  const isGmailPreAuthorizedRider = Boolean(
    hasUser &&
      gmailAuthEntry &&
      gmailAuthEntry.active === true &&
      gmailAuthEntry.status === 'active' &&
      (roles.includes('rider') || roles.includes('owner')),
  );
  const isEffectiveApproved = Boolean(
    effectiveProfile?.status === 'approved' ||
      (hasUser && isOwnerEmail) ||
      isGmailPreAuthorizedRider,
  );
  const isSuspended = !isEffectiveApproved && effectiveProfile?.status === 'suspended';
  // Only owners/admins pass firestore.rules status updates on riders/{uid}.
  // Non-admin Gmail riders must wait for Admin/Owner to update a stale status field.
  const canSelfHealStatus = Boolean(
    hasUser &&
      isOwnerEmail &&
      effectiveProfile &&
      effectiveProfile.status !== 'approved',
  );

  return {
    isGmailPreAuthorizedRider,
    isEffectiveApproved,
    isSuspended,
    canSelfHealStatus,
  };
}

/**
 * Builds the Firestore write needed when an approved Google rider (or Owner)
 * toggles Online/Offline. Uses `set` with merge when `riders/{uid}` does not
 * exist yet so first-time authorized riders never silently no-op or hit not-found.
 */
export function buildGoogleRiderOnlineWrite(params: {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  gmailName?: string | null;
  existingProfile: RiderRecord | null;
  nextOnline: boolean;
  nowIso: string;
}): {
  riderId: string;
  mode: 'set' | 'update';
  payload: Record<string, unknown>;
} {
  const {uid, email, displayName, gmailName, existingProfile, nextOnline, nowIso} = params;
  if (existingProfile) {
    return {
      riderId: existingProfile.id || uid,
      mode: 'update',
      payload: {
        isOnline: nextOnline,
        lastSeenAt: nowIso,
        updatedAt: nowIso,
      },
    };
  }

  return {
    riderId: uid,
    mode: 'set',
    payload: {
      id: uid,
      uid,
      email: (email || '').trim().toLowerCase().slice(0, 200),
      name: (gmailName || displayName || 'Authorized Rider').trim().slice(0, 120),
      phone: '',
      vehicleType: 'Bike',
      plateNumber: '',
      status: 'approved',
      isOnline: nextOnline,
      totalDeliveries: 0,
      lastSeenAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

/**
 * Detects Firebase Admin SDK IAM permission failures (e.g. gRPC code 7 / PERMISSION_DENIED)
 * so server routes return a clear, actionable 503 instead of a raw gRPC stack error.
 */
export function isFirestoreAdminPermissionError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as {code?: unknown; message?: unknown; details?: unknown};
  const code = obj.code;
  if (code === 7 || code === '7' || code === 'permission-denied' || code === 'PERMISSION_DENIED') {
    return true;
  }
  const msg = String(obj.message || obj.details || err).toLowerCase();
  return (
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('caller does not have permission')
  );
}

export function formatRiderPhoneServerError(
  err: unknown,
  fallback: string,
): {status: number; code?: string; error: string} {
  if (isFirestoreAdminPermissionError(err)) {
    return {
      status: 503,
      code: 'ADMIN_SDK_PERMISSION_DENIED',
      error:
        'Phone-only server login is unavailable right now because server Firestore access is not enabled for this Firebase project. Please tap "Or sign in with Google" to log in and go online immediately.',
    };
  }
  return {
    status: 500,
    error: err instanceof Error ? err.message : fallback,
  };
}

/**
 * Normalizes a phone-mode rider error into user-friendly text.
 */
export function formatRiderClientError(message: string): string {
  const raw = String(message || '').trim();
  if (!raw) return 'Unable to complete request. Please try again.';
  if (isFirestoreAdminPermissionError(raw)) {
    return 'Phone-only server login is unavailable because server Firestore access is not enabled. Please tap "Or sign in with Google" below to log in and go online immediately.';
  }
  return raw;
}
