import {doc, runTransaction} from 'firebase/firestore';
import {db, isPrimaryOwnerEmail} from '../firebase';
import type {PortalKey} from '../types';

export type StaffPortalTarget = Extract<PortalKey, 'admin' | 'counter' | 'waiter' | 'rider'>;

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

  try {
    const ref = doc(db, 'securityAlerts', alertId);
    let finalCount = attemptCount;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        finalCount = 1;
        tx.set(ref, {
          id: alertId,
          uid: user.uid,
          email: emailLower,
          ...(safeDisplayName ? {displayName: safeDisplayName} : {}),
          portal,
          attemptCount: 1,
          severity: computeAlertSeverity(1),
          status: 'open',
          reason: safeReason,
          source: safeSource,
          firstAttemptAt: nowIso,
          lastAttemptAt: nowIso,
          updatedAt: nowIso,
        });
        return;
      }

      const prevCount = Math.max(1, Number(snap.data()?.attemptCount || 1));
      if (prevCount >= MAX_STORED_ATTEMPTS) {
        finalCount = prevCount;
        return;
      }
      finalCount = prevCount + 1;
      tx.update(ref, {
        attemptCount: finalCount,
        severity: computeAlertSeverity(finalCount),
        status: 'open',
        reason: safeReason,
        lastAttemptAt: nowIso,
        updatedAt: nowIso,
      });
    });

    return {
      reported: true,
      attemptCount: Math.max(attemptCount, finalCount),
      escalated: shouldEscalateToAdminAlert(Math.max(attemptCount, finalCount)),
      alertId,
    };
  } catch {
    // Non-blocking: UI always shows Access Denied even if offline or before rules deploy
    return {reported: false, attemptCount, escalated, alertId};
  }
}
