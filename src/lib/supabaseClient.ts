import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { auth } from '../firebase';
import { apiUrl } from './apiClient';

function normalizeClientSupabaseUrl(raw?: string): string {
  const cleaned = String(raw || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!cleaned) return '';
  let candidate = cleaned;
  if (/^[a-z0-9-]+\.supabase\.co(?:\/.*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (/^[a-z]{16,28}$/.test(candidate)) {
    candidate = `https://${candidate}.supabase.co`;
  }
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.includes('.')) {
      return parsed.origin;
    }
  } catch {
    // invalid URL
  }
  return '';
}

// Public browser-safe Supabase connection identifiers (protected strictly by Postgres RLS + Firebase JWT)
const PUBLIC_FALLBACK_SUPABASE_URL = 'https://ljxazpzltfnowsrhdgwe.supabase.co';
const PUBLIC_FALLBACK_SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_fqYQ1p3cPR1zsGEVd2JtLg_SmGOEPsb';

const supabaseUrl = normalizeClientSupabaseUrl(
  import.meta.env?.VITE_SUPABASE_URL || PUBLIC_FALLBACK_SUPABASE_URL,
);
const supabasePublishableKey = String(
  import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env?.VITE_SUPABASE_ANON_KEY ||
    PUBLIC_FALLBACK_SUPABASE_PUBLISHABLE_KEY,
)
  .trim()
  .replace(/^['"]+|['"]+$/g, '')
  .trim();

export function isSupabaseClientConfigured(): boolean {
  return Boolean(supabaseUrl && supabasePublishableKey);
}

let cachedClient: SupabaseClient | null = null;

let runtimeConfigPromise: Promise<{ url: string; publishableKey: string } | null> | null = null;

async function fetchRuntimeSupabaseConfig(): Promise<{ url: string; publishableKey: string } | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return isSupabaseClientConfigured()
      ? { url: supabaseUrl, publishableKey: supabasePublishableKey }
      : null;
  }
  if (!runtimeConfigPromise) {
    runtimeConfigPromise = fetch(apiUrl('/api/supabase/client-config'), {
      credentials: 'same-origin',
    })
      .then(async (resp) => {
        if (!resp.ok) return null;
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('application/json')) return null;
        const json = (await resp.json()) as { ok?: boolean; url?: string; publishableKey?: string };
        const normUrl = normalizeClientSupabaseUrl(json.url);
        const normKey = String(json.publishableKey || '').trim();
        return normUrl && normKey ? { url: normUrl, publishableKey: normKey } : null;
      })
      .catch(() => null)
      .then((res) =>
        res ||
        (isSupabaseClientConfigured()
          ? { url: supabaseUrl, publishableKey: supabasePublishableKey }
          : null),
      );
  }
  return runtimeConfigPromise;
}

/**
 * Browser-safe Supabase client using ONLY the publishable/anon key.
 * Uses Firebase Auth ID tokens (Third-Party Auth) — never uses Supabase Auth for Google Sign-In.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseClientConfigured()) return null;
  if (cachedClient) return cachedClient;
  cachedClient = createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    accessToken: async () => {
      try {
        await auth.authStateReady();
        if (!auth.currentUser) return null;
        return await auth.currentUser.getIdToken();
      } catch {
        return null;
      }
    },
  });
  return cachedClient;
}

export async function ensureSupabaseClient(): Promise<SupabaseClient | null> {
  const sync = getSupabaseClient();
  if (sync) return sync;
  if (cachedClient) return cachedClient;
  const runtime = await fetchRuntimeSupabaseConfig();
  if (!runtime) return null;
  cachedClient = createClient(runtime.url, runtime.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    accessToken: async () => {
      try {
        await auth.authStateReady();
        if (!auth.currentUser) return null;
        return await auth.currentUser.getIdToken();
      } catch {
        return null;
      }
    },
  });
  return cachedClient;
}
