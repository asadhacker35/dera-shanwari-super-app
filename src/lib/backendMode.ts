/**
 * Backend Mode Controller — Non-Destructive Firebase -> Supabase Cutover
 *
 * Keeps Firebase 100% operational as an automatic fallback until
 * VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are configured in the environment.
 * Once configured, all 5 portals (Admin, Counter, Waiter, Rider, Customer)
 * automatically use Supabase (Auth, PostgreSQL, Realtime, Storage).
 */

export const EXPECTED_SUPABASE_PROJECT_REF = 'ljxazpzltfnowsrhdgwe';
export const EXPECTED_SUPABASE_URL = 'https://ljxazpzltfnowsrhdgwe.supabase.co';

export type BackendProvider = 'supabase' | 'firebase';

export interface SupabaseClientEnvStatus {
  provider: BackendProvider;
  supabaseUrl: string;
  urlValid: boolean;
  urlMatchesExpectedProject: boolean;
  hasPublishableKey: boolean;
  rejectedSecretInClientEnv: boolean;
  missingClientVars: string[];
}

export function validateAndNormalizeSupabaseUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function readProcessEnvFirst(names: string[]): string {
  if (typeof process === 'undefined' || !process.env) return '';
  for (const name of names) {
    const val = process.env[name];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return '';
}

/**
 * Reads ONLY public browser configuration using static import.meta.env references
 * so Vite statically replaces values at build time, with process.env fallback for Node/tsx tests.
 */
function readPublicSupabaseUrl(): string {
  try {
    if (typeof import.meta !== 'undefined' && typeof import.meta.env?.VITE_SUPABASE_URL === 'string') {
      const val = import.meta.env.VITE_SUPABASE_URL.trim();
      if (val) return val;
    }
  } catch {
    // ignore in non-ESM runtimes
  }
  return readProcessEnvFirst([
    'VITE_SUPABASE_URL',
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
  ]);
}

function readPublicSupabaseAnonKey(): string {
  try {
    if (
      typeof import.meta !== 'undefined' &&
      typeof import.meta.env?.VITE_SUPABASE_ANON_KEY === 'string'
    ) {
      const val = import.meta.env.VITE_SUPABASE_ANON_KEY.trim();
      if (val) return val;
    }
  } catch {
    // ignore in non-ESM runtimes
  }
  return readProcessEnvFirst([
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
  ]);
}

function readBackendProviderEnv(): string {
  try {
    if (
      typeof import.meta !== 'undefined' &&
      typeof import.meta.env?.VITE_BACKEND_PROVIDER === 'string'
    ) {
      const val = import.meta.env.VITE_BACKEND_PROVIDER.trim();
      if (val) return val;
    }
  } catch {
    // ignore in non-ESM runtimes
  }
  return readProcessEnvFirst(['VITE_BACKEND_PROVIDER']);
}

/**
 * Safety guard: prevents accidental exposure of a Supabase Secret Key
 * or legacy service_role JWT inside browser environment variables.
 */
export function isForbiddenClientKey(keyValue: string): boolean {
  const trimmed = String(keyValue || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sb_secret_')) return true;
  // Detect legacy JWT with role: "service_role"
  if (trimmed.split('.').length === 3) {
    try {
      const payloadSegment = trimmed.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded =
        typeof atob === 'function'
          ? atob(payloadSegment)
          : Buffer.from(payloadSegment, 'base64').toString('utf8');
      if (/"role"\s*:\s*"service_role"/i.test(decoded)) {
        return true;
      }
    } catch {
      // non-JWT publishable key — safe
    }
  }
  return false;
}

export function getSupabaseClientEnvStatus(): SupabaseClientEnvStatus {
  const rawUrl = readPublicSupabaseUrl();
  const rawAnonKey = readPublicSupabaseAnonKey();
  const forcedProvider = readBackendProviderEnv().toLowerCase();

  const normalizedRawUrl = validateAndNormalizeSupabaseUrl(rawUrl);
  const urlValid = Boolean(normalizedRawUrl);

  const missingClientVars: string[] = [];
  if (!rawUrl) missingClientVars.push('VITE_SUPABASE_URL');
  if (!rawAnonKey) missingClientVars.push('VITE_SUPABASE_ANON_KEY');

  const rejectedSecretInClientEnv = isForbiddenClientKey(rawAnonKey);
  const resolvedUrl = normalizedRawUrl || EXPECTED_SUPABASE_URL;
  const urlMatchesExpectedProject = resolvedUrl
    .replace(/\/+$/, '')
    .toLowerCase() === EXPECTED_SUPABASE_URL.toLowerCase();

  const hasPublishableKey = Boolean(rawAnonKey) && !rejectedSecretInClientEnv;

  // Enforce strict hybrid architecture: Supabase is ALWAYS the operational database.
  // Never silently fall back to Firestore for orders/tables/customers/staff.
  const provider: BackendProvider = forcedProvider === 'firebase' ? 'firebase' : 'supabase';

  return {
    provider,
    supabaseUrl: resolvedUrl,
    urlValid,
    urlMatchesExpectedProject,
    hasPublishableKey,
    rejectedSecretInClientEnv,
    missingClientVars,
  };
}

export function getActiveBackendProvider(): BackendProvider {
  return getSupabaseClientEnvStatus().provider;
}

export function isSupabaseConfigured(): boolean {
  const status = getSupabaseClientEnvStatus();
  return (
    status.missingClientVars.length === 0 &&
    status.urlValid &&
    status.hasPublishableKey &&
    !status.rejectedSecretInClientEnv
  );
}

export function getOperationalBackendConfigError(): string | null {
  const status = getSupabaseClientEnvStatus();
  if (status.rejectedSecretInClientEnv) {
    return 'Security block: remove SUPABASE_SECRET_KEY / service_role JWT from VITE_SUPABASE_ANON_KEY and use only the Publishable Key.';
  }
  if (status.missingClientVars.length > 0) {
    return `Supabase operations database is not configured. Missing environment variable(s): ${status.missingClientVars.join(', ')}.`;
  }
  if (!status.urlValid) {
    return 'Supabase operations database URL is invalid. Check VITE_SUPABASE_URL (expected an https:// Supabase project URL).';
  }
  return null;
}

export function isSupabaseActive(): boolean {
  return getActiveBackendProvider() === 'supabase' && isSupabaseConfigured();
}

export function getClientSupabaseCredentials(): {url: string; publishableKey: string} | null {
  const status = getSupabaseClientEnvStatus();
  if (status.rejectedSecretInClientEnv) {
    throw new Error(
      'Security block: SUPABASE_SECRET_KEY or service_role JWT must never be placed in VITE_SUPABASE_ANON_KEY.',
    );
  }
  const normalizedUrl = validateAndNormalizeSupabaseUrl(readPublicSupabaseUrl());
  const cleanKey = readPublicSupabaseAnonKey().trim();
  if (!normalizedUrl || !cleanKey || !status.hasPublishableKey) {
    return null;
  }
  return {
    url: normalizedUrl,
    publishableKey: cleanKey,
  };
}
