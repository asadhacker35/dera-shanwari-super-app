import {normalizeAuthorizedEmailKey} from './orderStateMachine';
import {buildScopedKey, getActiveSessionFromWindow} from './multiSessionAuth';

export type FastSessionPortal = 'admin' | 'counter' | 'waiter' | 'rider' | 'kitchen';

export interface FastSessionMarker {
  uid: string;
  email: string;
  role: string;
  portal: FastSessionPortal;
  verifiedAt: number;
}

export const FAST_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MARKER_PREFIX = 'dera_fast_session_v1_';
const LAST_PORTAL_KEY = 'dera_last_portal_v1';

const ALL_PORTALS: FastSessionPortal[] = ['admin', 'counter', 'waiter', 'rider', 'kitchen'];

export function getFastSessionKey(portal: FastSessionPortal, scope?: string): string {
  const effectiveScope = scope ?? (typeof window !== 'undefined' ? getActiveSessionFromWindow().storageScope : portal);
  return buildScopedKey(`${MARKER_PREFIX}${portal}`, effectiveScope);
}

function getPreferredStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined') {
      const active = getActiveSessionFromWindow();
      if (active.useTabSessionPersistence && typeof sessionStorage !== 'undefined') {
        return sessionStorage;
      }
    }
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function isMarkerValid(
  marker: FastSessionMarker | null | undefined,
  expectedPortal: FastSessionPortal,
  expectedUid?: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (!marker || typeof marker !== 'object') return false;
  if (!marker.uid || !marker.email || !marker.role) return false;
  if (marker.portal !== expectedPortal) return false;
  if (expectedUid && marker.uid !== expectedUid) return false;
  if (!Number.isFinite(marker.verifiedAt) || marker.verifiedAt <= 0) return false;
  const ageMs = nowMs - marker.verifiedAt;
  if (ageMs < -5 * 60 * 1000 || ageMs > FAST_SESSION_TTL_MS) return false;
  return true;
}

export function saveFastSessionMarker(params: {
  uid: string;
  email: string;
  role: string;
  portal: FastSessionPortal;
  verifiedAt?: number;
}): FastSessionMarker | null {
  if (!params.uid || !params.email) return null;
  const marker: FastSessionMarker = {
    uid: params.uid.trim(),
    email: normalizeAuthorizedEmailKey(params.email),
    role: String(params.role || 'staff').trim().toLowerCase(),
    portal: params.portal,
    verifiedAt: params.verifiedAt ?? Date.now(),
  };
  try {
    const store = getPreferredStorage();
    if (store) {
      store.setItem(getFastSessionKey(params.portal), JSON.stringify(marker));
    }
    if (typeof localStorage !== 'undefined' && store === localStorage) {
      localStorage.setItem(LAST_PORTAL_KEY, params.portal);
    }
  } catch {
    // Storage unavailable (private browsing / quota)
  }
  return marker;
}

export function readValidFastSessionMarker(
  portal: FastSessionPortal,
  expectedUid?: string | null,
  nowMs: number = Date.now(),
): FastSessionMarker | null {
  try {
    const store = getPreferredStorage();
    if (!store) return null;
    const key = getFastSessionKey(portal);
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FastSessionMarker;
    if (!isMarkerValid(parsed, portal, expectedUid, nowMs)) {
      store.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearFastSessionMarker(portal: FastSessionPortal): void {
  try {
    const store = getPreferredStorage();
    if (store) {
      store.removeItem(getFastSessionKey(portal));
    }
  } catch {
    // ignore
  }
}

export function clearAllFastSessionMarkers(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    for (const p of ALL_PORTALS) {
      localStorage.removeItem(getFastSessionKey(p));
    }
    localStorage.removeItem(LAST_PORTAL_KEY);
  } catch {
    // ignore
  }
}

export function saveLastUsedPortal(portal: FastSessionPortal | 'customer'): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_PORTAL_KEY, portal);
    }
  } catch {
    // ignore
  }
}

export function readLastUsedPortal(): FastSessionPortal | 'customer' | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_PORTAL_KEY);
    if (
      raw === 'admin' ||
      raw === 'counter' ||
      raw === 'waiter' ||
      raw === 'rider' ||
      raw === 'kitchen' ||
      raw === 'customer'
    ) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}
