import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {EXPECTED_SUPABASE_URL, isForbiddenClientKey} from '../src/lib/backendMode';

export const AUTHORIZED_SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';

export interface SupabaseServerEnvReport {
  projectUrl: string;
  urlMatchesExpectedProject: boolean;
  configuredVars: {
    VITE_SUPABASE_URL: boolean;
    VITE_SUPABASE_ANON_KEY: boolean;
    SUPABASE_SECRET_KEY: boolean;
  };
  missingVars: string[];
  securityWarnings: string[];
  readyForFrontend: boolean;
  readyForServerAdmin: boolean;
}

function isLegacyServiceRoleJwt(key: string): boolean {
  const trimmed = key.trim();
  if (trimmed.split('.').length !== 3) return false;
  try {
    const payload = Buffer.from(
      trimmed.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'),
      'base64',
    ).toString('utf8');
    return /"role"\s*:\s*"service_role"/i.test(payload);
  } catch {
    return false;
  }
}

export function getSupabaseServerEnvReport(): SupabaseServerEnvReport {
  const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const rawAnon = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const rawSecret = (process.env.SUPABASE_SECRET_KEY || '').trim();

  const missingVars: string[] = [];
  if (!rawUrl) missingVars.push('VITE_SUPABASE_URL');
  if (!rawAnon) missingVars.push('VITE_SUPABASE_ANON_KEY');
  if (!rawSecret) missingVars.push('SUPABASE_SECRET_KEY');

  const securityWarnings: string[] = [];
  if (rawAnon && isForbiddenClientKey(rawAnon)) {
    securityWarnings.push('VITE_SUPABASE_ANON_KEY appears to contain a privileged secret key. Replace it immediately with the Publishable Key.');
  }
  if (rawSecret && isLegacyServiceRoleJwt(rawSecret)) {
    securityWarnings.push('SUPABASE_SECRET_KEY is using a legacy service_role JWT. Prefer the modern Supabase Secret Key (sb_secret_...).');
  }
  if (process.env.VITE_SUPABASE_SECRET_KEY) {
    securityWarnings.push('Forbidden variable VITE_SUPABASE_SECRET_KEY detected. Remove any VITE_ prefix from secret keys.');
  }

  const projectUrl = rawUrl || EXPECTED_SUPABASE_URL;
  const urlMatchesExpectedProject =
    projectUrl.replace(/\/+$/, '').toLowerCase() === EXPECTED_SUPABASE_URL.toLowerCase();

  return {
    projectUrl,
    urlMatchesExpectedProject,
    configuredVars: {
      VITE_SUPABASE_URL: Boolean(rawUrl),
      VITE_SUPABASE_ANON_KEY: Boolean(rawAnon) && !isForbiddenClientKey(rawAnon),
      SUPABASE_SECRET_KEY: Boolean(rawSecret),
    },
    missingVars,
    securityWarnings,
    readyForFrontend: Boolean(rawUrl) && Boolean(rawAnon) && !isForbiddenClientKey(rawAnon),
    readyForServerAdmin: Boolean(rawUrl) && Boolean(rawSecret),
  };
}

let serverAdminClient: SupabaseClient | null = null;

/**
 * Creates a server-only Supabase admin client using ONLY process.env.SUPABASE_SECRET_KEY.
 * Never exposed to client code or browser bundles.
 */
export function getSupabaseServerAdminClient(): SupabaseClient | null {
  const report = getSupabaseServerEnvReport();
  if (!report.readyForServerAdmin) return null;

  if (serverAdminClient) return serverAdminClient;

  const secretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  serverAdminClient = createClient(report.projectUrl, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        'x-application-name': 'dera-shanwari-server-admin',
      },
    },
  });
  return serverAdminClient;
}

export interface VerifiedSupabaseCaller {
  uid: string;
  email: string;
  isOwner: boolean;
  role: string;
}

/**
 * Verifies a Supabase Auth access token (Bearer JWT) server-side via auth.getUser
 * and resolves the caller's role from public.staff_access.
 */
export async function verifySupabaseBearerToken(
  token: string,
): Promise<VerifiedSupabaseCaller | null> {
  const admin = getSupabaseServerAdminClient();
  if (!admin || !token) return null;

  const {data, error} = await admin.auth.getUser(token);
  if (error || !data?.user?.email) return null;

  const email = data.user.email.trim().toLowerCase();
  const isOwner = email === AUTHORIZED_SUPER_ADMIN_EMAIL;
  if (isOwner) {
    return {uid: data.user.id, email, isOwner: true, role: 'owner'};
  }

  const {data: staffRow} = await admin
    .from('staff_access')
    .select('role, active, status')
    .or(`user_id.eq.${data.user.id},email.eq.${email}`)
    .maybeSingle();

  if (staffRow && staffRow.active === true && staffRow.status === 'active') {
    return {
      uid: data.user.id,
      email,
      isOwner: false,
      role: String(staffRow.role || 'counter'),
    };
  }

  return {uid: data.user.id, email, isOwner: false, role: 'customer'};
}

/**
 * Probes live reachability of the target Supabase project without leaking secrets.
 */
export async function probeSupabaseHealth(): Promise<{
  reachable: boolean;
  httpStatus?: number;
  schemaReady: boolean;
  checkedTables: string[];
  error?: string;
}> {
  const report = getSupabaseServerEnvReport();
  let reachable = false;
  let httpStatus: number | undefined;

  try {
    const resp = await fetch(`${report.projectUrl.replace(/\/+$/, '')}/rest/v1/`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(4500),
    });
    httpStatus = resp.status;
    // 200 or 401 confirms PostgREST gateway is online and reachable
    reachable = resp.status === 200 || resp.status === 401;
  } catch (err) {
    return {
      reachable: false,
      schemaReady: false,
      checkedTables: [],
      error: err instanceof Error ? err.message : 'Unable to reach Supabase host.',
    };
  }

  const admin = getSupabaseServerAdminClient();
  if (!admin) {
    return {
      reachable,
      httpStatus,
      schemaReady: false,
      checkedTables: [],
      error: 'SUPABASE_SECRET_KEY not configured yet — schema inspection skipped.',
    };
  }

  const checkedTables = ['restaurant_settings', 'staff_access', 'orders', 'menu_items', 'dining_tables'];
  try {
    const checks = await Promise.all(
      checkedTables.map((tbl) => admin.from(tbl).select('id', {count: 'exact', head: true})),
    );
    const failed = checks.find((c) => Boolean(c.error));
    return {
      reachable,
      httpStatus,
      schemaReady: !failed,
      checkedTables,
      error: failed?.error?.message,
    };
  } catch (err) {
    return {
      reachable,
      httpStatus,
      schemaReady: false,
      checkedTables,
      error: err instanceof Error ? err.message : 'Schema check failed.',
    };
  }
}
