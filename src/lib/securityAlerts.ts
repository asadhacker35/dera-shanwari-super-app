import {doc, setDoc} from 'firebase/firestore';
import {auth, db, isPrimaryOwnerEmail} from '../firebase';
import {apiUrl} from './apiClient';
import type {PortalKey} from '../types';

export type StaffPortalTarget = Extract<PortalKey, 'admin' | 'counter' | 'waiter' | 'rider'> | 'kitchen';

export const REPEATED_ATTEMPT_THRESHOLD = 3;
export const ALERT_WRITE_COOLDOWN_MS = 1500;
const MAX_STORED_ATTEMPTS = 500;
const SESSION_KEY_PREFIX = 'dera_unauth_attempt_v1:';

const memoryAttempts = new Map<string, number>();
const lastWriteAtByKey = new Map<string, number>();

export function sanitizeUidForDocId(uid: string): string {
  return String(uid || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 96);
}

export function buildSecurityAlertDocId(uid: string, portal: StaffPortalTarget): string {
  const safeUid = sanitizeUidForDocId(uid);
  return `sec_${safeUid}_${portal}`;
}

export function computeAlertSeverity(attemptCount: number): 'warning' | 'critical' {
  return attemptCount >= REPEATED_ATTEMPT_THRESHOLD ? 'critical' : 'warning';
}

export function shouldEscalateToAdminAlert(attemptCount: number): boolean {
  return attemptCount >= REPEATED_ATTEMPT_THRESHOLD;
}

export function buildUnauthorizedReasonMessage(params: {
  portal: StaffPortalTarget;
  email: string;
  attemptCount: number;
  detail?: string;
}): string {
  const portalLabel =
    params.portal === 'admin'
      ? 'Admin Portal'
      : params.portal === 'counter'
        ? 'Counter Portal'
        : params.portal === 'kitchen'
          ? 'Kitchen Display'
          : params.portal === 'waiter'
            ? 'Waiter Portal'
            : 'Rider Portal';
  const base = params.detail?.trim()
    ? params.detail.trim()
    : `Unauthorized Gmail (${params.email}) attempted to enter ${portalLabel}.`;
  return base.slice(0, 380);
}

function getStorageKey(uid: string, portal: StaffPortalTarget): string {
  return `${SESSION_KEY_PREFIX}${sanitizeUidForDocId(uid)}:${portal}`;
}

export function getLocalAttemptCount(uid: string, portal: StaffPortalTarget): number {
  const key = getStorageKey(uid, portal);
  const mem = memoryAttempts.get(key) || 0;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const stored = Number(sessionStorage.getItem(key) || '0');
      if (Number.isFinite(stored) && stored > mem) return Math.floor(stored);
    }
  } catch {
    // ignore storage errors
  }
  return mem;
}

export function incrementLocalAttemptCount(uid: string, portal: StaffPortalTarget): number {
  const key = getStorageKey(uid, portal);
  const next = Math.min(MAX_STORED_ATTEMPTS, getLocalAttemptCount(uid, portal) + 1);
  memoryAttempts.set(key, next);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, String(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export interface ReportUnauthorizedParams {
  user: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    emailVerified?: boolean;
  } | null;
  portal: StaffPortalTarget;
  reason?: string;
  source?: string;
}

export interface ReportUnauthorizedResult {
  reported: boolean;
  attemptCount: number;
  escalated: boolean;
  alertId: string | null;
}

/**
 * Tracks unauthorized portal entry attempts per verified (uid, portal) and writes a
 * single deterministic alert document into `securityAlerts/sec_{uid}_{portal}` so
 * Master Super Admin sees repeated unauthorized attempts directly inside Admin App.
 */
export async function reportUnauthorizedAccessAttempt(
  params: ReportUnauthorizedParams,
): Promise<ReportUnauthorizedResult> {
  const {user, portal} = params;
  if (!user?.uid || !user.email || !user.emailVerified) {
    return {reported: false, attemptCount: 0, escalated: false, alertId: null};
  }
  const emailLower = user.email.trim().toLowerCase();
  // Never raise unauthorized alerts against the legitimate Super Admin account
  if (isPrimaryOwnerEmail(emailLower)) {
    return {reported: false, attemptCount: 0, escalated: false, alertId: null};
  }

  const safeUid = sanitizeUidForDocId(user.uid);
  if (!safeUid) {
    return {reported: false, attemptCount: 0, escalated: false, alertId: null};
  }

  const attemptCount = incrementLocalAttemptCount(safeUid, portal);
  const escalated = shouldEscalateToAdminAlert(attemptCount);
  const alertId = buildSecurityAlertDocId(safeUid, portal);
  const throttleKey = `${safeUid}:${portal}`;
  const nowMs = Date.now();
  const prevMs = lastWriteAtByKey.get(throttleKey) || 0;

  if (nowMs - prevMs < ALERT_WRITE_COOLDOWN_MS) {
    return {reported: false, attemptCount, escalated, alertId};
  }
  lastWriteAtByKey.set(throttleKey, nowMs);

  const nowIso = new Date(nowMs).toISOString();
  const safeReason = buildUnauthorizedReasonMessage({
    portal,
    email: emailLower,
    attemptCount,
    detail: params.reason,
  });
  const safeDisplayName = String(user.displayName || '').trim().slice(0, 120);
  const safeSource = String(params.source || 'portal_gate').trim().slice(0, 60);

  // Primary path: authenticated backend endpoint (Admin SDK can safely upsert/increment
  // without exposing securityAlerts read access to non-admin clients).
  try {
    const idToken =
      auth.currentUser && auth.currentUser.uid === user.uid
        ? await auth.currentUser.getIdToken().catch(() => null)
        : null;
    if (idToken) {
      const resp = await fetch(apiUrl('/api/security/unauthorized-attempt'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          portal,
          displayName: safeDisplayName,
          reason: safeReason,
          source: safeSource,
        }),
      });
      if (resp.ok) {
        const json = (await resp.json().catch(() => ({}))) as {
          recorded?: boolean;
          attemptCount?: number;
          alertId?: string;
        };
        const finalCount = Math.max(attemptCount, Number(json.attemptCount || attemptCount));
        return {
          reported: Boolean(json.recorded),
          attemptCount: finalCount,
          escalated: shouldEscalateToAdminAlert(finalCount),
          alertId: json.alertId || alertId,
        };
      }
    }
  } catch {
    // Fall through to best-effort client create below
  }

  // Fallback path: direct create (allowed by firestore.rules `allow create: if isSignedIn();`)
  try {
    const ref = doc(db, 'securityAlerts', alertId);
    await setDoc(ref, {
      id: alertId,
      uid: user.uid,
      email: emailLower,
      ...(safeDisplayName ? {displayName: safeDisplayName} : {}),
      portal,
      attemptCount,
      severity: computeAlertSeverity(attemptCount),
      status: 'open',
      reason: safeReason,
      source: safeSource,
      firstAttemptAt: nowIso,
      lastAttemptAt: nowIso,
      updatedAt: nowIso,
    });
    return {
      reported: true,
      attemptCount,
      escalated: shouldEscalateToAdminAlert(attemptCount),
      alertId,
    };
  } catch {
    // Non-blocking: UI always shows Access Denied even if offline
    return {reported: false, attemptCount, escalated, alertId};
  }
}
