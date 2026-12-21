import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {
  EXPECTED_SUPABASE_URL,
  getClientSupabaseCredentials,
  getSupabaseClientEnvStatus,
  validateAndNormalizeSupabaseUrl,
} from './backendMode';

let browserClientSingleton: SupabaseClient | null = null;

/**
 * Returns the singleton browser Supabase client initialized ONLY with
 * VITE_SUPABASE_URL and the public Publishable Key (VITE_SUPABASE_ANON_KEY).
 * Returns null if Supabase browser credentials are missing or invalid.
 */
export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (browserClientSingleton) return browserClientSingleton;
  const creds = getClientSupabaseCredentials();
  if (!creds) return null;

  const cleanUrl = validateAndNormalizeSupabaseUrl(creds.url);
  const cleanKey = creds.publishableKey.trim();
  if (!cleanUrl || !cleanKey) return null;

  try {
    const targetHost = cleanUrl.replace(/^https?:\/\//, '').split('/')[0];
    browserClientSingleton = createClient(cleanUrl, cleanKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: 'dera-shanwari-supabase-auth',
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
      global: {
        headers: {
          'x-application-name': 'dera-shanwari-super-app',
        },
      },
    });
    console.info(`[SupabaseClient] Initialized client for host: ${targetHost}`);
  } catch (err) {
    console.error('[SupabaseClient] Failed to initialize browser client:', err instanceof Error ? err.message : String(err));
    browserClientSingleton = null;
    return null;
  }

  return browserClientSingleton;
}

export function resetSupabaseBrowserClientForTests(): void {
  browserClientSingleton = null;
}

export interface SupabaseConnectionCheckResult {
  configured: boolean;
  connected: boolean;
  projectUrl: string;
  urlMatchesExpectedProject: boolean;
  missingVars: string[];
  latencyMs?: number;
  error?: string;
}

/**
 * Non-destructive health probe against public restaurant_settings.
 */
export async function testSupabaseConnection(): Promise<SupabaseConnectionCheckResult> {
  const status = getSupabaseClientEnvStatus();
  if (!status.hasPublishableKey || status.missingClientVars.length > 0 || !status.urlValid) {
    console.warn('[SupabaseClient] Connection check skipped: missing/invalid public env vars.', status.missingClientVars);
    return {
      configured: false,
      connected: false,
      projectUrl: status.supabaseUrl || EXPECTED_SUPABASE_URL,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: status.missingClientVars,
      error: status.rejectedSecretInClientEnv
        ? 'Security violation: secret key detected in VITE_SUPABASE_ANON_KEY.'
        : status.missingClientVars.length > 0
          ? `Missing environment variables: ${status.missingClientVars.join(', ')}`
          : 'Invalid Supabase URL format in VITE_SUPABASE_URL.',
    };
  }

  const client = getSupabaseBrowserClient();
  if (!client) {
    return {
      configured: false,
      connected: false,
      projectUrl: status.supabaseUrl,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: status.missingClientVars,
    };
  }

  const startedAt = Date.now();
  try {
    const {error} = await client
      .from('restaurant_settings')
      .select('id, name')
      .eq('id', 'main')
      .maybeSingle();

    const latencyMs = Date.now() - startedAt;
    if (error) {
      console.error(`[SupabaseClient] Health check failed (${latencyMs}ms):`, {
        code: error.code,
        message: error.message,
      });
      return {
        configured: true,
        connected: false,
        projectUrl: status.supabaseUrl,
        urlMatchesExpectedProject: status.urlMatchesExpectedProject,
        missingVars: [],
        latencyMs,
        error: error.message,
      };
    }

    console.info(
      `[SupabaseClient] Connected (${latencyMs}ms) matchesExpected=${status.urlMatchesExpectedProject}`,
    );
    return {
      configured: true,
      connected: true,
      projectUrl: status.supabaseUrl,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: [],
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[SupabaseClient] Health check exception (${latencyMs}ms):`, msg);
    return {
      configured: true,
      connected: false,
      projectUrl: status.supabaseUrl,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: [],
      latencyMs,
      error: msg,
    };
  }
}
