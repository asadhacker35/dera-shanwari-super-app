import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {
  EXPECTED_SUPABASE_URL,
  getClientSupabaseCredentials,
  getSupabaseClientEnvStatus,
} from './backendMode';

let browserClientSingleton: SupabaseClient | null = null;

/**
 * Returns the singleton browser Supabase client initialized ONLY with
 * VITE_SUPABASE_URL and the public Publishable Key (VITE_SUPABASE_ANON_KEY).
 * Returns null if Supabase browser credentials are not yet configured.
 */
export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (browserClientSingleton) return browserClientSingleton;
  const creds = getClientSupabaseCredentials();
  if (!creds) return null;

  browserClientSingleton = createClient(creds.url, creds.publishableKey, {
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
  if (!status.hasPublishableKey || status.missingClientVars.length > 0) {
    return {
      configured: false,
      connected: false,
      projectUrl: status.supabaseUrl || EXPECTED_SUPABASE_URL,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: status.missingClientVars,
      error: status.rejectedSecretInClientEnv
        ? 'Security violation: secret key detected in VITE_SUPABASE_ANON_KEY.'
        : `Missing environment variables: ${status.missingClientVars.join(', ')}`,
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

    if (error) {
      return {
        configured: true,
        connected: false,
        projectUrl: status.supabaseUrl,
        urlMatchesExpectedProject: status.urlMatchesExpectedProject,
        missingVars: [],
        latencyMs: Date.now() - startedAt,
        error: error.message,
      };
    }

    return {
      configured: true,
      connected: true,
      projectUrl: status.supabaseUrl,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: [],
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      projectUrl: status.supabaseUrl,
      urlMatchesExpectedProject: status.urlMatchesExpectedProject,
      missingVars: [],
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
