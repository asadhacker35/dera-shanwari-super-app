"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.onOrderStatusChangeAudit = exports.syncSuperAdminClaim = exports.setStaffAccess = void 0;
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const firestore_2 = require("firebase-functions/v2/firestore");
const app = (0, app_1.initializeApp)();
const FIRESTORE_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID ||
    'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693';
const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DATABASE_ID);
const auth = (0, auth_1.getAuth)(app);
const SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';
const OWNER_EMAILS = new Set([SUPER_ADMIN_EMAIL]);
const VALID_ROLES = [
    'owner',
    'manager',
    'cashier',
    'counter',
    'waiter',
    'kitchen',
    'accountant',
    'rider',
];
const ROLE_PRIORITY = [
    'owner',
    'manager',
    'accountant',
    'counter',
    'cashier',
    'waiter',
    'kitchen',
    'rider',
];
function isValidEmail(email) {
    return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(email) && email.length <= 200;
}
function pickPrimaryRole(roles) {
    for (const r of ROLE_PRIORITY) {
        if (roles.includes(r))
            return r;
    }
    return 'counter';
}
function isVerifiedSuperAdminCaller(callerEmail, token) {
    return (token.email_verified === true &&
        OWNER_EMAILS.has(callerEmail.trim().toLowerCase()) &&
        token.superAdmin !== false);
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
exports.setStaffAccess = (0, https_1.onCall)({ region: 'us-east1' }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const token = request.auth.token;
    const callerEmailRaw = typeof token.email === 'string' ? token.email.trim().toLowerCase() : '';
    if (token.email_verified !== true || !callerEmailRaw) {
        throw new https_1.HttpsError('permission-denied', 'A verified Google account is required.');
    }
    const authorized = isVerifiedSuperAdminCaller(callerEmailRaw, token);
    if (!authorized) {
        throw new https_1.HttpsError('permission-denied', `Only the verified Super Admin (${SUPER_ADMIN_EMAIL}) may modify staff access and claims.`);
    }
    const payload = (request.data || {});
    const targetEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!isValidEmail(targetEmail)) {
        throw new https_1.HttpsError('invalid-argument', 'A valid target email address is required.');
    }
    const targetName = typeof payload.name === 'string' ? payload.name.trim().slice(0, 120) : '';
    if (!targetName) {
        throw new https_1.HttpsError('invalid-argument', 'Staff name is required.');
    }
    const rawRoles = Array.isArray(payload.roles) ? payload.roles : [];
    const validRoleSet = new Set(VALID_ROLES);
    const roles = Array.from(new Set(rawRoles.filter((r) => typeof r === 'string' && validRoleSet.has(r))));
    if (roles.length === 0 || roles.length > 8) {
        throw new https_1.HttpsError('invalid-argument', 'At least one valid staff role (maximum 8) is required.');
    }
    const isTargetOwner = OWNER_EMAILS.has(targetEmail);
    if (!isTargetOwner && roles.includes('owner')) {
        throw new https_1.HttpsError('permission-denied', 'The owner role is exclusively reserved for the Master Super Admin account.');
    }
    const status = payload.status === 'active' ||
        payload.status === 'suspended' ||
        payload.status === 'revoked'
        ? payload.status
        : 'active';
    // Protect primary Owner emails from being accidentally revoked or demoted
    if (isTargetOwner && (status !== 'active' || !roles.includes('owner'))) {
        throw new https_1.HttpsError('failed-precondition', 'Master Super Admin account cannot be revoked or stripped of the owner role.');
    }
    const active = status === 'active';
    const primaryRole = pickPrimaryRole(roles);
    const isAdminClaim = isTargetOwner && active;
    const canManageOffers = active &&
        (isTargetOwner ||
            roles.includes('manager') ||
            (Boolean(payload.canManageOffers) && roles.includes('counter')));
    const canReleaseTables = active &&
        (isTargetOwner ||
            roles.includes('manager') ||
            roles.includes('counter') ||
            Boolean(payload.canReleaseTables));
    const notes = typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 300) : undefined;
    const reason = typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 400) : undefined;
    const nowIso = new Date().toISOString();
    const docRef = db.collection('authorizedEmails').doc(targetEmail);
    const prevSnap = await docRef.get();
    const prevData = prevSnap.exists ? prevSnap.data() || {} : null;
    let targetUid = typeof prevData?.uid === 'string' ? prevData.uid : undefined;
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
            superAdmin: isTargetOwner && active,
        });
        claimsSynced = true;
        if (status === 'revoked' || status === 'suspended') {
            await auth.revokeRefreshTokens(userRecord.uid);
            tokensRevoked = true;
        }
    }
    catch (err) {
        const code = err?.code;
        if (code !== 'auth/user-not-found') {
            throw new https_1.HttpsError('internal', `Failed to update Firebase Auth claims for ${targetEmail}.`);
        }
    }
    const nextRecord = {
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
    if (targetUid)
        nextRecord.uid = targetUid;
    if (notes !== undefined)
        nextRecord.notes = notes;
    if (typeof prevData?.photoUrl === 'string')
        nextRecord.photoUrl = prevData.photoUrl;
    if (typeof prevData?.lastLoginAt === 'string')
        nextRecord.lastLoginAt = prevData.lastLoginAt;
    if (typeof prevData?.lastActivityAt === 'string') {
        nextRecord.lastActivityAt = prevData.lastActivityAt;
    }
    await docRef.set(nextRecord, { merge: true });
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
 * Strictly restricted to the verified Master Super Admin account (`derashanwariresturantfastfood@gmail.com`).
 * Establishes and refreshes `superAdmin: true` and `admin: true` Firebase Auth custom claims
 * and guarantees the Super Admin registry record remains active.
 */
exports.syncSuperAdminClaim = (0, https_1.onCall)({ region: 'us-east1' }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const token = request.auth.token;
    const callerEmail = typeof token.email === 'string' ? token.email.trim().toLowerCase() : '';
    if (token.email_verified !== true || !OWNER_EMAILS.has(callerEmail)) {
        throw new https_1.HttpsError('permission-denied', `Only the verified Super Admin (${SUPER_ADMIN_EMAIL}) may sync Super Admin claims.`);
    }
    await auth.setCustomUserClaims(request.auth.uid, {
        superAdmin: true,
        admin: true,
        active: true,
        roles: ['owner'],
        canManageOffers: true,
        canReleaseTables: true,
    });
    const nowIso = new Date().toISOString();
    await db.collection('authorizedEmails').doc(callerEmail).set({
        id: callerEmail,
        email: callerEmail,
        name: 'Dera Shanwari Owner',
        role: 'owner',
        roles: ['owner'],
        canManageOffers: true,
        canReleaseTables: true,
        status: 'active',
        active: true,
        uid: request.auth.uid,
        createdBy: callerEmail,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
    }, { merge: true });
    return {
        ok: true,
        superAdmin: true,
        email: callerEmail,
    };
});
/**
 * Firestore Trigger: `onOrderStatusChangeAudit`
 *
 * Tamper-proof backend audit trail: whenever an order's `status` (or `operationalState`)
 * changes, appends an immutable event document under `orders/{orderId}/events`.
 */
exports.onOrderStatusChangeAudit = (0, firestore_2.onDocumentUpdated)({
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
    region: 'us-east1',
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    const fromStatus = typeof before.status === 'string' ? before.status : 'unknown';
    const toStatus = typeof after.status === 'string' ? after.status : 'unknown';
    const fromOp = typeof before.operationalState === 'string' ? before.operationalState : '';
    const toOp = typeof after.operationalState === 'string' ? after.operationalState : '';
    if (fromStatus === toStatus && fromOp === toOp) {
        return;
    }
    const orderId = event.params.orderId;
    const nowIso = new Date().toISOString();
    const eventId = `srv_status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const actorEmail = (typeof after.updatedBy === 'string' && after.updatedBy) ||
        (typeof after.lastEditedBy === 'string' && after.lastEditedBy) ||
        'system@dera-shanwari.cloud';
    const noteParts = [`Status: ${fromStatus} -> ${toStatus}`];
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
});
//# sourceMappingURL=index.js.map