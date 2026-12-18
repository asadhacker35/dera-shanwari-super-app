import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {onDocumentUpdated} from 'firebase-functions/v2/firestore';

const app = initializeApp();

const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID ||
  'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693';

const db = getFirestore(app, FIRESTORE_DATABASE_ID);
const auth = getAuth(app);

const SUPER_ADMIN_EMAIL = 'derashanwarirestaurantfastfood@gmail.com';
const OWNER_EMAILS = new Set<string>([SUPER_ADMIN_EMAIL]);

const VALID_ROLES = [
  'owner',
  'manager',
  'cashier',
  'counter',
  'waiter',
  'kitchen',
  'accountant',
  'rider',
] as const;

type StaffRoleOption = (typeof VALID_ROLES)[number];
type StaffAccessStatus = 'active' | 'suspended' | 'revoked';

const ROLE_PRIORITY: StaffRoleOption[] = [
  'owner',
  'manager',
  'accountant',
  'counter',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
];

function isValidEmail(email: string): boolean {
  return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(email) && email.length <= 200;
}

function pickPrimaryRole(roles: StaffRoleOption[]): StaffRoleOption {
  for (const r of ROLE_PRIORITY) {
    if (roles.includes(r)) return r;
  }
  return 'counter';
}

function isVerifiedSuperAdminCaller(
  callerEmail: string,
  token: Record<string, unknown>,
): boolean {
  return (
    token.email_verified === true &&
    callerEmail === SUPER_ADMIN_EMAIL &&
    (token.superAdmin === undefined || token.superAdmin === true)
  );
}

interface SetStaffAccessInput {
  email?: unknown;
  name?: unknown;
  roles?: unknown;
  status?: unknown;
  canManageOffers?: unknown;
  canReleaseTables?: unknown;
  notes?: unknown;
  reason?: unknown;
}

/**
 * Callable Cloud Function: `setStaffAccess`
 *
 * Strictly restricted to Owner / Super Admin callers.
 * Updates `authorizedEmails/{email}`, syncs Firebase Auth custom claims
 * (`roles`, `canManageOffers`, `canReleaseTables`, `active`, `admin`),
 * revokes refresh tokens when status is `revoked` or `suspended`,
 * and appends an immutable `permissionAuditLogs` entry.
 */
export const setStaffAccess = onCall({region: 'us-east1'}, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  const token = request.auth.token as Record<string, unknown>;
  const callerEmailRaw = typeof token.email === 'string' ? token.email.trim().toLowerCase() : '';
  if (token.email_verified !== true || !callerEmailRaw) {
    throw new HttpsError('permission-denied', 'A verified Google account is required.');
  }

  const authorized = isVerifiedSuperAdminCaller(callerEmailRaw, token);
  if (!authorized) {
    throw new HttpsError(
      'permission-denied',
      'Access Denied: Only the Master Super Admin account may modify staff access and claims.',
    );
  }

  const payload = (request.data || {}) as SetStaffAccessInput;
  const targetEmail =
    typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!isValidEmail(targetEmail)) {
    throw new HttpsError('invalid-argument', 'A valid target email address is required.');
  }

  const targetName =
    typeof payload.name === 'string' ? payload.name.trim().slice(0, 120) : '';
  if (!targetName) {
    throw new HttpsError('invalid-argument', 'Staff name is required.');
  }

  const rawRoles = Array.isArray(payload.roles) ? payload.roles : [];
  const validRoleSet = new Set<string>(VALID_ROLES);
  const roles = Array.from(
    new Set(
      rawRoles.filter(
        (r): r is StaffRoleOption => typeof r === 'string' && validRoleSet.has(r),
      ),
    ),
  );
  if (roles.length === 0 || roles.length > 8) {
    throw new HttpsError(
      'invalid-argument',
      'At least one valid staff role (maximum 8) is required.',
    );
  }

  const status: StaffAccessStatus =
    payload.status === 'active' ||
    payload.status === 'suspended' ||
    payload.status === 'revoked'
      ? payload.status
      : 'active';

  if (targetEmail !== SUPER_ADMIN_EMAIL && roles.includes('owner')) {
    throw new HttpsError(
      'permission-denied',
      'Only the Master Super Admin account may hold the owner role.',
    );
  }

  // Protect primary Owner emails from being accidentally revoked or demoted
  if (OWNER_EMAILS.has(targetEmail) && (status !== 'active' || !roles.includes('owner'))) {
    throw new HttpsError(
      'failed-precondition',
      'Primary owner accounts cannot be revoked or stripped of the owner role.',
    );
  }

  const isTargetSuperAdmin = targetEmail === SUPER_ADMIN_EMAIL;
  const active = isTargetSuperAdmin ? true : status === 'active';
  const primaryRole = isTargetSuperAdmin ? 'owner' : pickPrimaryRole(roles);
  const isAdminClaim = isTargetSuperAdmin;
  const isSuperAdminClaim = isTargetSuperAdmin;
  const hasCounterPrivilege =
    isTargetSuperAdmin || (active && roles.some((r) => r === 'counter' || r === 'cashier' || r === 'kitchen' || r === 'manager'));
  const canManageOffers =
    isTargetSuperAdmin ||
    (active &&
      Boolean(payload.canManageOffers) &&
      roles.some((r) => r === 'counter' || r === 'cashier' || r === 'kitchen' || r === 'manager'));
  const canReleaseTables =
    isTargetSuperAdmin ||
    (active && (hasCounterPrivilege || Boolean(payload.canReleaseTables)));

  const notes =
    typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 300) : undefined;
  const reason =
    typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 400) : undefined;

  const nowIso = new Date().toISOString();
  const docRef = db.collection('authorizedEmails').doc(targetEmail);
  const prevSnap = await docRef.get();
  const prevData = prevSnap.exists ? prevSnap.data() || {} : null;

  let targetUid: string | undefined =
    typeof prevData?.uid === 'string' ? prevData.uid : undefined;
  let tokensRevoked = false;
  let claimsSynced = false;

  try {
    const userRecord = await auth.getUserByEmail(targetEmail);
    targetUid = userRecord.uid;
    await auth.setCustomUserClaims(userRecord.uid, {
      roles: active ? roles : [],
      canManageOffers,
      canReleaseTables,
      active,
      admin: isAdminClaim,
      superAdmin: isSuperAdminClaim,
    });
    claimsSynced = true;

    if (!isTargetSuperAdmin && (status === 'revoked' || status === 'suspended')) {
      await auth.revokeRefreshTokens(userRecord.uid);
      tokensRevoked = true;
    }
  } catch (err: unknown) {
    const code = (err as {code?: string})?.code;
    if (code !== 'auth/user-not-found') {
      throw new HttpsError(
        'internal',
        `Failed to update Firebase Auth claims for ${targetEmail}.`,
      );
    }
  }

  const nextRecord: Record<string, unknown> = {
    id: targetEmail,
    email: targetEmail,
    name: targetName,
    role: primaryRole,
    roles,
    canManageOffers: Boolean(payload.canManageOffers),
    canReleaseTables: Boolean(payload.canReleaseTables),
    status,
    active,
    createdBy: typeof prevData?.createdBy === 'string' ? prevData.createdBy : callerEmailRaw,
    createdAt: typeof prevData?.createdAt === 'string' ? prevData.createdAt : nowIso,
    updatedAt: nowIso,
  };
  if (targetUid) nextRecord.uid = targetUid;
  if (notes !== undefined) nextRecord.notes = notes;
  if (typeof prevData?.photoUrl === 'string') nextRecord.photoUrl = prevData.photoUrl;
  if (typeof prevData?.lastLoginAt === 'string') nextRecord.lastLoginAt = prevData.lastLoginAt;
  if (typeof prevData?.lastActivityAt === 'string') {
    nextRecord.lastActivityAt = prevData.lastActivityAt;
  }

  await docRef.set(nextRecord, {merge: true});

  const action = !prevData
    ? 'grant'
    : status === 'revoked'
      ? 'revoke'
      : status === 'suspended'
        ? 'suspend'
        : prevData.status !== 'active' && status === 'active'
          ? 'activate'
          : 'role_change';

  const auditId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await db.collection('permissionAuditLogs').doc(auditId).set({
    id: auditId,
    action,
    targetEmail,
    targetName,
    previousRole: typeof prevData?.role === 'string' ? prevData.role : null,
    newRole: primaryRole,
    previousStatus: typeof prevData?.status === 'string' ? prevData.status : null,
    newStatus: status,
    reason: reason || `Roles: ${roles.join(', ')}`,
    actorEmail: callerEmailRaw,
    actorUid: request.auth.uid,
    createdAt: nowIso,
  });

  return {
    ok: true,
    email: targetEmail,
    role: primaryRole,
    roles,
    status,
    active,
    canManageOffers,
    canReleaseTables,
    claimsSynced,
    tokensRevoked,
    auditId,
  };
});

/**
 * Callable Cloud Function: `syncSuperAdminClaim`
 *
 * Exclusively grants/refreshes the protected `superAdmin: true` custom claim
 * ONLY for the verified Master Super Admin account (`derashanwarirestaurantfastfood@gmail.com`).
 * All other callers are strictly denied.
 */
export const syncSuperAdminClaim = onCall({region: 'us-east1'}, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }
  const token = request.auth.token as Record<string, unknown>;
  const callerEmail = typeof token.email === 'string' ? token.email.trim().toLowerCase() : '';
  if (token.email_verified !== true || callerEmail !== SUPER_ADMIN_EMAIL) {
    throw new HttpsError(
      'permission-denied',
      'Access Denied: Only the Master Super Admin account may sync Super Admin claims.',
    );
  }

  await auth.setCustomUserClaims(request.auth.uid, {
    roles: ['owner'],
    canManageOffers: true,
    canReleaseTables: true,
    active: true,
    admin: true,
    superAdmin: true,
  });

  const nowIso = new Date().toISOString();
  await Promise.all([
    db.collection('authorizedEmails').doc(SUPER_ADMIN_EMAIL).set(
      {
        id: SUPER_ADMIN_EMAIL,
        email: SUPER_ADMIN_EMAIL,
        name: 'Dera Shanwari Super Admin',
        role: 'owner',
        roles: ['owner'],
        canManageOffers: true,
        canReleaseTables: true,
        status: 'active',
        active: true,
        uid: request.auth.uid,
        updatedAt: nowIso,
      },
      {merge: true},
    ),
    db.collection('admins').doc(request.auth.uid).set(
      {
        uid: request.auth.uid,
        email: SUPER_ADMIN_EMAIL,
        name: 'Dera Shanwari Super Admin',
        role: 'owner',
        roles: ['owner'],
        canManageOffers: true,
        canReleaseTables: true,
        active: true,
        updatedAt: nowIso,
      },
      {merge: true},
    ),
  ]);

  return {
    ok: true,
    superAdmin: true,
    email: SUPER_ADMIN_EMAIL,
    uid: request.auth.uid,
  };
});

/**
 * Firestore Trigger: `onOrderStatusChangeAudit`
 *
 * Tamper-proof backend audit trail: whenever an order's `status` (or `operationalState`)
 * changes, appends an immutable event document under `orders/{orderId}/events`.
 */
export const onOrderStatusChangeAudit = onDocumentUpdated(
  {
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
    region: 'us-east1',
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    const fromStatus = typeof before.status === 'string' ? before.status : 'unknown';
    const toStatus = typeof after.status === 'string' ? after.status : 'unknown';
    const fromOp =
      typeof before.operationalState === 'string' ? before.operationalState : '';
    const toOp =
      typeof after.operationalState === 'string' ? after.operationalState : '';

    if (fromStatus === toStatus && fromOp === toOp) {
      return;
    }

    const orderId = event.params.orderId;
    const nowIso = new Date().toISOString();
    const eventId = `srv_status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const actorEmail =
      (typeof after.updatedBy === 'string' && after.updatedBy) ||
      (typeof after.lastEditedBy === 'string' && after.lastEditedBy) ||
      'system@dera-shanwari.cloud';

    const noteParts: string[] = [`Status: ${fromStatus} -> ${toStatus}`];
    if (fromOp !== toOp && toOp) {
      noteParts.push(`OperationalState: ${fromOp || 'none'} -> ${toOp}`);
    }
    if (typeof after.paymentState === 'string' && after.paymentState !== before.paymentState) {
      noteParts.push(`PaymentState: ${String(before.paymentState || 'none')} -> ${after.paymentState}`);
    }

    await db
      .collection('orders')
      .doc(orderId)
      .collection('events')
      .doc(eventId)
      .set({
        id: eventId,
        orderId,
        action: 'server_status_transition_audit',
        fromStatus,
        toStatus,
        actorEmail,
        note: noteParts.join(' | ').slice(0, 400),
        createdAt: nowIso,
      });
  },
);
