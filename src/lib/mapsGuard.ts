/**
 * Pure classification & runtime guard helpers for Google Maps Platform JS API.
 * Keeps auth/key failures distinct from quota exhaustion and prevents mounting
 * AdvancedMarkerElement after an auth failure (which triggers marker.js crashes).
 */

export type MapsErrorKind = 'auth' | 'quota' | null;

const GMP_AUTH_ERROR_TOKENS = [
  'InvalidKeyMapError',
  'ApiNotActivatedMapError',
  'RefererNotAllowedMapError',
  'ApiProjectMapError',
  'BillingNotEnabledMapError',
  'ExpiredKeyMapError',
  'MissingKeyMapError',
] as const;

const GMP_QUOTA_ERROR_TOKENS = [
  'OverQuotaMapError',
  'QuotaExceededError',
] as const;

const PLACEHOLDER_KEY_PATTERNS = [
  'YOUR_API_KEY',
  'REPLACE_ME',
  'CHANGE_ME',
  'ENTER_KEY',
  'API_KEY_HERE',
  'TODO',
  'NONE',
  'NULL',
  'UNDEFINED',
] as const;

declare global {
  interface Window {
    __GMP_AUTH_FAILED__?: boolean;
    __GMP_QUOTA_EXCEEDED__?: boolean;
    __GMP_ERROR_HOOKED__?: boolean;
  }
}

export function classifyMapsErrorMessage(message: string, source = ''): MapsErrorKind {
  const msg = String(message || '');
  const src = String(source || '');
  if (!msg && !src) return null;

  for (const token of GMP_AUTH_ERROR_TOKENS) {
    if (msg.includes(token)) return 'auth';
  }
  for (const token of GMP_QUOTA_ERROR_TOKENS) {
    if (msg.includes(token)) return 'quota';
  }

  const fromMapsScript =
    src.includes('maps.googleapis.com') ||
    src.includes('maps-api-v3') ||
    msg.includes('maps-api-v3') ||
    msg.includes('maps.googleapis.com/maps-api-v3');

  if (
    fromMapsScript &&
    (msg.includes("reading 'keys'") ||
      msg.includes('reading "keys"') ||
      msg.includes('InvalidKey') ||
      msg.includes('gm_authFailure'))
  ) {
    return 'auth';
  }

  return null;
}

export function isPlausibleMapsApiKey(rawKey: string | undefined | null): boolean {
  const key = String(rawKey ?? '').trim();
  if (key.length < 16) return false;
  if (/\s/.test(key)) return false;
  const upper = key.toUpperCase();
  if (PLACEHOLDER_KEY_PATTERNS.some((pattern) => upper.includes(pattern))) {
    return false;
  }
  return true;
}

export function hasGmpAuthFailed(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__GMP_AUTH_FAILED__);
}

export function markGmpAuthFailed(): void {
  if (typeof window === 'undefined') return;
  window.__GMP_AUTH_FAILED__ = true;
  window.dispatchEvent(new CustomEvent('gmp-auth-error'));
}

export function hasGmpQuotaExceeded(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__GMP_QUOTA_EXCEEDED__);
}

export function markGmpQuotaExceeded(): void {
  if (typeof window === 'undefined') return;
  window.__GMP_QUOTA_EXCEEDED__ = true;
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
}
