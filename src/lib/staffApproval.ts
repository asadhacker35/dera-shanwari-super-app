import type {AuthorizedStaffEmail, StaffRoleOption} from '../types';
import {ALL_STAFF_PERMISSION_KEYS} from './staffRoles';

/**
 * Zahid lazmi shart 29 Dec 2026: Counter, Admin, Waiter, Rider, chaaron
 * apps mein naya profile sign in pending mein Admin ke paas jayega.
 * Admin approve kare to access, warna pending page hi rahega.
 * Reject ho to access band rahega, khud se dobara pending nahi banega.
 */

export type StaffApprovalPortal = 'admin' | 'counter' | 'waiter' | 'rider' | 'kitchen';

export const STAFF_APPROVAL_PORTALS: StaffApprovalPortal[] = [
  'admin',
  'counter',
  'waiter',
  'rider',
  'kitchen',
];

/**
 * Pending request ka manga hua role. Ye access nahi hai, sirf darkhwast hai.
 * Admin approve karte waqt Staff Access mein asal role khud chunta hai.
 * Admin portal ki darkhwast manager mangti hai, owner/admin kabhi nahi,
 * taake pending record se total sale wala haq khud na ban jaye.
 */
export function requestedRoleForPortal(portal: StaffApprovalPortal): StaffRoleOption {
  switch (portal) {
    case 'admin':
      return 'manager';
    case 'waiter':
      return 'waiter';
    case 'rider':
      return 'rider';
    case 'kitchen':
      return 'kitchen';
    case 'counter':
    default:
      return 'counter';
  }
}

export function portalLabelEn(portal: StaffApprovalPortal): string {
  switch (portal) {
    case 'admin':
      return 'Admin';
    case 'waiter':
      return 'Waiter';
    case 'rider':
      return 'Rider';
    case 'kitchen':
      return 'Kitchen';
    case 'counter':
    default:
      return 'Counter';
  }
}

export function portalLabelUr(portal: StaffApprovalPortal): string {
  switch (portal) {
    case 'admin':
      return 'ایڈمن';
    case 'waiter':
      return 'ویٹر';
    case 'rider':
      return 'رائیڈر';
    case 'kitchen':
      return 'کچن';
    case 'counter':
    default:
      return 'کاؤنٹر';
  }
}

export const PENDING_APPROVAL_COPY = {
  titleEn: 'Waiting for Admin Approval',
  titleUr: 'ایڈمن کی منظوری باقی ہے',
  bodyEn:
    'Your sign-in request has been sent to Admin. You cannot open this portal, see orders, or see total sale until Admin approves you. This page will unlock automatically after approval.',
  bodyUr:
    'آپ کی سائن اِن درخواست ایڈمن کو بھیج دی گئی ہے۔ جب تک ایڈمن منظوری نہیں دیتا، آپ یہ پورٹل نہیں کھول سکتے، آرڈر نہیں دیکھ سکتے اور کل فروخت بھی نہیں دیکھ سکتے۔ منظوری کے بعد یہ صفحہ خود کھل جائے گا۔',
  rejectedTitleEn: 'Access Not Approved',
  rejectedTitleUr: 'رسائی منظور نہیں ہوئی',
  rejectedBodyEn:
    'Admin has not approved this account, so portal access is closed. Please contact the restaurant Admin.',
  rejectedBodyUr:
    'ایڈمن نے اس اکاؤنٹ کی منظوری نہیں دی، اس لیے پورٹل تک رسائی بند ہے۔ براہ کرم ریستوران کے ایڈمن سے رابطہ کریں۔',
} as const;

export function pendingApprovalMessage(portal: StaffApprovalPortal, email: string): string {
  return (
    `${PENDING_APPROVAL_COPY.titleEn} (${portalLabelEn(portal)}): ${email}. ` +
    `${PENDING_APPROVAL_COPY.bodyEn} ` +
    `${PENDING_APPROVAL_COPY.titleUr} (${portalLabelUr(portal)})۔ ${PENDING_APPROVAL_COPY.bodyUr}`
  );
}

export function buildPendingStaffRecord(params: {
  uid: string;
  email: string;
  name?: string | null;
  photoUrl?: string | null;
  portal: StaffApprovalPortal;
  nowIso?: string;
}): AuthorizedStaffEmail {
  const email = params.email.trim().toLowerCase();
  const nowIso = params.nowIso || new Date().toISOString();
  const role = requestedRoleForPortal(params.portal);
  const permissions = Object.fromEntries(
    ALL_STAFF_PERMISSION_KEYS.map((key) => [key, false]),
  ) as AuthorizedStaffEmail['permissions'];
  return {
    id: email,
    email,
    name: (params.name || '').trim().slice(0, 120) || email.split('@')[0] || 'Staff',
    role,
    roles: [role],
    canManageOffers: false,
    canReleaseTables: false,
    permissions,
    status: 'pending',
    active: false,
    uid: params.uid,
    photoUrl: params.photoUrl ? params.photoUrl.slice(0, 950) : undefined,
    notes: `Requested ${portalLabelEn(params.portal)} access by sign-in`,
    requestedPortal: params.portal,
    approvalRequestedAt: nowIso,
    createdBy: 'self-sign-in',
    createdAt: nowIso,
    updatedAt: nowIso,
    lastLoginAt: nowIso,
    lastActivityAt: nowIso,
  };
}

export function staffApprovalNotificationId(uid: string, portal: StaffApprovalPortal): string {
  const safeUid = String(uid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
  return `staff_approval_${safeUid}_${portal}`;
}

/**
 * Admin notification record. Deterministic id hai taake har sign-in par
 * nayi notification na bane. Push request isi id ko eventId banata hai.
 */
export function buildStaffApprovalNotification(params: {
  uid: string;
  email: string;
  name?: string | null;
  portal: StaffApprovalPortal;
  nowIso?: string;
}): Record<string, unknown> {
  const email = params.email.trim().toLowerCase();
  const nowIso = params.nowIso || new Date().toISOString();
  const id = staffApprovalNotificationId(params.uid, params.portal);
  const displayName = (params.name || '').trim().slice(0, 120) || email;
  return {
    id,
    type: 'staff_approval_request',
    title: `New ${portalLabelEn(params.portal)} sign-in waiting for approval`,
    message:
      `${displayName} (${email}) signed in to the ${portalLabelEn(params.portal)} app ` +
      `and is waiting in Staff Access. Approve or reject there. ` +
      `نیا ${portalLabelUr(params.portal)} سائن اِن منظوری کے لیے ایڈمن کے پاس ہے۔`,
    channel: 'in_app',
    targetAudience: 'admin',
    targetRole: 'admin',
    staffUid: params.uid,
    staffEmail: email,
    requestedPortal: params.portal,
    status: 'pending_manual',
    read: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export type StaffApprovalState = 'approved' | 'pending' | 'rejected' | 'none';

export function resolveStaffApprovalState(
  record?: Pick<AuthorizedStaffEmail, 'active' | 'status'> | null,
): StaffApprovalState {
  if (!record) return 'none';
  if (record.status === 'pending') return 'pending';
  if (record.status === 'suspended' || record.status === 'revoked') return 'rejected';
  if (record.active === true && (!record.status || record.status === 'active')) {
    return 'approved';
  }
  return 'rejected';
}

/** Pending ya rejected ko kisi portal ka data access nahi. */
export function staffApprovalAllowsPortalData(
  record?: Pick<AuthorizedStaffEmail, 'active' | 'status'> | null,
): boolean {
  return resolveStaffApprovalState(record) === 'approved';
}
