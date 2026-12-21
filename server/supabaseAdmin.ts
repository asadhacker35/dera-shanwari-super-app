import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {EXPECTED_SUPABASE_URL, isForbiddenClientKey} from '../src/lib/backendMode.ts';

export const AUTHORIZED_SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';

export type SecretKeyKind =
  | 'missing'
  | 'sb_secret'
  | 'service_role_jwt'
  | 'publishable_wrong_key'
  | 'anon_jwt_wrong_key'
  | 'unknown';

export interface SupabaseServerEnvReport {
  projectUrl: string;
  urlMatchesExpectedProject: boolean;
  secretKeyKind: SecretKeyKind;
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

function decodeJwtRoleClaim(key: string): string | null {
  const trimmed = key.trim();
  if (trimmed.split('.').length !== 3) return null;
  try {
    const payload = Buffer.from(
      trimmed.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'),
      'base64',
    ).toString('utf8');
    const parsed = JSON.parse(payload) as {role?: unknown};
    return typeof parsed.role === 'string' ? parsed.role.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isLegacyServiceRoleJwt(key: string): boolean {
  return decodeJwtRoleClaim(key) === 'service_role';
}

export function detectSecretKeyKind(rawSecret: string): SecretKeyKind {
  const trimmed = (rawSecret || '').trim();
  if (!trimmed) return 'missing';
  if (trimmed.startsWith('sb_secret_')) return 'sb_secret';
  if (trimmed.startsWith('sb_publishable_')) return 'publishable_wrong_key';
  const role = decodeJwtRoleClaim(trimmed);
  if (role === 'service_role') return 'service_role_jwt';
  if (role === 'anon') return 'anon_jwt_wrong_key';
  return 'unknown';
}

export function buildServerPermissionDiagnostic(errorCode?: string | null, tableName = 'orders'): {
  secretKeyKind: SecretKeyKind;
  hint: string;
} {
  const report = getSupabaseServerEnvReport();
  if (report.secretKeyKind === 'publishable_wrong_key' || report.secretKeyKind === 'anon_jwt_wrong_key') {
    return {
      secretKeyKind: report.secretKeyKind,
      hint: `SUPABASE_SECRET_KEY is set to a public/anon key (${report.secretKeyKind}). Replace it in server Secrets with your Supabase Secret Key (sb_secret_... or service_role JWT), never the Publishable/anon key.`,
    };
  }
  if (report.secretKeyKind === 'missing') {
    return {
      secretKeyKind: report.secretKeyKind,
      hint: 'SUPABASE_SECRET_KEY is missing in the server environment.',
    };
  }
  if (errorCode === '42501') {
    return {
      secretKeyKind: report.secretKeyKind,
      hint: `PostgreSQL role lacks GRANT privileges on public.${tableName}. Run supabase/migrations/009_master_grants_and_central_schema.sql in the Supabase SQL Editor to restore service_role and authenticated GRANTs (and verify SUPABASE_SECRET_KEY matches project ljxazpzltfnowsrhdgwe).`,
    };
  }
  return {
    secretKeyKind: report.secretKeyKind,
    hint: `Verify SUPABASE_SECRET_KEY and schema permissions for public.${tableName}.`,
  };
}

export function getSupabaseServerEnvReport(): SupabaseServerEnvReport {
  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const rawAnon = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  const rawSecret = (process.env.SUPABASE_SECRET_KEY || '').trim();

  const missingVars: string[] = [];
  if (!rawUrl) missingVars.push('VITE_SUPABASE_URL');
  if (!rawAnon) missingVars.push('VITE_SUPABASE_ANON_KEY');
  if (!rawSecret) missingVars.push('SUPABASE_SECRET_KEY');

  const secretKeyKind = detectSecretKeyKind(rawSecret);
  const isWrongPublicSecret =
    secretKeyKind === 'publishable_wrong_key' || secretKeyKind === 'anon_jwt_wrong_key';

  const securityWarnings: string[] = [];
  if (rawAnon && isForbiddenClientKey(rawAnon)) {
    securityWarnings.push('VITE_SUPABASE_ANON_KEY appears to contain a privileged secret key. Replace it immediately with the Publishable Key.');
  }
  if (isWrongPublicSecret) {
    securityWarnings.push(
      `SUPABASE_SECRET_KEY is mistakenly set to a ${secretKeyKind === 'publishable_wrong_key' ? 'Publishable (sb_publishable_...)' : 'legacy anon JWT'} key instead of a Secret Key (sb_secret_... / service_role).`,
    );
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
    secretKeyKind,
    configuredVars: {
      VITE_SUPABASE_URL: Boolean(rawUrl),
      VITE_SUPABASE_ANON_KEY: Boolean(rawAnon) && !isForbiddenClientKey(rawAnon),
      SUPABASE_SECRET_KEY: Boolean(rawSecret) && !isWrongPublicSecret,
    },
    missingVars,
    securityWarnings,
    readyForFrontend: Boolean(rawUrl) && Boolean(rawAnon) && !isForbiddenClientKey(rawAnon),
    readyForServerAdmin: Boolean(rawUrl) && Boolean(rawSecret) && !isWrongPublicSecret,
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

  const qUid = `"${String(data.user.id).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const qEmail = `"${email.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const {data: staffRow} = await admin
    .from('staff_access')
    .select('role, active, status')
    .or(`user_id.eq.${qUid},email.eq.${qEmail}`)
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

  const checkedTables = ['restaurant_settings', 'staff_access', 'orders', 'restaurant_tables', 'rider_assignments'];
  try {
    const checks = await Promise.all(
      checkedTables.map(async (tbl) => {
        const res = await admin.from(tbl).select('*', {count: 'exact', head: true});
        return {tbl, code: res.error?.code, message: res.error?.message};
      }),
    );
    const failed = checks.find((c) => Boolean(c.message));
    return {
      reachable,
      httpStatus,
      schemaReady: !failed,
      checkedTables,
      error: failed ? `${failed.tbl}: [${failed.code || 'ERR'}] ${failed.message}` : undefined,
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
