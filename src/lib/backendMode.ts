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
  urlMatchesExpectedProject: boolean;
  hasPublishableKey: boolean;
  rejectedSecretInClientEnv: boolean;
  missingClientVars: string[];
}

function readClientEnv(key: string): string {
  // Support both Vite browser runtime (import.meta.env) and Node/tsx unit tests (process.env)
  try {
    const metaEnv = (import.meta as unknown as {env?: Record<string, string | undefined>})?.env;
    if (metaEnv && typeof metaEnv[key] === 'string' && metaEnv[key]!.trim() !== '') {
      return metaEnv[key]!.trim();
    }
  } catch {
    // ignore in non-ESM runtimes
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return process.env[key]!.trim();
  }
  return '';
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
  const rawUrl = readClientEnv('VITE_SUPABASE_URL');
  const rawAnonKey = readClientEnv('VITE_SUPABASE_ANON_KEY');
  const forcedProvider = readClientEnv('VITE_BACKEND_PROVIDER').toLowerCase();

  const missingClientVars: string[] = [];
  if (!rawUrl) missingClientVars.push('VITE_SUPABASE_URL');
  if (!rawAnonKey) missingClientVars.push('VITE_SUPABASE_ANON_KEY');

  const rejectedSecretInClientEnv = isForbiddenClientKey(rawAnonKey);
  const resolvedUrl = rawUrl || EXPECTED_SUPABASE_URL;
  const urlMatchesExpectedProject = resolvedUrl
    .replace(/\/+$/, '')
    .toLowerCase() === EXPECTED_SUPABASE_URL.toLowerCase();

  const hasPublishableKey = Boolean(rawAnonKey) && !rejectedSecretInClientEnv;

  let provider: BackendProvider = 'firebase';
  if (forcedProvider === 'firebase') {
    provider = 'firebase';
  } else if (hasPublishableKey && rawUrl) {
    provider = 'supabase';
  }

  return {
    provider,
    supabaseUrl: resolvedUrl,
    urlMatchesExpectedProject,
    hasPublishableKey,
    rejectedSecretInClientEnv,
    missingClientVars,
  };
}

export function getActiveBackendProvider(): BackendProvider {
  return getSupabaseClientEnvStatus().provider;
}

export function isSupabaseActive(): boolean {
  return getActiveBackendProvider() === 'supabase';
}

export function getClientSupabaseCredentials(): {url: string; publishableKey: string} | null {
  const status = getSupabaseClientEnvStatus();
  if (status.rejectedSecretInClientEnv) {
    throw new Error(
      'Security block: SUPABASE_SECRET_KEY or service_role JWT must never be placed in VITE_SUPABASE_ANON_KEY.',
    );
  }
  if (!status.hasPublishableKey || !readClientEnv('VITE_SUPABASE_URL')) {
    return null;
  }
  return {
    url: status.supabaseUrl,
    publishableKey: readClientEnv('VITE_SUPABASE_ANON_KEY'),
  };
}
