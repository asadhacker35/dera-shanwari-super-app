import 'dotenv/config';
import crypto from 'crypto';
import express, {type Request, type Response, type NextFunction} from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import {fileURLToPath} from 'url';
import {getApp, getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {GoogleGenAI, Type} from '@google/genai';
import {
  buildServerPermissionDiagnostic,
  getSupabaseServerAdminClient,
  getSupabaseServerEnvReport,
  probeSupabaseHealth,
  verifySupabaseBearerToken,
} from './server/supabaseAdmin.ts';
import {
  runFirebaseToSupabaseMigration,
  type FirebaseExportBundle,
} from './scripts/migrate-firebase-to-supabase.ts';
import {
  mapSupabaseRowToOrder,
  mapSupabaseRowToRider,
  mapSupabaseRowToRiderAssignment,
  mapSupabaseRowToTable,
} from './src/lib/firebaseToSupabaseMapper.ts';
import {
  buildAdminPushPayload,
  buildCounterPushPayload,
  buildRiderPushPayload,
  dispatchPushNotification,
  getPushDeviceStatus,
  isRoleAllowedForPushPortal,
  registerPushDeviceToken,
  unregisterPushDeviceToken,
  updatePushDevicePreferences,
  type FcmSendTransport,
  type PushPortal,
} from './server/pushNotifications.ts';
import {
  authorizeOrderStageTransition,
  normalizeOrderStatus,
  operationalStateForOrderStatus,
  type ServerTransitionOrderSnapshot,
} from './server/orderTransitionAuth.ts';
import {
  buildOwnerFallbackRecord,
  buildStaffUpsertDbRow,
  filterAndDeduplicateStaffRecords,
  hasServerPortalAccess,
  isOwnerStaffEmail,
  isValidStaffEmail,
  mapDbRowToStaffRecord,
  normalizeStaffEmail,
  resolveServerEffectivePermissions,
  type ServerAuthorizedStaffRecord,
  type ServerPortalKey,
} from './server/staffAccessAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SERVER_START_MS = Date.now();

app.set('trust proxy', 1);
app.use(express.json({limit: '15mb'}));

// ---------------------------------------------------------------------------
// CORS Policy (GitHub Pages + Local Dev + AI Studio)
// ---------------------------------------------------------------------------
const STATIC_ALLOWED_ORIGINS = new Set<string>([
  'https://dhacker35.github.io',
  'https://asadhacker35.github.io',
  'https://asadhacker770-png.github.io',
]);

function parseConfiguredOrigins(): string[] {
  const raw = [process.env.APP_URL || '', process.env.CORS_ORIGINS || ''].join(',');
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s.startsWith('http://') || s.startsWith('https://'));
}

export function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (STATIC_ALLOWED_ORIGINS.has(normalized)) return true;
  if (parseConfiguredOrigins().includes(normalized)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) return true;
  if (/^https:\/\/[a-z0-9-]+\.[a-z0-9.-]*run\.app$/i.test(normalized)) return true;
  return false;
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    if (origin && !isAllowedCorsOrigin(origin)) {
      res.status(403).json({error: `Origin ${origin} is not permitted by CORS policy.`});
      return;
    }
    res.status(204).end();
    return;
  }
  next();
});

// ---------------------------------------------------------------------------
// In-Memory Rate Limiter on /api/*
// ---------------------------------------------------------------------------
const rateWindowMap = new Map<string, {count: number; resetAt: number}>();

function createRateLimiter(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path.startsWith('/api/ai') ? 'ai' : 'std'}`;
    const now = Date.now();
    const existing = rateWindowMap.get(key);
    if (!existing || now > existing.resetAt) {
      rateWindowMap.set(key, {count: 1, resetAt: now + windowMs});
      next();
      return;
    }
    existing.count += 1;
    if (existing.count > maxRequests) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait a few seconds before retrying.',
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      });
      return;
    }
    next();
  };
}

app.use('/api/ai', createRateLimiter(45, 60_000));
app.use('/api', createRateLimiter(140, 60_000));

// ---------------------------------------------------------------------------
// Firebase Auth & RBAC Verification (Preserved Project & Database)
// ---------------------------------------------------------------------------
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(firebaseConfigPath)
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'))
  : {apiKey: ''};

export const SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';
const ALLOWED_OWNER_EMAILS = new Set([SUPER_ADMIN_EMAIL]);

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ALLOWED_OWNER_EMAILS.has(email.trim().toLowerCase());
}

export interface VerifiedUser {
  localId: string;
  email: string;
  emailVerified: boolean;
  role: 'owner' | 'manager' | 'cashier' | 'counter' | 'waiter' | 'kitchen' | 'accountant' | 'rider';
  roles?: string[];
  permissions?: Record<string, boolean>;
  isOwner: boolean;
  superAdminClaim: boolean | null;
  idToken: string;
}

const FIRESTORE_PROJECT_ID = firebaseConfig.projectId || '';
const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';

function getAdminAuthInstance() {
  if (!FIRESTORE_PROJECT_ID || FIRESTORE_PROJECT_ID === 'remixed-project-id') {
    return null;
  }
  try {
    const adminApp = getApps().length > 0 ? getApp() : initializeApp({projectId: FIRESTORE_PROJECT_ID});
    return getAuth(adminApp);
  } catch {
    return null;
  }
}

export interface ServerAuthTestHooks {
  verifyToken?: (idToken: string) => Promise<{
    uid: string;
    email?: string;
    email_verified?: boolean;
    superAdmin?: unknown;
  } | null>;
  lookupDoc?: (collectionPath: string, docId: string, idToken: string) => Promise<Record<string, unknown> | null>;
  aiGenerator?: (prompt: string, systemInstruction: string) => Promise<string>;
  resolveUserByEmail?: (email: string) => Promise<{uid: string; email?: string; displayName?: string; photoURL?: string; emailVerified?: boolean} | null>;
  sendFcmPush?: FcmSendTransport;
  forceFcmConfigured?: boolean;
  verifyPushUserAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
  supabaseAdminClient?: ReturnType<typeof getSupabaseServerAdminClient>;
}

let serverAuthTestHooks: ServerAuthTestHooks | null = null;

export function __setServerAuthTestHooks(hooks: ServerAuthTestHooks | null) {
  serverAuthTestHooks = hooks;
}

export function __resetServerAuthTestHooks() {
  serverAuthTestHooks = null;
}

async function lookupFirestoreDocWithToken(
  collectionPath: string,
  docId: string,
  idToken: string,
): Promise<Record<string, unknown> | null> {
  if (!FIRESTORE_PROJECT_ID || !docId) return null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIRESTORE_PROJECT_ID,
    )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/${collectionPath}/${encodeURIComponent(
      docId,
    )}`;
    const resp = await fetch(url, {
      headers: {Authorization: `Bearer ${idToken}`},
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {fields?: Record<string, Record<string, unknown>>};
    if (!json.fields) return null;
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(json.fields)) {
      if ('stringValue' in val) out[k] = val.stringValue;
      else if ('booleanValue' in val) out[k] = val.booleanValue;
      else if ('integerValue' in val) out[k] = Number(val.integerValue);
      else if ('doubleValue' in val) out[k] = Number(val.doubleValue);
      else if ('arrayValue' in val && Array.isArray((val.arrayValue as {values?: unknown[]}).values)) {
        out[k] = (val.arrayValue as {values: Record<string, unknown>[]}).values
          .map((item) => ('stringValue' in item ? item.stringValue : null))
          .filter((item): item is string => typeof item === 'string');
      }
    }
    return out;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Authorization Bearer token is required.'});
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || (!firebaseConfig.apiKey && !serverAuthTestHooks?.verifyToken)) {
    res.status(401).json({error: 'Missing Firebase token or project configuration.'});
    return;
  }

  try {
    let localId = '';
    let email = '';
    let emailVerified = false;
    let superAdminClaim: boolean | null = null;

    if (serverAuthTestHooks?.verifyToken) {
      const mocked = await serverAuthTestHooks.verifyToken(idToken);
      if (!mocked) {
        res.status(401).json({error: 'Invalid or expired Firebase session.'});
        return;
      }
      localId = String(mocked.uid || '');
      email = String(mocked.email || '');
      emailVerified = mocked.email_verified === true;
      superAdminClaim = typeof mocked.superAdmin === 'boolean' ? mocked.superAdmin : null;
    } else {
      let decodedFromAdmin = false;
      const adminAuth = getAdminAuthInstance();
      if (adminAuth) {
        try {
          const decoded = await adminAuth.verifyIdToken(idToken);
          localId = decoded.uid;
          email = String(decoded.email || '');
          emailVerified = decoded.email_verified === true;
          superAdminClaim =
            typeof (decoded as Record<string, unknown>).superAdmin === 'boolean'
              ? Boolean((decoded as Record<string, unknown>).superAdmin)
              : null;
          decodedFromAdmin = true;
        } catch {
          decodedFromAdmin = false;
        }
      }

      if (!decodedFromAdmin) {
        const resp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({idToken}),
          },
        );
        if (!resp.ok) {
          res.status(401).json({error: 'Invalid or expired Firebase session.'});
          return;
        }
        const data = (await resp.json()) as {
          users?: {localId: string; email?: string; emailVerified?: boolean; customAttributes?: string}[];
        };
        const rawUser = data.users?.[0];
        if (!rawUser) {
          res.status(401).json({error: 'Invalid or expired Firebase session.'});
          return;
        }
        localId = rawUser.localId;
        email = String(rawUser.email || '');
        emailVerified = rawUser.emailVerified === true;
        if (typeof rawUser.customAttributes === 'string' && rawUser.customAttributes.trim()) {
          try {
            const claims = JSON.parse(rawUser.customAttributes) as Record<string, unknown>;
            if (typeof claims.superAdmin === 'boolean') {
              superAdminClaim = claims.superAdmin;
            }
          } catch {
            // Ignore malformed customAttributes JSON
          }
        }
      }
    }

    if (!localId || !emailVerified || !email.trim()) {
      res.status(403).json({error: 'Verified Google account required.'});
      return;
    }

    const emailLower = email.trim().toLowerCase();
    // Exclusive Super Admin check: ONLY exact verified Master Owner email (and superAdmin claim not explicitly revoked)
    const isOwner = Boolean(emailVerified && isSuperAdminEmail(emailLower) && superAdminClaim !== false);
    let resolvedRole: VerifiedUser['role'] | null = isOwner ? 'owner' : null;

    const readDoc = serverAuthTestHooks?.lookupDoc ?? lookupFirestoreDocWithToken;

    // 1. Check Gmail-based staff authorization registry first (enforces immediate suspension/revocation)
    if (!resolvedRole) {
      const emailAuthDoc = await readDoc('authorizedEmails', emailLower, idToken);
      if (emailAuthDoc) {
        const isActive = emailAuthDoc.active === true && emailAuthDoc.status === 'active';
        if (!isActive) {
          res.status(403).json({
            error: `Access ${String(emailAuthDoc.status || 'revoked')}: this Gmail account is no longer active for Dera Shanwari.`,
          });
          return;
        }
        // Strictly block non-owner accounts from escalating via a spoofed 'owner' role in Firestore
        const nonOwnerAllowedRoles: VerifiedUser['role'][] = [
          'manager',
          'cashier',
          'counter',
          'waiter',
          'kitchen',
          'accountant',
          'rider',
        ];
        const candidate = String(emailAuthDoc.role || 'counter') as VerifiedUser['role'];
        if (nonOwnerAllowedRoles.includes(candidate)) {
          resolvedRole = candidate;
        } else if (Array.isArray(emailAuthDoc.roles)) {
          const fallbackNonOwner = emailAuthDoc.roles.find((r): r is VerifiedUser['role'] =>
            typeof r === 'string' && nonOwnerAllowedRoles.includes(r as VerifiedUser['role']),
          );
          if (fallbackNonOwner) {
            resolvedRole = fallbackNonOwner;
          }
        }
      }
    }

    if (!resolvedRole) {
      const adminDoc = await readDoc('admins', localId, idToken);
      if (adminDoc && adminDoc.active === true) {
        const candidate = String(adminDoc.role || 'cashier') as VerifiedUser['role'];
        if (['manager', 'cashier', 'counter', 'waiter', 'kitchen', 'accountant'].includes(candidate)) {
          resolvedRole = candidate;
        } else {
          // Never allow non-owner UID doc to assert 'owner'
          resolvedRole = 'cashier';
        }
      }
    }

    if (!resolvedRole) {
      const waiterDoc = await readDoc('waiters', localId, idToken);
      if (waiterDoc && waiterDoc.status === 'approved') {
        resolvedRole = 'waiter';
      }
    }

    if (!resolvedRole) {
      const riderDoc = await readDoc('riders', localId, idToken);
      if (riderDoc && riderDoc.status === 'approved') {
        resolvedRole = 'rider';
      }
    }

    if (!resolvedRole) {
      res.status(403).json({error: 'Access denied: active Admin, Counter, Waiter, or Rider authorization required.'});
      return;
    }

    (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser = {
      localId,
      email: emailLower,
      emailVerified,
      role: resolvedRole,
      isOwner,
      superAdminClaim,
      idToken,
    };
    next();
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Auth verification error'});
  }
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
  if (
    !verifiedUser ||
    !verifiedUser.emailVerified ||
    !isSuperAdminEmail(verifiedUser.email) ||
    !verifiedUser.isOwner ||
    verifiedUser.role !== 'owner'
  ) {
    res.status(403).json({
      ok: false,
      error: `Access denied: Admin portal and administrative APIs are exclusively locked to Super Admin (${SUPER_ADMIN_EMAIL}).`,
    });
    return;
  }
  next();
}

// ---------------------------------------------------------------------------
// Gemini AI Client & Structured POS Manager Schema
// ---------------------------------------------------------------------------
function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment variables.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const MANAGER_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description: 'Concise operational reply in operator language.',
    },
    interpretedIntent: {
      type: Type.STRING,
      description: 'Short plain-English summary of understood operational intent.',
    },
    confidence: {
      type: Type.STRING,
      enum: ['high', 'medium', 'low'],
    },
    requiresConfirmation: {
      type: Type.BOOLEAN,
      description: 'True for financial settlements, occupied-table conflicts, item removals, rider assignments, or low confidence.',
    },
    confirmationPrompt: {
      type: Type.STRING,
    },
    action: {
      type: Type.OBJECT,
      properties: {
        type: {
          type: Type.STRING,
          enum: [
            'none',
            'get_table_status',
            'list_tables',
            'occupy_table',
            'create_table_order',
            'add_items_to_table',
            'update_order_item',
            'remove_items_from_table',
            'shift_table',
            'calculate_bill',
            'settle_free_table',
            'free_table_only',
            'print_table_kitchen',
            'print_table_bill',
            'get_kitchen_queue',
            'search_orders',
            'get_rider_status',
            'assign_rider',
            'get_sales_report',
            'get_inventory_status',
            'check_menu_price',
            'create_takeaway_order',
            'create_delivery_order',
          ],
        },
        tableNumber: {type: Type.STRING},
        targetTableNumber: {type: Type.STRING},
        guestCount: {type: Type.INTEGER},
        paymentMethod: {type: Type.STRING},
        customerName: {type: Type.STRING},
        customerPhone: {type: Type.STRING},
        deliveryAddress: {type: Type.STRING},
        riderName: {type: Type.STRING},
        riderId: {type: Type.STRING},
        orderQuery: {type: Type.STRING},
        searchQuery: {type: Type.STRING},
        dateRange: {type: Type.STRING, enum: ['today', 'week']},
        printMode: {
          type: Type.STRING,
          enum: ['kitchen', 'customer', 'both', 'none'],
        },
        notes: {type: Type.STRING},
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              menuItemId: {type: Type.STRING},
              name: {type: Type.STRING},
              variantName: {type: Type.STRING},
              quantity: {type: Type.INTEGER},
            },
            required: ['name', 'quantity'],
          },
        },
      },
      required: ['type'],
    },
  },
  required: ['reply', 'action'],
};

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// FCM HTTP v1 Push Notification Helper (Server-Only Service Account)
// ---------------------------------------------------------------------------
interface ServiceAccountJson {
  project_id?: string;
  client_email?: string;
  private_key?: string;
}

let cachedFcmAccessToken: {token: string; expiresAt: number} | null = null;
const processedPushEventIds = new Map<string, number>();

function parseServiceAccount(): ServiceAccountJson | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ServiceAccountJson;
    if (parsed.client_email && parsed.private_key) return parsed;
    return null;
  } catch {
    return null;
  }
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getFcmOAuthToken(sa: ServiceAccountJson): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedFcmAccessToken && cachedFcmAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedFcmAccessToken.token;
  }
  const header = base64UrlEncode(JSON.stringify({alg: 'RS256', typ: 'JWT'}));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key!));
  const assertion = `${signingInput}.${signature}`;

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!tokenResp.ok) {
    const errText = await tokenResp.text().catch(() => '');
    throw new Error(`FCM OAuth token exchange failed (${tokenResp.status}): ${errText.slice(0, 160)}`);
  }
  const tokenJson = (await tokenResp.json()) as {access_token?: string; expires_in?: number};
  if (!tokenJson.access_token) {
    throw new Error('FCM OAuth response missing access_token.');
  }
  cachedFcmAccessToken = {
    token: tokenJson.access_token,
    expiresAt: Date.now() + Math.max(300, (tokenJson.expires_in || 3600) - 120) * 1000,
  };
  return tokenJson.access_token;
}

async function fetchRiderFcmTokens(riderId: string, idToken: string): Promise<string[]> {
  const tokens = new Set<string>();
  const riderDoc = await lookupFirestoreDocWithToken('riders', riderId, idToken);
  if (riderDoc && typeof riderDoc.fcmToken === 'string' && riderDoc.fcmToken.trim().length > 12) {
    tokens.add(riderDoc.fcmToken.trim());
  }
  if (!FIRESTORE_PROJECT_ID) return Array.from(tokens);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIRESTORE_PROJECT_ID,
    )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/riderDevices?pageSize=100`;
    const resp = await fetch(url, {headers: {Authorization: `Bearer ${idToken}`}});
    if (resp.ok) {
      const json = (await resp.json()) as {
        documents?: Array<{fields?: Record<string, Record<string, unknown>>}>;
      };
      for (const docItem of json.documents || []) {
        const f = docItem.fields || {};
        const docRiderId = String(f.riderId?.stringValue || '');
        const active = f.active?.booleanValue !== false;
        const tok = String(f.fcmToken?.stringValue || '').trim();
        if (docRiderId === riderId && active && tok.length > 12) {
          tokens.add(tok);
        }
      }
    }
  } catch {
    // Ignore device list lookup failure; fallback to primary rider token
  }
  return Array.from(tokens);
}

function isFcmPushConfigured(): boolean {
  if (typeof serverAuthTestHooks?.forceFcmConfigured === 'boolean') {
    return serverAuthTestHooks.forceFcmConfigured;
  }
  return Boolean(parseServiceAccount());
}

function createFcmSendTransport(): FcmSendTransport | null {
  if (serverAuthTestHooks?.sendFcmPush) {
    return serverAuthTestHooks.sendFcmPush;
  }
  const sa = parseServiceAccount();
  if (!sa) return null;
  const projectId = sa.project_id || FIRESTORE_PROJECT_ID;
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

  return async (_token: string, body: Record<string, unknown>) => {
    const accessToken = await getFcmOAuthToken(sa);
    const fcmResp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (fcmResp.ok) {
      return {ok: true, statusCode: fcmResp.status};
    }
    const errText = await fcmResp.text().catch(() => '');
    const upper = errText.toUpperCase();
    const unregistered =
      fcmResp.status === 404 ||
      upper.includes('UNREGISTERED') ||
      upper.includes('REGISTRATION_TOKEN_NOT_REGISTERED') ||
      (fcmResp.status === 400 && upper.includes('NOT A VALID FCM REGISTRATION TOKEN'));
    return {
      ok: false,
      statusCode: fcmResp.status,
      errorText: errText.slice(0, 200),
      unregistered,
    };
  };
}

async function verifyUserStillAuthorizedForPush(email: string, portal: PushPortal): Promise<boolean> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return false;
  if (serverAuthTestHooks?.verifyPushUserAuthorized) {
    return serverAuthTestHooks.verifyPushUserAuthorized(cleanEmail, portal);
  }
  if (isSuperAdminEmail(cleanEmail)) return true;

  const admin = getSupabaseServerAdminClient();
  if (!admin) return true;

  try {
    const {data: staffRow} = await admin
      .from('staff_access')
      .select('role, roles, active, status')
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (staffRow && staffRow.active === true && staffRow.status === 'active') {
      const rolesToCheck: string[] = [];
      if (typeof staffRow.role === 'string') rolesToCheck.push(staffRow.role);
      if (Array.isArray(staffRow.roles)) {
        for (const r of staffRow.roles) {
          if (typeof r === 'string') rolesToCheck.push(r);
        }
      }
      if (rolesToCheck.some((r) => isRoleAllowedForPushPortal(r, false, portal))) {
        return true;
      }
    }

    if (portal === 'rider') {
      const {data: riderRow} = await admin
        .from('riders')
        .select('status')
        .ilike('email', cleanEmail)
        .maybeSingle();
      if (riderRow && String(riderRow.status || '').toLowerCase() === 'approved') {
        return true;
      }
    }

    return false;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Health Endpoint
// ---------------------------------------------------------------------------
function buildHealthPayload() {
  return {
    ok: true,
    service: 'dera-shanwari-admin',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round((Date.now() - SERVER_START_MS) / 1000),
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    fcmPushConfigured: isFcmPushConfigured(),
  };
}

app.get('/health', (_req: Request, res: Response) => {
  res.json(buildHealthPayload());
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json(buildHealthPayload());
});

// Exclusive Super Admin Identity Verification Endpoint
app.get('/api/auth/verify-super-admin', verifyFirebaseIdToken, requireSuperAdmin, (req: Request, res: Response) => {
  const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
  res.json({
    ok: true,
    superAdmin: true,
    email: verifiedUser.email,
    role: 'owner',
    verifiedAt: new Date().toISOString(),
  });
});

// Super Admin: Resolve Firebase Authentication UID for a staff Gmail (graceful if user hasn't signed in yet or IAM is restricted)
app.post('/api/admin/staff/resolve-uid', verifyFirebaseIdToken, requireSuperAdmin, async (req: Request, res: Response) => {
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(rawEmail) || rawEmail.length > 200) {
    res.status(400).json({ok: false, error: 'A valid normalized email address is required.'});
    return;
  }

  try {
    if (serverAuthTestHooks?.resolveUserByEmail) {
      const found = await serverAuthTestHooks.resolveUserByEmail(rawEmail);
      if (!found) {
        res.json({ok: true, found: false, email: rawEmail, reason: 'auth/user-not-found'});
        return;
      }
      res.json({
        ok: true,
        found: true,
        email: rawEmail,
        uid: found.uid,
        displayName: found.displayName || null,
        photoUrl: found.photoURL || null,
        emailVerified: Boolean(found.emailVerified),
      });
      return;
    }

    const adminAuth = getAdminAuthInstance();
    if (!adminAuth) {
      res.json({ok: true, found: false, email: rawEmail, reason: 'admin-auth-unavailable'});
      return;
    }
    const userRecord = await adminAuth.getUserByEmail(rawEmail);
    res.json({
      ok: true,
      found: true,
      email: rawEmail,
      uid: userRecord.uid,
      displayName: userRecord.displayName || null,
      photoUrl: userRecord.photoURL || null,
      emailVerified: Boolean(userRecord.emailVerified),
    });
  } catch (err: unknown) {
    const code = (err as {code?: string})?.code || 'lookup-unavailable';
    if (code === 'auth/user-not-found') {
      res.json({ok: true, found: false, email: rawEmail, reason: 'auth/user-not-found'});
      return;
    }
    res.json({
      ok: true,
      found: false,
      email: rawEmail,
      reason: 'uid-will-bind-on-first-login',
    });
  }
});

// ---------------------------------------------------------------------------
// Push Notification Token Registry & Multi-Portal FCM Dispatch
// ---------------------------------------------------------------------------
const VALID_PUSH_PORTALS: PushPortal[] = ['admin', 'counter', 'waiter', 'rider'];

function parsePushPortal(raw: unknown): PushPortal | null {
  const s = String(raw || '').trim().toLowerCase() as PushPortal;
  return VALID_PUSH_PORTALS.includes(s) ? s : null;
}

app.post('/api/push/register', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const body = (req.body || {}) as {
      portal?: unknown;
      deviceId?: unknown;
      fcmToken?: unknown;
      riderId?: unknown;
      platform?: unknown;
      permissionState?: unknown;
      enabled?: unknown;
    };
    const portal = parsePushPortal(body.portal);
    const deviceId = String(body.deviceId || '').trim();
    const fcmToken = String(body.fcmToken || '').trim();

    if (!portal) {
      res.status(400).json({error: 'Valid portal (admin, counter, waiter, rider) is required.'});
      return;
    }
    if (!isRoleAllowedForPushPortal(verifiedUser.role, verifiedUser.isOwner, portal)) {
      res.status(403).json({
        error: `Account role '${verifiedUser.role}' is not authorized to receive '${portal}' push notifications.`,
      });
      return;
    }
    if (!deviceId || deviceId.length < 4 || !fcmToken || fcmToken.length < 16) {
      res.status(400).json({error: 'Valid deviceId and FCM token are required.'});
      return;
    }

    const admin = getSupabaseServerAdminClient();
    const {persistedToDb, record} = await registerPushDeviceToken(admin, {
      userUid: verifiedUser.localId,
      userEmail: verifiedUser.email,
      role: verifiedUser.role,
      portal,
      riderId: typeof body.riderId === 'string' && body.riderId.trim() ? body.riderId.trim() : null,
      deviceId,
      fcmToken,
      platform: typeof body.platform === 'string' ? body.platform : 'web_pwa',
      permissionState: typeof body.permissionState === 'string' ? body.permissionState : 'granted',
      enabled: body.enabled !== false,
    });

    const tok = record.fcmToken;
    res.json({
      ok: true,
      registered: true,
      persistedToDb,
      fcmPushConfigured: isFcmPushConfigured(),
      portal: record.portal,
      enabled: record.enabled,
      tokenPreview: tok.length > 16 ? `${tok.slice(0, 8)}...${tok.slice(-6)}` : tok,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to register push device token.',
    });
  }
});

app.post('/api/push/unregister', async (req: Request, res: Response) => {
  try {
    let callerEmail = '';
    let callerUid = '';

    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const supaCaller = await verifySupabaseBearerToken(token);
      if (supaCaller) {
        callerEmail = supaCaller.email;
        callerUid = supaCaller.uid;
      }
    }
    if (!callerEmail) {
      const fbCaller = await verifyAnyFirebaseCustomerToken(req);
      if (fbCaller) {
        callerEmail = fbCaller.email;
        callerUid = fbCaller.uid;
      }
    }

    if (!callerEmail && !callerUid) {
      res.status(401).json({error: 'Authenticated session required to unregister device token.'});
      return;
    }

    const body = (req.body || {}) as {
      portal?: unknown;
      deviceId?: unknown;
      fcmToken?: unknown;
    };
    const portal = body.portal ? parsePushPortal(body.portal) ?? undefined : undefined;
    const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : undefined;
    const fcmToken = typeof body.fcmToken === 'string' && body.fcmToken.trim() ? body.fcmToken.trim() : undefined;

    const admin = getSupabaseServerAdminClient();
    const {deactivatedCount} = await unregisterPushDeviceToken(admin, {
      userEmail: callerEmail,
      userUid: callerUid,
      portal,
      deviceId,
      fcmToken,
    });

    res.json({ok: true, deactivatedCount});
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to unregister push device token.',
    });
  }
});

app.post('/api/push/preferences', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const body = (req.body || {}) as {
      portal?: unknown;
      deviceId?: unknown;
      enabled?: unknown;
      permissionState?: unknown;
    };
    const portal = parsePushPortal(body.portal);
    const deviceId = String(body.deviceId || '').trim();
    if (!portal || !deviceId) {
      res.status(400).json({error: 'portal and deviceId are required.'});
      return;
    }
    if (!isRoleAllowedForPushPortal(verifiedUser.role, verifiedUser.isOwner, portal)) {
      res.status(403).json({error: 'Not authorized for this notification portal.'});
      return;
    }
    const enabled = body.enabled === true;
    const admin = getSupabaseServerAdminClient();
    const updated = await updatePushDevicePreferences(admin, {
      userEmail: verifiedUser.email,
      portal,
      deviceId,
      enabled,
      permissionState: typeof body.permissionState === 'string' ? body.permissionState : undefined,
    });
    res.json({ok: true, updated, enabled});
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to update notification preferences.',
    });
  }
});

app.get('/api/push/status', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const portal = parsePushPortal(req.query.portal);
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim() : undefined;
    if (!portal) {
      res.status(400).json({error: 'Valid portal query parameter is required.'});
      return;
    }
    if (!isRoleAllowedForPushPortal(verifiedUser.role, verifiedUser.isOwner, portal)) {
      res.status(403).json({error: 'Not authorized for this notification portal.'});
      return;
    }

    const admin = getSupabaseServerAdminClient();
    const status = await getPushDeviceStatus(admin, {
      userEmail: verifiedUser.email,
      portal,
      deviceId,
      fcmPushConfigured: isFcmPushConfigured(),
    });
    res.json({ok: true, portal, ...status});
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to fetch notification status.',
    });
  }
});

app.post('/api/push/test', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const body = (req.body || {}) as {portal?: unknown};
    const portal = parsePushPortal(body.portal);
    if (!portal) {
      res.status(400).json({error: 'Valid portal is required.'});
      return;
    }
    if (!isRoleAllowedForPushPortal(verifiedUser.role, verifiedUser.isOwner, portal)) {
      res.status(403).json({error: 'Not authorized to test notifications for this portal.'});
      return;
    }

    const eventId = `test_${portal}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const fcmPayload =
      portal === 'rider'
        ? buildRiderPushPayload({
            eventId,
            orderId: 'test-order',
            orderNumber: 'TEST',
            title: 'Dera Shanwari Rider Test Notification',
            body: 'Real FCM push test for your registered Rider device.',
          })
        : portal === 'counter'
          ? buildCounterPushPayload({
              eventId,
              orderId: 'test-order',
              orderNumber: 'TEST',
              orderSource: 'counter_test',
              orderType: 'test',
            })
          : buildAdminPushPayload({
              eventId,
              orderId: 'test-order',
              orderNumber: 'TEST',
              eventType: 'operational_alert',
              title: 'Dera Shanwari Admin Test Notification',
              body: 'Real FCM push test for your authorized Owner Admin device.',
            });

    const summary = await dispatchPushNotification({
      admin: getSupabaseServerAdminClient(),
      eventId,
      portal,
      onlyUserEmail: verifiedUser.email,
      orderId: 'test-order',
      orderNumber: 'TEST',
      orderSource: 'test_push',
      fcmPayload,
      fcmPushConfigured: isFcmPushConfigured(),
      sendTransport: createFcmSendTransport(),
      verifyUserStillAuthorized: verifyUserStillAuthorizedForPush,
    });

    res.json(summary);
  } catch (err) {
    res.status(500).json({
      ok: false,
      delivered: false,
      deliveryMode: 'failed',
      status: 'failed',
      error: err instanceof Error ? err.message : 'Failed to send test push notification.',
    });
  }
});

// New Order Push Notification Dispatch -> Counter & Admin Devices
app.post('/api/push/notify-new-order', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      eventId?: unknown;
      orderId?: unknown;
      orderNumber?: unknown;
      orderSource?: unknown;
      orderType?: unknown;
      customerName?: unknown;
    };

    const orderId = String(body.orderId || '').trim().slice(0, 128);
    const orderNumber = String(body.orderNumber || orderId).trim().slice(0, 40);
    const orderSource = String(body.orderSource || 'customer_web').trim().slice(0, 60);
    const orderType = String(body.orderType || 'delivery').trim().slice(0, 40);
    const customerName = typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 60) : '';
    const baseEventId = String(body.eventId || `new_order_${orderId || orderNumber}`).trim().slice(0, 110);

    if (!orderId && !orderNumber) {
      res.status(400).json({error: 'orderId or orderNumber is required.'});
      return;
    }

    // Security check: require either verified staff/owner Bearer token OR an authentic recent order in Supabase
    let authorized = false;
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const supaCaller = await verifySupabaseBearerToken(token);
      if (supaCaller && (supaCaller.isOwner || supaCaller.role !== 'customer')) {
        authorized = true;
      } else if (serverAuthTestHooks?.verifyToken) {
        const mocked = await serverAuthTestHooks.verifyToken(token);
        if (mocked?.email) authorized = true;
      } else {
        const fbCaller = await verifyAnyFirebaseCustomerToken(req);
        if (fbCaller?.uid) authorized = true;
      }
    }

    const admin = getSupabaseServerAdminClient();
    if (!authorized && admin) {
      const isUuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
      const orderLookup = isUuidLike
        ? admin.from('orders').select('id, created_at').eq('id', orderId).maybeSingle()
        : admin.from('orders').select('id, created_at').eq('order_number', orderNumber).maybeSingle();
      const {data: orderRow} = await orderLookup;
      if (orderRow && orderRow.created_at) {
        const ageMs = Date.now() - new Date(String(orderRow.created_at)).getTime();
        if (Number.isFinite(ageMs) && ageMs >= -60_000 && ageMs <= 15 * 60_000) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      res.status(403).json({
        error: 'Order push notifications require an authenticated session or a verified recent order record.',
      });
      return;
    }

    const fcmConfigured = isFcmPushConfigured();
    const transport = createFcmSendTransport();

    const counterEventId = `${baseEventId}_counter`;
    const adminEventId = `${baseEventId}_admin`;

    const counterPayload = buildCounterPushPayload({
      eventId: counterEventId,
      orderId: orderId || orderNumber,
      orderNumber,
      orderSource,
      orderType,
      customerName,
    });
    const adminPayload = buildAdminPushPayload({
      eventId: adminEventId,
      orderId: orderId || orderNumber,
      orderNumber,
      orderSource,
      eventType: 'new_order',
    });

    const [counterSummary, adminSummary] = await Promise.all([
      dispatchPushNotification({
        admin,
        eventId: counterEventId,
        portal: 'counter',
        orderId: orderId || orderNumber,
        orderNumber,
        orderSource,
        fcmPayload: counterPayload,
        fcmPushConfigured: fcmConfigured,
        sendTransport: transport,
        verifyUserStillAuthorized: verifyUserStillAuthorizedForPush,
      }),
      dispatchPushNotification({
        admin,
        eventId: adminEventId,
        portal: 'admin',
        orderId: orderId || orderNumber,
        orderNumber,
        orderSource,
        fcmPayload: adminPayload,
        fcmPushConfigured: fcmConfigured,
        sendTransport: transport,
        verifyUserStillAuthorized: verifyUserStillAuthorizedForPush,
      }),
    ]);

    res.json({
      ok: true,
      delivered: counterSummary.delivered || adminSummary.delivered,
      counter: counterSummary,
      admin: adminSummary,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      delivered: false,
      error: err instanceof Error ? err.message : 'Failed to dispatch new order push notifications.',
    });
  }
});

// ---------------------------------------------------------------------------
// Rider Assignment Push Notification Sender (/api/notifications/rider-push)
// Strictly excludes payment amounts, PKR totals, COD, or financial details.
// ---------------------------------------------------------------------------
app.post('/api/notifications/rider-push', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    if (!verifiedUser.isOwner && !['owner', 'manager', 'counter', 'cashier'].includes(verifiedUser.role)) {
      res.status(403).json({error: 'Only Counter or Admin staff may dispatch rider push notifications.'});
      return;
    }

    const body = (req.body || {}) as {
      eventId?: string;
      orderId?: string;
      orderNumber?: string;
      riderId?: string;
      riderEmail?: string;
      title?: string;
      body?: string;
    };

    const eventId = String(body.eventId || '').trim().slice(0, 128);
    const orderId = String(body.orderId || '').trim().slice(0, 128);
    const orderNumber = String(body.orderNumber || orderId).trim().slice(0, 40);
    const riderId = String(body.riderId || '').trim().slice(0, 128);
    const riderEmail = typeof body.riderEmail === 'string' ? body.riderEmail.trim().toLowerCase() : '';

    if (!eventId || !orderId || (!riderId && !riderEmail)) {
      res.status(400).json({error: 'eventId, orderId, and riderId (or riderEmail) are required.'});
      return;
    }

    const fcmPayload = buildRiderPushPayload({
      eventId,
      orderId,
      orderNumber,
      title: body.title,
      body: body.body,
    });

    // Legacy Firestore token fallback (merged & deduplicated with Supabase device_push_tokens + riders)
    const legacyFirestoreTokens =
      riderId && !serverAuthTestHooks?.verifyToken
        ? await fetchRiderFcmTokens(riderId, verifiedUser.idToken).catch(() => [])
        : [];

    const summary = await dispatchPushNotification({
      admin: getSupabaseServerAdminClient(),
      eventId,
      portal: 'rider',
      riderId: riderId || null,
      riderEmail: riderEmail || null,
      orderId,
      orderNumber,
      orderSource: 'rider_assignment',
      fcmPayload,
      extraTokens: legacyFirestoreTokens,
      fcmPushConfigured: isFcmPushConfigured(),
      sendTransport: createFcmSendTransport(),
      verifyUserStillAuthorized: verifyUserStillAuthorizedForPush,
    });

    res.json(summary);
  } catch (err) {
    res.status(500).json({
      ok: false,
      delivered: false,
      deliveryMode: 'failed',
      status: 'failed',
      error: err instanceof Error ? err.message : 'Failed to dispatch rider push notification.',
    });
  }
});

// ---------------------------------------------------------------------------
// Voice Audio Transcription (/api/ai/transcribe)
// ---------------------------------------------------------------------------
app.post('/api/ai/transcribe', verifyFirebaseIdToken, async (req: Request, res: Response) => {
  try {
    const {audioBase64, mimeType, languageHint} = req.body as {
      audioBase64?: string;
      mimeType?: string;
      languageHint?: string;
    };

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({error: 'Audio recording data is required.'});
      return;
    }

    const ai = getAiClient();
    const safeMime =
      typeof mimeType === 'string' && mimeType.startsWith('audio/')
        ? mimeType.split(';')[0]
        : 'audio/webm';

    const audioPart = {
      inlineData: {
        mimeType: safeMime,
        data: audioBase64,
      },
    };
    const promptPart = {
      text: `Transcribe this Dera Shanwari restaurant POS voice command accurately (${
        languageHint === 'en-US' ? 'English' : 'Urdu, Roman Urdu, or English'
      }). Preserve table numbers (convert spoken numbers like four/char/چار to digits like 4), seat/guest counts, rider names (e.g. Ali), and dish names like Zinger Burger, Chicken Karahi, Mutton Karahi, Plain Naan, Garlic Naan, Roghni Naan, Roti, Pizza, Shawarma, Cold Drink, Raita, Tea. Return ONLY the spoken transcript text with no extra commentary.`,
    };

    let responseText = '';
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {parts: [audioPart, promptPart]},
        }),
        14000,
        'Transcribe (gemini-3.5-transcribe)',
      );
      responseText = (response.text ?? '').trim();
    } catch {
      const fbResponse = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {parts: [audioPart, promptPart]},
        }),
        14000,
        'Transcribe fallback (gemini-4-hydrogen)',
      );
      responseText = (fbResponse.text ?? '').trim();
    }

    res.json({text: responseText});
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to transcribe voice audio.';
    res.status(500).json({error: message});
  }
});

// ---------------------------------------------------------------------------
// AI Operations Manager (/api/ai/manager)
// ---------------------------------------------------------------------------
app.post('/api/ai/manager', verifyFirebaseIdToken, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    if (verifiedUser.role === 'rider' && !verifiedUser.isOwner) {
      res.status(403).json({error: 'Riders cannot access the AI POS Operations Manager.'});
      return;
    }

    const {prompt, restaurantContext, ownerInstructions, history} = req.body as {
      prompt?: string;
      restaurantContext?: Record<string, unknown>;
      ownerInstructions?: string;
      history?: {role: 'user' | 'model'; text: string}[];
    };

    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      res.status(400).json({error: 'Prompt is required.'});
      return;
    }

    // Exclusive Super Admin Lock: financial reports, expenses, cash sessions & inventory valuation
    // are strictly visible ONLY to the Master Super Admin account.
    const canViewFinancials = verifiedUser.isOwner === true && isSuperAdminEmail(verifiedUser.email);

    const scopedContext: Record<string, unknown> = {...(restaurantContext ?? {})};
    if (!canViewFinancials) {
      delete scopedContext.departmentSales;
      delete scopedContext.weeklySummary;
      delete scopedContext.expenses;
      delete scopedContext.cashSessions;
      delete scopedContext.financialSummary;
      delete scopedContext.inventoryValuation;
      if (scopedContext.totals && typeof scopedContext.totals === 'object') {
        const totalsCopy = {...(scopedContext.totals as Record<string, unknown>)};
        delete totalsCopy.todayNetSalesPkr;
        delete totalsCopy.todayGrossSalesPkr;
        delete totalsCopy.todayPaidSalesPkr;
        delete totalsCopy.todayPendingAmountPkr;
        delete totalsCopy.todayExpensesPkr;
        delete totalsCopy.todayProfitPkr;
        delete totalsCopy.cashInDrawerPkr;
        scopedContext.totals = totalsCopy;
      }
    }

    const systemInstruction = [
      'You are the Dera Shanwari AI Operations Agent (Production Restaurant POS Controller).',
      'You fluently understand Urdu script, Roman Urdu, and English, including mixed commands.',
      'You NEVER invent prices, menu items, order totals, sales numbers, profit figures, or fake print/WhatsApp confirmations.',
      'You NEVER write to Firestore directly — you select one structured tool action validated by trusted POS transaction logic.',
      `Current authenticated operator: ${verifiedUser.email} (verified role: ${verifiedUser.role}).`,
      '',
      'STRICT RULES:',
      '1. ALWAYS normalize Urdu/English spoken numerals ("char"/"چار" -> "4", "do bande"/"دو بندے" -> guestCount: 2, "ek zinger"/"ایک زنگر" -> quantity: 1).',
      '2. ALWAYS resolve dishes from restaurantContext.menuCatalog using exact menuItemId and name. If a dish requested by the user does NOT exist in menuCatalog, still include its name in items (without inventing a menuItemId or price) so the POS clarification engine can offer closest matches and block invalid creation.',
      '3. ACTION SELECTION:',
      '   - Order for a table: if table is "free" -> "create_table_order", else "add_items_to_table" (requiresConfirmation: true unless user explicitly said add/aur).',
      '   - Seat/occupy without food -> "occupy_table", guestCount, printMode = "none".',
      '   - Update/remove item on table -> "update_order_item" or "remove_items_from_table", requiresConfirmation: true.',
      '   - Shift table -> "shift_table", tableNumber, targetTableNumber, requiresConfirmation: true.',
      '   - FREE TABLE ONLY -> "free_table_only", tableNumber. NEVER auto-settle unpaid orders when operator only asked to free the table.',
      '   - BILL / SETTLE -> "calculate_bill", OR "settle_free_table" ONLY if they explicitly say clear/settle/paid/payment done (with requiresConfirmation: true).',
      '   - Price check -> "check_menu_price", searchQuery.',
      '   - Table/KDS/Order/Rider/Inventory/Sales Queries -> "get_table_status", "list_tables", "get_kitchen_queue", "search_orders", "get_rider_status", "assign_rider", "get_sales_report", "get_inventory_status".',
      '   - Takeaway / Delivery -> "create_takeaway_order" / "create_delivery_order".',
      '4. ROLE RESTRICTION: Only the Master Super Admin may run "get_sales_report" or "get_inventory_status". For all non-owner staff, set action.type = "none" on financial/sales/inventory requests.',
      '5. If verified role is "waiter" or "kitchen" and user asks for payment settlement/approval or freeing unpaid tables, set action.type = "none" and politely reply.',
      '6. Reply concisely in the operator\'s language. Never claim printing or DB save already succeeded when confirmation is still required.',
      ownerInstructions ? `Owner Operating Context: ${ownerInstructions.slice(0, 1500)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const safeHistory = Array.isArray(history)
      ? history
          .slice(-6)
          .map((h) => `${h.role.toUpperCase()}: ${String(h.text).slice(0, 600)}`)
          .join('\n')
      : '';

    const fullPrompt = [
      'Authorized Live Restaurant Data Snapshot (JSON):',
      JSON.stringify(scopedContext).slice(0, 68000),
      safeHistory ? `\nRecent Conversation:\n${safeHistory}` : '',
      `\nOperator Command (${verifiedUser.role}): ${prompt.slice(0, 2000)}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    let rawText = '';
    if (serverAuthTestHooks?.aiGenerator) {
      rawText = (await serverAuthTestHooks.aiGenerator(fullPrompt, systemInstruction)).trim();
    } else {
      const ai = getAiClient();
      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: fullPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: MANAGER_RESPONSE_SCHEMA,
          },
        }),
        15000,
        'Gemini AI Manager',
      );
      rawText = (response.text ?? '').trim();
    }

    let parsed: {
      reply?: string;
      interpretedIntent?: string;
      confidence?: string;
      requiresConfirmation?: boolean;
      confirmationPrompt?: string;
      action?: Record<string, unknown>;
    } = {
      reply: rawText || 'No response generated.',
      action: {type: 'none'},
    };
    try {
      const cleanedJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const jsonObj = JSON.parse(cleanedJson) as typeof parsed;
      if (jsonObj && typeof jsonObj === 'object') {
        parsed = {
          reply: typeof jsonObj.reply === 'string' && jsonObj.reply.trim() ? jsonObj.reply : rawText,
          interpretedIntent: jsonObj.interpretedIntent,
          confidence: jsonObj.confidence,
          requiresConfirmation: jsonObj.requiresConfirmation,
          confirmationPrompt: jsonObj.confirmationPrompt,
          action: jsonObj.action && typeof jsonObj.action === 'object' ? jsonObj.action : {type: 'none'},
        };
      }
    } catch {
      // Fallback to raw prose
    }

    const actionType = String(parsed.action?.type || 'none');
    if (!canViewFinancials && (actionType === 'get_sales_report' || actionType === 'get_inventory_status')) {
      parsed.action = {type: 'none'};
      parsed.requiresConfirmation = false;
      parsed.reply = 'Financial sales reports and inventory valuations are exclusively restricted to the Super Admin.';
    }
    if (
      (verifiedUser.role === 'waiter' || verifiedUser.role === 'kitchen') &&
      (actionType === 'settle_free_table' || actionType === 'free_table_only')
    ) {
      parsed.action = {type: 'none'};
      parsed.requiresConfirmation = false;
      parsed.reply = 'Only Counter or Super Admin may settle payments or release tables.';
    }

    res.json({
      reply: parsed.reply ?? 'No response generated.',
      interpretedIntent: parsed.interpretedIntent,
      confidence: parsed.confidence || 'medium',
      requiresConfirmation: Boolean(parsed.requiresConfirmation),
      confirmationPrompt: parsed.confirmationPrompt,
      action: parsed.action ?? {type: 'none'},
      verifiedRole: verifiedUser.role,
      isOwner: verifiedUser.isOwner,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to query AI Manager.';
    res.status(500).json({error: message});
  }
});

// ---------------------------------------------------------------------------
// Menu Enrichment & Source Catalog & Print Bridge Script
// ---------------------------------------------------------------------------
app.post('/api/ai/enrich-menu-item', verifyFirebaseIdToken, requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const {name, categoryName, pricePkr} = req.body as {
      name?: string;
      categoryName?: string;
      pricePkr?: number;
    };
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({error: 'Dish name is required.'});
      return;
    }
    const ai = getAiClient();
    const prompt = [
      'Write a short, appetizing 1-sentence English menu description (max 140 characters) for a Pakistani & Fast Food restaurant ("Dera Shanwari").',
      `Dish Name: ${name.trim().slice(0, 120)}`,
      categoryName ? `Category: ${String(categoryName).trim().slice(0, 80)}` : '',
      typeof pricePkr === 'number' && pricePkr > 0 ? `Price: Rs ${Math.round(pricePkr)}` : '',
      'Return only the plain description sentence with no quotes or markdown.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
    });
    const description = (response.text ?? '').replace(/^["']|["']$/g, '').trim().slice(0, 220);
    res.json({description});
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to enrich dish.';
    res.status(500).json({error: message});
  }
});

app.get('/api/source-catalog/refresh', verifyFirebaseIdToken, requireSuperAdmin, async (_req: Request, res: Response) => {
  try {
    const response = await fetch('https://dera-shanwari.cartline.pk/catalog');
    if (!response.ok) {
      res.status(502).json({error: `Source catalog returned HTTP ${response.status}`});
      return;
    }
    const html = await response.text();
    const decode = (s: string | undefined) =>
      s
        ? s
            .replace(/&amp;/g, '&')
            .replace(/&#39;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/<[^>]+>/g, '')
            .trim()
        : '';

    const parts = html.split(/<section[^>]*class="bl-blm-cat"[^>]*>/g);
    const secTags = [...html.matchAll(/<section[^>]*class="bl-blm-cat"[^>]*>/g)].map((m) => {
      const idM = m[0].match(/id="([^"]+)"/);
      return idM ? idM[1] : '';
    });

    const categories: {id: string; name: string; sortOrder: number; active: boolean}[] = [];
    const items: {
      id: string;
      slug: string;
      categoryId: string;
      categoryName: string;
      name: string;
      description: string;
      pricePkr: number;
      imageUrl: string;
      available: boolean;
      sortOrder: number;
    }[] = [];

    for (let i = 1; i < parts.length; i++) {
      const secBody = parts[i].split('</section>')[0];
      const catSlug = secTags[i - 1].replace(/^blm-/, '') || `cat-${i}`;
      const hMatch = secBody.match(/<h2[^>]*class="bl-blm-cat-h"[^>]*>([\s\S]*?)<span>/);
      const catName = decode(hMatch ? hMatch[1] : catSlug);
      categories.push({id: catSlug, name: catName, sortOrder: i, active: true});

      const cardMatches = [
        ...secBody.matchAll(
          /<a[^>]*class="bl-blm-card"[^>]*href="([^"]*)"[^>]*data-blm-link="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g,
        ),
      ];
      let sortItem = 0;
      for (const cm of cardMatches) {
        sortItem++;
        const href = cm[1];
        const sourceId = cm[2];
        const inner = cm[3];
        const imgM = inner.match(/<img[^>]+src="([^"]+)"/);
        const nameM = inner.match(/class="bl-blm-card-name">([\s\S]*?)<\/span>/);
        const descM = inner.match(/class="bl-blm-card-desc">([\s\S]*?)<\/span>/);
        const priceM = inner.match(/class="bl-blm-chip">([\s\S]*?)<\/span>/);
        const priceRaw = priceM ? decode(priceM[1]) : 'Rs 0';
        const pricePkr = parseInt(priceRaw.replace(/[^0-9]/g, ''), 10) || 0;
        items.push({
          id: sourceId,
          slug: href.replace(/^\/product\//, ''),
          categoryId: catSlug,
          categoryName: catName,
          name: decode(nameM?.[1]),
          description: decode(descM?.[1]),
          pricePkr,
          imageUrl: imgM ? imgM[1] : '',
          available: true,
          sortOrder: sortItem,
        });
      }
    }

    res.json({
      sourceUrl: 'https://dera-shanwari.cartline.pk/catalog',
      fetchedAt: new Date().toISOString(),
      categoryCount: categories.length,
      itemCount: items.length,
      categories,
      items,
    });
  } catch (err) {
    res.status(502).json({error: err instanceof Error ? err.message : 'Unable to reach Cartline catalog.'});
  }
});

// ---------------------------------------------------------------------------
// Wi-Fi / LAN TCP Thermal Printing (/api/print/tcp) — Private LAN IPv4 Only
// ---------------------------------------------------------------------------
export function isPrivateLanHost(host: unknown): boolean {
  if (typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (!trimmed) return false;
  if (trimmed === 'localhost' || trimmed === '127.0.0.1') return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function sendTcpEscPos(host: string, port: number, buffer: Buffer, timeoutMs = 3500): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (err: Error | null) => {
      if (settled) return;
      settled = true;
      if (err) {
        socket.destroy();
        reject(err);
      } else {
        resolve();
      }
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(new Error(`Connection timed out (${host}:${port})`)));
    socket.once('error', (err) => finish(err));

    socket.connect(port, host, () => {
      socket.end(buffer, () => finish(null));
    });
  });
}

const TCP_PRINT_ALLOWED_ROLES = new Set(['owner', 'manager', 'counter', 'cashier', 'waiter', 'kitchen']);

app.post('/api/print/tcp', verifyFirebaseIdToken, async (req: Request, res: Response) => {
  const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
  if (!TCP_PRINT_ALLOWED_ROLES.has(verifiedUser.role)) {
    res.status(403).json({
      ok: false,
      error: `Role "${verifiedUser.role}" is not permitted to use network thermal printing.`,
    });
    return;
  }

  const {host, port = 9100, payloadBase64} = (req.body || {}) as {
    host?: unknown;
    port?: unknown;
    payloadBase64?: unknown;
  };
  const portNum = Number(port);

  if (!isPrivateLanHost(host)) {
    res.status(400).json({
      ok: false,
      error: 'Only private local Wi-Fi/LAN printer IPs (192.168.x.x / 10.x.x.x / 172.16-31.x.x) are allowed.',
    });
    return;
  }
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    res.status(400).json({ok: false, error: 'Invalid TCP printer port (must be 1-65535).'});
    return;
  }
  if (typeof payloadBase64 !== 'string' || payloadBase64.length === 0) {
    res.status(400).json({ok: false, error: 'Missing ESC/POS base64 print payload.'});
    return;
  }

  const buffer = Buffer.from(payloadBase64, 'base64');
  if (buffer.length === 0 || buffer.length > 65536) {
    res.status(400).json({ok: false, error: 'Print payload size out of bounds (max 64KB).'});
    return;
  }

  const cleanHost = String(host).trim();
  try {
    await sendTcpEscPos(cleanHost, portNum, buffer);
    res.json({ok: true, bytesSent: buffer.length, host: cleanHost, port: portNum});
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach thermal printer';
    res.status(502).json({ok: false, error: msg});
  }
});

app.get('/api/print-bridge/script', (_req: Request, res: Response) => {
  const script = `// Dera Shanwari Local Thermal Print Bridge (Windows / macOS / Linux)
// Run with Node.js 18+: node dera-print-bridge.mjs
import http from 'http';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PORT = 18080;
const PRINTER_SHARE = process.env.THERMAL_PRINTER_NAME || 'POS80';

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (req.method === 'GET' && req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, printer: PRINTER_SHARE, platform: os.platform() }));
    return;
  }

  if (req.method === 'POST' && req.url === '/print') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        const { text, jobId } = JSON.parse(body || '{}');
        const tmpFile = path.join(os.tmpdir(), \`dera_receipt_\${jobId || Date.now()}.txt\`);
        fs.writeFileSync(tmpFile, String(text || ''), 'utf8');
        if (os.platform() === 'win32') {
          execFile('notepad.exe', ['/p', tmpFile], (err) => {
            res.writeHead(err ? 500 : 200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: !err, error: err ? err.message : null }));
          });
        } else {
          execFile('lp', ['-d', PRINTER_SHARE, tmpFile], (err) => {
            res.writeHead(err ? 500 : 200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: !err, error: err ? err.message : null }));
          });
        }
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(\`Dera Shanwari Print Bridge listening on http://127.0.0.1:\${PORT} -> \${PRINTER_SHARE}\`);
});
`;
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="dera-print-bridge.mjs"');
  res.send(script);
});

// ---------------------------------------------------------------------------
// Supabase Production Migration & Server-Side Secret-Key Endpoints
// ---------------------------------------------------------------------------
async function verifyAnyStaffOrOwnerToken(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const supaCaller = await verifySupabaseBearerToken(token);
    if (supaCaller) {
      if (!supaCaller.isOwner && supaCaller.role === 'customer') {
        res.status(403).json({error: 'Active staff or owner role required.'});
        return;
      }
      (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser = {
        localId: supaCaller.uid,
        email: supaCaller.email,
        emailVerified: true,
        isOwner: supaCaller.isOwner,
        role: supaCaller.role as VerifiedUser['role'],
        superAdminClaim: supaCaller.isOwner ? true : null,
        idToken: token,
      };
      next();
      return;
    }
  }
  await verifyFirebaseIdToken(req, res, next);
}

app.get('/api/supabase/health', async (_req: Request, res: Response) => {
  const env = getSupabaseServerEnvReport();
  const probe = await probeSupabaseHealth();
  res.json({
    ok: probe.reachable,
    projectRef: 'ljxazpzltfnowsrhdgwe',
    projectUrl: env.projectUrl,
    urlMatchesExpectedProject: env.urlMatchesExpectedProject,
    secretKeyKind: env.secretKeyKind,
    configuredVars: env.configuredVars,
    missingVars: env.missingVars,
    securityWarnings: env.securityWarnings,
    readyForFrontend: env.readyForFrontend,
    readyForServerAdmin: env.readyForServerAdmin,
    reachable: probe.reachable,
    httpStatus: probe.httpStatus,
    schemaReady: probe.schemaReady,
    checkedTables: probe.checkedTables,
    note: probe.error,
    timestamp: new Date().toISOString(),
  });
});

app.post(
  '/api/supabase/staff/resolve-user',
  verifyAnyStaffOrOwnerToken,
  requireSuperAdmin,
  async (req: Request, res: Response) => {
    try {
      const admin = getSupabaseServerAdminClient();
      if (!admin) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_KEY is not configured in server environment.',
        });
        return;
      }
      const {email, role, roles, name, active, status, permissions} = (req.body || {}) as {
        email?: string;
        role?: string;
        roles?: string[];
        name?: string;
        active?: boolean;
        status?: string;
        permissions?: Record<string, boolean>;
      };
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) {
        res.status(400).json({error: 'Valid staff email address is required.'});
        return;
      }

      // Resolve existing Supabase Auth user by email (read-only lookup)
      let resolvedUid: string | null = null;
      const {data: listData} = await admin.auth.admin.listUsers({perPage: 1000});
      const matched = listData?.users?.find(
        (u) => (u.email || '').trim().toLowerCase() === cleanEmail,
      );
      if (matched) resolvedUid = matched.id;

      const resolvedRole = role || 'counter';
      const resolvedRoles = Array.isArray(roles) && roles.length > 0 ? roles : [resolvedRole];
      const isActive = active !== false && (status || 'active') === 'active';

      const {data: saved, error} = await admin
        .from('staff_access')
        .upsert(
          {
            external_id: cleanEmail,
            email: cleanEmail,
            user_id: resolvedUid,
            name: name || cleanEmail.split('@')[0],
            role: resolvedRole,
            roles: resolvedRoles,
            status: status || (isActive ? 'active' : 'suspended'),
            active: isActive,
            permissions: permissions || {},
            updated_at: new Date().toISOString(),
          },
          {onConflict: 'email'},
        )
        .select('*')
        .single();

      if (error) {
        res.status(500).json({error: error.message});
        return;
      }

      if (resolvedUid) {
        await admin
          .from('profiles')
          .update({primary_role: resolvedRole, is_active: isActive, updated_at: new Date().toISOString()})
          .eq('id', resolvedUid);
      }

      res.json({
        ok: true,
        email: cleanEmail,
        resolvedUid,
        staffAccess: saved,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to resolve Supabase staff user.',
      });
    }
  },
);

app.post(
  '/api/supabase/storage/signed-url',
  verifyAnyStaffOrOwnerToken,
  async (req: Request, res: Response) => {
    try {
      const admin = getSupabaseServerAdminClient();
      if (!admin) {
        res.status(503).json({error: 'SUPABASE_SECRET_KEY is not configured.'});
        return;
      }
      const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
      const {bucket, path: objectPath, expiresInSeconds = 3600} = (req.body || {}) as {
        bucket?: string;
        path?: string;
        expiresInSeconds?: number;
      };
      const allowedBuckets = new Set(['payment-proofs', 'customer-images', 'reports-documents']);
      if (!bucket || !allowedBuckets.has(bucket)) {
        res.status(400).json({error: 'Invalid private storage bucket.'});
        return;
      }
      if (!objectPath || typeof objectPath !== 'string' || objectPath.includes('..')) {
        res.status(400).json({error: 'Valid object path is required.'});
        return;
      }
      if (bucket === 'reports-documents' && !verifiedUser.isOwner && verifiedUser.role !== 'accountant') {
        res.status(403).json({error: 'Only Owner or Accountant can access report documents.'});
        return;
      }

      const ttl = Math.min(86400, Math.max(60, Number(expiresInSeconds) || 3600));
      const {data, error} = await admin.storage.from(bucket).createSignedUrl(objectPath, ttl);
      if (error) {
        res.status(400).json({error: error.message});
        return;
      }
      res.json({ok: true, signedUrl: data.signedUrl, expiresInSeconds: ttl});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to sign storage URL.'});
    }
  },
);

app.post(
  '/api/supabase/migrate/preview',
  verifyAnyStaffOrOwnerToken,
  requireSuperAdmin,
  async (req: Request, res: Response) => {
    try {
      const bundle = (req.body || {}) as FirebaseExportBundle;
      const summary = await runFirebaseToSupabaseMigration(bundle, {apply: false});
      res.json({ok: true, ...summary});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Dry-run preview failed.'});
    }
  },
);

app.post(
  '/api/supabase/migrate/run',
  verifyAnyStaffOrOwnerToken,
  requireSuperAdmin,
  async (req: Request, res: Response) => {
    try {
      const env = getSupabaseServerEnvReport();
      if (!env.readyForServerAdmin) {
        res.status(503).json({
          error: `Cannot run migration until missing server env vars are set: ${env.missingVars.join(', ')}`,
          missingVars: env.missingVars,
        });
        return;
      }
      const bundle = (req.body || {}) as FirebaseExportBundle;
      const summary = await runFirebaseToSupabaseMigration(bundle, {apply: true});
      res.json({ok: summary.errors.length === 0, ...summary});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Migration run failed.'});
    }
  },
);

async function verifyStaffForSupabaseOrders(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Authorization Bearer token is required.'});
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({error: 'Missing Bearer token.'});
    return;
  }

  // Allow verified Supabase Auth staff/owner sessions directly
  const supaCaller = await verifySupabaseBearerToken(token);
  if (supaCaller) {
    if (!supaCaller.isOwner && supaCaller.role === 'customer') {
      res.status(403).json({error: 'Active staff or owner role required.'});
      return;
    }
    (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser = {
      localId: supaCaller.uid,
      email: supaCaller.email,
      emailVerified: true,
      isOwner: supaCaller.isOwner,
      role: supaCaller.role as VerifiedUser['role'],
      superAdminClaim: supaCaller.isOwner ? true : null,
      idToken: token,
    };
    next();
    return;
  }

  // Verify Firebase ID token server-side
  try {
    let localId = '';
    let email = '';
    let emailVerified = false;
    let superAdminClaim: boolean | null = null;

    if (serverAuthTestHooks?.verifyToken) {
      const mocked = await serverAuthTestHooks.verifyToken(token);
      if (!mocked) {
        res.status(401).json({error: 'Invalid or expired Firebase session.'});
        return;
      }
      localId = String(mocked.uid || '');
      email = String(mocked.email || '');
      emailVerified = mocked.email_verified === true;
      superAdminClaim = typeof mocked.superAdmin === 'boolean' ? mocked.superAdmin : null;
    } else {
      let decodedFromAdmin = false;
      const adminAuth = getAdminAuthInstance();
      if (adminAuth) {
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          localId = decoded.uid;
          email = String(decoded.email || '');
          emailVerified = decoded.email_verified === true;
          superAdminClaim =
            typeof (decoded as Record<string, unknown>).superAdmin === 'boolean'
              ? Boolean((decoded as Record<string, unknown>).superAdmin)
              : null;
          decodedFromAdmin = true;
        } catch {
          decodedFromAdmin = false;
        }
      }
      if (!decodedFromAdmin) {
        if (!firebaseConfig.apiKey) {
          res.status(401).json({error: 'Firebase project configuration unavailable.'});
          return;
        }
        const resp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({idToken: token}),
          },
        );
        if (!resp.ok) {
          res.status(401).json({error: 'Invalid or expired Firebase session.'});
          return;
        }
        const data = (await resp.json()) as {
          users?: {localId: string; email?: string; emailVerified?: boolean; customAttributes?: string}[];
        };
        const rawUser = data.users?.[0];
        if (!rawUser) {
          res.status(401).json({error: 'Invalid or expired Firebase session.'});
          return;
        }
        localId = rawUser.localId;
        email = String(rawUser.email || '');
        emailVerified = rawUser.emailVerified === true;
        if (typeof rawUser.customAttributes === 'string' && rawUser.customAttributes.trim()) {
          try {
            const claims = JSON.parse(rawUser.customAttributes) as Record<string, unknown>;
            if (typeof claims.superAdmin === 'boolean') superAdminClaim = claims.superAdmin;
          } catch {
            // ignore malformed customAttributes
          }
        }
      }
    }

    if (!localId || !emailVerified || !email.trim()) {
      res.status(403).json({error: 'Verified Google account required.'});
      return;
    }

    const emailLower = email.trim().toLowerCase();
    const isOwner = Boolean(isSuperAdminEmail(emailLower) && superAdminClaim !== false);
    let resolvedRole: VerifiedUser['role'] | null = isOwner ? 'owner' : null;
    let resolvedRoles: string[] = isOwner ? ['owner'] : [];
    let resolvedPermissions: Record<string, boolean> | undefined;

    if (!resolvedRole) {
      const nonOwnerAllowedRoles: VerifiedUser['role'][] = [
        'manager',
        'cashier',
        'counter',
        'waiter',
        'kitchen',
        'accountant',
        'rider',
      ];
      const extractAllowedRoles = (roleVal: unknown, rolesVal: unknown): VerifiedUser['role'][] => {
        const found: VerifiedUser['role'][] = [];
        const addIfAllowed = (val: unknown) => {
          const candidate = String(val || '').trim().toLowerCase() as VerifiedUser['role'];
          if (nonOwnerAllowedRoles.includes(candidate) && !found.includes(candidate)) {
            found.push(candidate);
          }
        };
        addIfAllowed(roleVal);
        if (Array.isArray(rolesVal)) {
          for (const r of rolesVal) addIfAllowed(r);
        }
        return found;
      };
      const extractPermissions = (rawPerms: unknown): Record<string, boolean> | undefined => {
        if (!rawPerms || typeof rawPerms !== 'object' || Array.isArray(rawPerms)) return undefined;
        const out: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(rawPerms as Record<string, unknown>)) {
          if (typeof v === 'boolean') out[k] = v;
        }
        return Object.keys(out).length > 0 ? out : undefined;
      };

      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (admin) {
        let staffRow: Record<string, unknown> | null = null;
        const exactRes = await admin
          .from('staff_access')
          .select('role, roles, status, active, permissions')
          .eq('email', emailLower)
          .maybeSingle();
        staffRow = (exactRes.data as Record<string, unknown> | null) ?? null;

        if (!staffRow) {
          const ilikeQuery = admin
            .from('staff_access')
            .select('role, roles, status, active, permissions');
          if (typeof (ilikeQuery as {ilike?: unknown}).ilike === 'function') {
            const ilikeRes = await ilikeQuery.ilike('email', emailLower).maybeSingle();
            staffRow = (ilikeRes.data as Record<string, unknown> | null) ?? null;
          }
        }

        if (staffRow) {
          if (staffRow.active === true && staffRow.status === 'active') {
            const matchedRoles = extractAllowedRoles(staffRow.role, staffRow.roles);
            if (matchedRoles.length > 0) {
              resolvedRole = matchedRoles[0];
              resolvedRoles = matchedRoles;
              resolvedPermissions = extractPermissions(staffRow.permissions);
            }
          }
        } else {
          // Check approved riders table before Firestore fallback
          const {data: riderRow} = await admin
            .from('riders')
            .select('status')
            .ilike('email', emailLower)
            .maybeSingle();
          if (riderRow && String(riderRow.status || '').toLowerCase() === 'approved') {
            resolvedRole = 'rider';
            resolvedRoles = ['rider'];
          } else {
            // Fallback to Firebase authorizedEmails when staff_access has not yet been synced to Supabase
            const readDoc = serverAuthTestHooks?.lookupDoc ?? lookupFirestoreDocWithToken;
            const emailAuthDoc = await readDoc('authorizedEmails', emailLower, token);
            if (emailAuthDoc && emailAuthDoc.active === true && emailAuthDoc.status === 'active') {
              const matchedRoles = extractAllowedRoles(emailAuthDoc.role, emailAuthDoc.roles);
              if (matchedRoles.length > 0) {
                resolvedRole = matchedRoles[0];
                resolvedRoles = matchedRoles;
                resolvedPermissions = extractPermissions(emailAuthDoc.permissions);
              }
            }
          }
        }
      } else if (serverAuthTestHooks?.lookupDoc) {
        const emailAuthDoc = await serverAuthTestHooks.lookupDoc('authorizedEmails', emailLower, token);
        if (emailAuthDoc && emailAuthDoc.active === true && emailAuthDoc.status === 'active') {
          const matchedRoles = extractAllowedRoles(emailAuthDoc.role, emailAuthDoc.roles);
          if (matchedRoles.length > 0) {
            resolvedRole = matchedRoles[0];
            resolvedRoles = matchedRoles;
            resolvedPermissions = extractPermissions(emailAuthDoc.permissions);
          }
        }
      } else {
        res.status(503).json({error: 'SUPABASE_SECRET_KEY is not configured on the server.'});
        return;
      }
    }

    if (!resolvedRole) {
      res.status(403).json({error: 'Access denied: active staff or owner authorization required.'});
      return;
    }

    (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser = {
      localId,
      email: emailLower,
      emailVerified,
      role: resolvedRole,
      roles: resolvedRoles,
      permissions: resolvedPermissions,
      isOwner,
      superAdminClaim,
      idToken: token,
    };
    next();
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Auth verification error'});
  }
}

app.get(
  '/api/ops/orders',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    try {
      const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
      if (verifiedUser && !verifiedUser.isOwner && verifiedUser.role === 'rider') {
        res.status(403).json({
          error: 'Forbidden: Riders may only access their own assigned deliveries via /api/ops/rider-assignments.',
        });
        return;
      }
      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (!admin) {
        const diag = buildServerPermissionDiagnostic(null, 'orders');
        res.status(503).json({
          error: diag.hint,
          secretKeyKind: diag.secretKeyKind,
        });
        return;
      }
      const rawLimit = Number(req.query.limit || 350);
      const safeLimit = Number.isFinite(rawLimit) ? Math.min(1000, Math.max(1, Math.floor(rawLimit))) : 350;
      const rawOffset = Number(req.query.offset || 0);
      const safeOffset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
      const rangeEnd = safeOffset + safeLimit - 1;

      let rows: Record<string, unknown>[] = [];
      let totalCount: number | undefined;
      let source = 'plain';

      // Prefer direct single-table query first to match the live JSONB items schema without failed join round-trips
      const plainRes = await admin
        .from('orders')
        .select('*', {count: 'exact'})
        .order('created_at', {ascending: false})
        .range(safeOffset, rangeEnd);

      if (!plainRes.error) {
        rows = Array.isArray(plainRes.data) ? (plainRes.data as Record<string, unknown>[]) : [];
        totalCount = typeof plainRes.count === 'number' ? plainRes.count : undefined;
      } else if (plainRes.error.code === '42501') {
        const diag = buildServerPermissionDiagnostic('42501', 'orders');
        res.status(500).json({
          error: plainRes.error.message,
          code: '42501',
          secretKeyKind: diag.secretKeyKind,
          hint: diag.hint,
        });
        return;
      } else {
        const unorderedRes = await admin
          .from('orders')
          .select('*', {count: 'exact'})
          .range(safeOffset, rangeEnd);
        if (unorderedRes.error) {
          const diag = buildServerPermissionDiagnostic(unorderedRes.error.code, 'orders');
          res.status(500).json({
            error: unorderedRes.error.message,
            code: unorderedRes.error.code,
            secretKeyKind: diag.secretKeyKind,
            hint: diag.hint,
          });
          return;
        }
        source = 'plain_unordered';
        rows = Array.isArray(unorderedRes.data) ? (unorderedRes.data as Record<string, unknown>[]) : [];
        totalCount = typeof unorderedRes.count === 'number' ? unorderedRes.count : undefined;
      }

      const orders = rows.flatMap((r) => {
        try {
          return [mapSupabaseRowToOrder(r)];
        } catch (mapErr) {
          console.warn('[OpsProxy:/api/ops/orders] Skipped malformed row:', mapErr instanceof Error ? mapErr.message : String(mapErr));
          return [];
        }
      });
      const hasMore = totalCount !== undefined ? safeOffset + rows.length < totalCount : rows.length >= safeLimit;
      res.json({
        ok: true,
        count: orders.length,
        totalCount,
        hasMore,
        source,
        orders,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed loading orders from Supabase.',
      });
    }
  },
);

app.get(
  '/api/ops/identity-bridge/status',
  verifyAnyStaffOrOwnerToken,
  async (req: Request, res: Response) => {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const env = getSupabaseServerEnvReport();
    const health = await probeSupabaseHealth();
    res.json({
      ok: true,
      architecture: 'hybrid-firebase-auth-menu+supabase-ops',
      identityBridge: 'firebase-id-token-verified-server-side',
      caller: {
        email: verifiedUser.email,
        emailVerified: verifiedUser.emailVerified,
        role: verifiedUser.role,
        isOwner: verifiedUser.isOwner,
      },
      supabase: {
        projectUrl: env.projectUrl,
        readyForFrontend: env.readyForFrontend,
        readyForServerAdmin: env.readyForServerAdmin,
        missingVars: env.missingVars,
        reachable: health.reachable,
        schemaReady: health.schemaReady,
      },
    });
  },
);

app.post(
  '/api/ops/table-repair',
  verifyAnyStaffOrOwnerToken,
  async (req: Request, res: Response) => {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    if (!verifiedUser.isOwner && !['owner', 'manager', 'counter', 'cashier'].includes(verifiedUser.role)) {
      res.status(403).json({error: 'Only Owner, Manager, Counter, or Cashier can run table orphan repair.'});
      return;
    }
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      res.status(503).json({
        error: 'Supabase server credentials are not configured yet (missing SUPABASE_SECRET_KEY).',
        step: 'config',
      });
      return;
    }
    try {
      const dryRun = Boolean((req.body as {dryRun?: boolean} | undefined)?.dryRun);
      const {data, error} = await admin.rpc('table_repair_orphans', {p_dry_run: dryRun});
      if (error) {
        res.status(500).json({error: error.message, code: error.code, step: 'RLS'});
        return;
      }
      res.json({ok: true, result: data});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Table orphan repair failed.',
        step: 'network',
      });
    }
  },
);

// Helper: verify ANY signed-in Firebase customer (does NOT require staff role)
async function verifyAnyFirebaseCustomerToken(req: Request): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
} | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  if (serverAuthTestHooks?.verifyToken) {
    const mocked = await serverAuthTestHooks.verifyToken(token);
    if (!mocked?.uid) return null;
    return {
      uid: String(mocked.uid),
      email: String(mocked.email || '').trim().toLowerCase(),
      emailVerified: mocked.email_verified === true,
    };
  }

  const adminAuth = getAdminAuthInstance();
  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      return {
        uid: decoded.uid,
        email: String(decoded.email || '').trim().toLowerCase(),
        emailVerified: decoded.email_verified === true,
      };
    } catch {
      // Fall through to Identity Toolkit lookup
    }
  }

  if (!firebaseConfig.apiKey) return null;
  const resp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({idToken: token}),
    },
  );
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    users?: {localId: string; email?: string; emailVerified?: boolean}[];
  };
  const rawUser = data.users?.[0];
  if (!rawUser?.localId) return null;
  return {
    uid: rawUser.localId,
    email: String(rawUser.email || '').trim().toLowerCase(),
    emailVerified: rawUser.emailVerified === true,
  };
}

// Customer Order History (Authenticated Firebase customer — strictly scoped to own email/UID)
app.get('/api/customer/orders', async (req: Request, res: Response) => {
  try {
    const customer = await verifyAnyFirebaseCustomerToken(req);
    if (!customer || !customer.email) {
      res.status(401).json({error: 'Valid Firebase sign-in required for account order history.'});
      return;
    }
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'orders');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }
    const rawLimit = Number(req.query.limit || 50);
    const safeLimit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;

    // Try created_by_email / customer_uid cleanly without failing if one column doesn't exist
    const qEmail = customer.email;
    const byEmail = await admin
      .from('orders')
      .select('*')
      .ilike('created_by_email', qEmail)
      .order('created_at', {ascending: false})
      .limit(safeLimit);

    let rows: Record<string, unknown>[] = [];
    if (!byEmail.error && Array.isArray(byEmail.data)) {
      rows = byEmail.data as Record<string, unknown>[];
    } else if (byEmail.error?.code === '42501') {
      const diag = buildServerPermissionDiagnostic('42501', 'orders');
      res.status(500).json({error: byEmail.error.message, code: '42501', secretKeyKind: diag.secretKeyKind, hint: diag.hint});
      return;
    } else if (customer.uid) {
      const byUid = await admin
        .from('orders')
        .select('*')
        .eq('customer_uid', customer.uid)
        .order('created_at', {ascending: false})
        .limit(safeLimit);
      if (byUid.error) {
        const diag = buildServerPermissionDiagnostic(byUid.error.code, 'orders');
        res.status(500).json({error: byUid.error.message, code: byUid.error.code, secretKeyKind: diag.secretKeyKind, hint: diag.hint});
        return;
      }
      rows = Array.isArray(byUid.data) ? (byUid.data as Record<string, unknown>[]) : [];
    }

    // Deduplicate & map safely (strip staff-only internal audit notes)
    const seen = new Set<string>();
    const orders = rows.flatMap((r) => {
      try {
        const mapped = mapSupabaseRowToOrder(r);
        if (!mapped.id || seen.has(mapped.id)) return [];
        seen.add(mapped.id);
        return [
          {
            id: mapped.id,
            orderNumber: mapped.orderNumber,
            orderType: mapped.orderType,
            tableLabel: mapped.tableLabel,
            paymentMethod: mapped.paymentMethod,
            paymentStatus: mapped.paymentStatus,
            totalPkr: mapped.totalPkr,
            status: mapped.status,
            items: mapped.items,
            deliveryAddress: mapped.deliveryAddress,
            riderId: mapped.riderId,
            riderName: mapped.riderName,
            createdAt: mapped.createdAt,
            updatedAt: mapped.updatedAt,
            dispatchedAt: mapped.dispatchedAt,
            deliveredAt: mapped.deliveredAt,
            completedAt: mapped.completedAt,
          },
        ];
      } catch {
        return [];
      }
    });

    res.json({ok: true, count: orders.length, orders});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed loading customer orders.'});
  }
});

// Guest/Device Batch Order Status Refresh (strictly by explicit known order refs; no PII list leak)
app.post('/api/customer/track-batch', async (req: Request, res: Response) => {
  try {
    const rawRefs = (req.body as {refs?: unknown} | undefined)?.refs;
    if (!Array.isArray(rawRefs) || rawRefs.length === 0) {
      res.json({ok: true, orders: []});
      return;
    }
    const refs = Array.from(
      new Set(
        rawRefs
          .map((r) => String(r || '').trim())
          .filter((r) => r.length >= 4 && r.length <= 80 && /^[a-zA-Z0-9_-]+$/.test(r)),
      ),
    ).slice(0, 30);
    if (refs.length === 0) {
      res.json({ok: true, orders: []});
      return;
    }
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'orders');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }
    const uuidRefs = refs.filter((r) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r),
    );
    const numRefs = refs.filter((r) => !uuidRefs.includes(r));

    const results: Record<string, unknown>[] = [];
    if (uuidRefs.length > 0) {
      const r1 = await admin.from('orders').select('id, order_number, status, payment_status, total_amount, rider_id, rider_name, dispatched_at, delivered_at, completed_at, updated_at, created_at').in('id', uuidRefs);
      if (!r1.error && Array.isArray(r1.data)) results.push(...(r1.data as Record<string, unknown>[]));
    }
    if (numRefs.length > 0) {
      const r2 = await admin.from('orders').select('id, order_number, status, payment_status, total_amount, rider_id, rider_name, dispatched_at, delivered_at, completed_at, updated_at, created_at').in('order_number', numRefs);
      if (!r2.error && Array.isArray(r2.data)) results.push(...(r2.data as Record<string, unknown>[]));
    }

    const seen = new Set<string>();
    const orders = results.flatMap((row) => {
      const id = String(row.id || '');
      const orderNumber = String(row.order_number || '');
      const key = id || orderNumber;
      if (!key || seen.has(key)) return [];
      seen.add(key);
      return [
        {
          id,
          orderNumber,
          status: String(row.status || 'pending'),
          paymentStatus: String(row.payment_status || 'unpaid'),
          totalPkr: Number(row.total_amount ?? 0),
          riderId: row.rider_id ? String(row.rider_id) : undefined,
          riderName: row.rider_name ? String(row.rider_name) : undefined,
          dispatchedAt: row.dispatched_at ? String(row.dispatched_at) : undefined,
          deliveredAt: row.delivered_at ? String(row.delivered_at) : undefined,
          completedAt: row.completed_at ? String(row.completed_at) : undefined,
          updatedAt: row.updated_at ? String(row.updated_at) : undefined,
        },
      ];
    });
    res.json({ok: true, count: orders.length, orders});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed refreshing order statuses.'});
  }
});

// Staff/Owner Tables Proxy (bypasses anon 42501 securely via Firebase ID token)
app.get('/api/ops/tables', verifyStaffForSupabaseOrders, async (_req: Request, res: Response) => {
  try {
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'restaurant_tables');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }
    const primary = await admin.from('restaurant_tables').select('*');
    if (!primary.error && Array.isArray(primary.data) && primary.data.length > 0) {
      const tables = primary.data
        .map((r) => mapSupabaseRowToTable(r as Record<string, unknown>))
        .sort((a, b) => {
          const na = Number.parseInt(String(a.number), 10);
          const nb = Number.parseInt(String(b.number), 10);
          if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
          return String(a.number).localeCompare(String(b.number));
        });
      res.json({ok: true, source: 'restaurant_tables', count: tables.length, tables});
      return;
    }
    const fallback = await admin.from('dining_tables').select('*').order('table_number', {ascending: true});
    if (!fallback.error && Array.isArray(fallback.data)) {
      const tables = fallback.data.map((r) => mapSupabaseRowToTable(r as Record<string, unknown>));
      res.json({ok: true, source: 'dining_tables', count: tables.length, tables});
      return;
    }
    if (primary.error) {
      const diag = buildServerPermissionDiagnostic(primary.error.code, 'restaurant_tables');
      res.status(500).json({error: primary.error.message, code: primary.error.code, secretKeyKind: diag.secretKeyKind, hint: diag.hint});
      return;
    }
    res.json({ok: true, source: 'restaurant_tables', count: 0, tables: []});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed loading tables.'});
  }
});

// Rider / Staff Assignments Proxy (riders see ONLY their own profile & assigned deliveries)
app.get('/api/ops/rider-assignments', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'rider_assignments');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }
    const isAdminOrDispatch =
      verifiedUser.isOwner || ['owner', 'manager', 'counter', 'cashier'].includes(verifiedUser.role);

    if (isAdminOrDispatch) {
      const [ridersRes, assignRes] = await Promise.all([
        admin.from('riders').select('*').order('name', {ascending: true}),
        admin.from('rider_assignments').select('*').order('assigned_at', {ascending: false}).limit(250),
      ]);
      const riders = !ridersRes.error && Array.isArray(ridersRes.data)
        ? ridersRes.data.map((r) => mapSupabaseRowToRider(r as Record<string, unknown>))
        : [];
      const assignments = !assignRes.error && Array.isArray(assignRes.data)
        ? assignRes.data.map((r) => mapSupabaseRowToRiderAssignment(r as Record<string, unknown>))
        : [];
      res.json({ok: true, riders, assignments});
      return;
    }

    // Scoped strictly to signed-in rider
    const qUid = `"${verifiedUser.localId.replace(/"/g, '""')}"`;
    const qEmail = `"${verifiedUser.email.replace(/"/g, '""')}"`;
    const riderRes = await admin
      .from('riders')
      .select('*')
      .or(`user_id.eq.${qUid},email.eq.${qEmail}`)
      .maybeSingle();

    if (riderRes.error) {
      res.status(500).json({error: riderRes.error.message, code: riderRes.error.code});
      return;
    }
    if (!riderRes.data) {
      res.json({ok: true, rider: null, assignments: []});
      return;
    }
    const rawRider = riderRes.data as Record<string, unknown>;
    const rider = mapSupabaseRowToRider(rawRider);
    const riderUuid = String(rawRider.id || rider.id);
    const assignRes = await admin
      .from('rider_assignments')
      .select('*')
      .eq('rider_id', riderUuid)
      .order('assigned_at', {ascending: false})
      .limit(100);
    if (assignRes.error) {
      res.status(500).json({error: assignRes.error.message, code: assignRes.error.code});
      return;
    }
    const assignments = Array.isArray(assignRes.data)
      ? assignRes.data.map((r) => mapSupabaseRowToRiderAssignment(r as Record<string, unknown>))
      : [];
    res.json({ok: true, rider, assignments});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed loading rider assignments.'});
  }
});

// Authenticated Rider Assignment (prevents double-assign unless allowReassign=true; syncs orders + rider_assignments)
app.post('/api/ops/rider-assign', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    if (!verifiedUser.isOwner && !['owner', 'manager', 'counter', 'cashier'].includes(verifiedUser.role)) {
      res.status(403).json({error: 'Only Owner, Manager, Counter, or Cashier can assign riders.'});
      return;
    }
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'rider_assignments');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }
    const body = (req.body || {}) as {
      orderId?: string;
      riderId?: string;
      allowReassign?: boolean;
    };
    const rawOrderId = String(body.orderId || '').trim();
    const rawRiderId = String(body.riderId || '').trim();
    if (!rawOrderId || !rawRiderId) {
      res.status(400).json({error: 'orderId and riderId are required.'});
      return;
    }

    const isUuidLike = (v: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

    // Resolve order
    const orderQuery = isUuidLike(rawOrderId)
      ? admin.from('orders').select('*').eq('id', rawOrderId).maybeSingle()
      : admin.from('orders').select('*').eq('order_number', rawOrderId).maybeSingle();
    const {data: orderRow, error: orderErr} = await orderQuery;
    if (orderErr || !orderRow) {
      res.status(404).json({error: orderErr?.message || 'Order not found in Supabase.'});
      return;
    }
    const orderRec = orderRow as Record<string, unknown>;
    const orderUuid = String(orderRec.id);
    const existingRiderId = orderRec.rider_id ? String(orderRec.rider_id) : '';

    // Resolve rider
    const riderQuery = isUuidLike(rawRiderId)
      ? admin.from('riders').select('*').eq('id', rawRiderId).maybeSingle()
      : admin.from('riders').select('*').eq('external_id', rawRiderId).maybeSingle();
    const {data: riderRow, error: riderErr} = await riderQuery;
    if (riderErr || !riderRow) {
      res.status(404).json({error: riderErr?.message || 'Rider not found in Supabase.'});
      return;
    }
    const riderRec = riderRow as Record<string, unknown>;
    const riderUuid = String(riderRec.id);

    if (existingRiderId && existingRiderId !== riderUuid && !body.allowReassign) {
      res.status(409).json({
        error: `Order is already assigned to another rider. Confirm reassignment to switch riders.`,
        code: 'ALREADY_ASSIGNED',
      });
      return;
    }

    const triggerRiderPush = (assignedOrderId: string, assignedRiderId: string) => {
      const orderNum = String(orderRec.order_number || assignedOrderId);
      const riderExtId = riderRec.external_id ? String(riderRec.external_id) : assignedRiderId;
      const riderEmail = riderRec.email ? String(riderRec.email).trim().toLowerCase() : null;
      const pushEventId = `push_${assignedOrderId}_r${Number(orderRec.order_revision || 1)}_${riderExtId}`;
      const fcmPayload = buildRiderPushPayload({
        eventId: pushEventId,
        orderId: assignedOrderId,
        orderNumber: orderNum,
      });
      void dispatchPushNotification({
        admin,
        eventId: pushEventId,
        portal: 'rider',
        riderId: riderExtId,
        riderEmail,
        orderId: assignedOrderId,
        orderNumber: orderNum,
        orderSource: 'rider_assignment',
        fcmPayload,
        fcmPushConfigured: isFcmPushConfigured(),
        sendTransport: createFcmSendTransport(),
        verifyUserStillAuthorized: verifyUserStillAuthorizedForPush,
      }).catch(() => {});
    };

    // Prefer atomic RPC when available
    const rpcRes = await admin.rpc('rpc_assign_rider_atomic', {
      p_order_id: orderUuid,
      p_rider_id: riderUuid,
    });
    if (!rpcRes.error) {
      const rpcData = (rpcRes.data || {}) as Record<string, unknown>;
      const assignedOrderId = String(rpcData.order_id || orderUuid);
      const assignedRiderId = String(rpcData.rider_id || riderUuid);
      triggerRiderPush(assignedOrderId, assignedRiderId);
      res.json({
        ok: true,
        source: 'rpc_assign_rider_atomic',
        assignmentId: String(rpcData.assignment_id || ''),
        orderId: assignedOrderId,
        riderId: assignedRiderId,
      });
      return;
    }

    // Fallback synchronized write on rider_assignments + orders
    const nowIso = new Date().toISOString();
    const riderName = String(riderRec.name || 'Rider');
    const orderNum = String(orderRec.order_number || orderUuid);
    const totalPkr = Number(orderRec.total_amount ?? orderRec.total_pkr ?? 0);
    const payMethod = String(orderRec.payment_method || 'Cash');
    const payStatus = String(orderRec.payment_status || 'unpaid').toLowerCase();
    const isCod = payStatus !== 'paid' && (payMethod.toLowerCase().includes('cash') || payMethod.toLowerCase().includes('cod'));

    const existingAssign = await admin
      .from('rider_assignments')
      .select('id')
      .eq('order_id', orderUuid)
      .maybeSingle();

    let assignmentId = '';
    if (!existingAssign.error && existingAssign.data) {
      assignmentId = String((existingAssign.data as {id: string}).id);
      await admin
        .from('rider_assignments')
        .update({
          rider_id: riderUuid,
          status: 'assigned',
          assigned_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', assignmentId);
    } else {
      const ins = await admin
        .from('rider_assignments')
        .insert({
          order_id: orderUuid,
          order_number: orderNum,
          rider_id: riderUuid,
          status: 'assigned',
          customer_name: orderRec.customer_name ?? null,
          customer_phone: orderRec.customer_phone ?? null,
          delivery_address: orderRec.customer_address ?? orderRec.delivery_address ?? null,
          total_pkr: totalPkr,
          payment_method: payMethod,
          is_cod: isCod,
          cash_handover_status: isCod ? 'pending' : 'not_applicable',
          assigned_at: nowIso,
          updated_at: nowIso,
        })
        .select('id')
        .maybeSingle();
      if (ins.error) {
        res.status(500).json({error: ins.error.message, code: ins.error.code});
        return;
      }
      assignmentId = String((ins.data as {id?: string} | null)?.id || '');
    }

    const orderStatus = String(orderRec.status || '').toLowerCase();
    const nextOrderStatus =
      orderStatus === 'delivered' || orderStatus === 'completed' ? orderStatus : 'dispatched';
    const orderUpd = await admin
      .from('orders')
      .update({
        status: nextOrderStatus,
        rider_id: riderUuid,
        rider_name: riderName,
        dispatched_at: orderRec.dispatched_at || nowIso,
        dispatched_by: verifiedUser.email,
        updated_at: nowIso,
      })
      .eq('id', orderUuid);

    if (orderUpd.error) {
      res.status(500).json({error: orderUpd.error.message, code: orderUpd.error.code});
      return;
    }

    triggerRiderPush(orderUuid, riderUuid);
    res.json({
      ok: true,
      source: 'synchronized_fallback',
      assignmentId,
      orderId: orderUuid,
      riderId: riderUuid,
    });
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed assigning rider.'});
  }
});

// Authenticated Rider Delivery Status Sync (updates BOTH public.rider_assignments AND public.orders)
app.post('/api/ops/rider-status', verifyStaffForSupabaseOrders, async (req: Request, res: Response) => {
  try {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'rider_assignments');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }
    const body = (req.body || {}) as {
      assignmentId?: string;
      orderId?: string;
      nextStatus?: string;
      collectedCashPkr?: number;
      cashHandoverStatus?: string;
      failureReason?: string;
      declineReason?: string;
      isCod?: boolean;
    };
    const assignmentId = String(body.assignmentId || '').trim();
    const nextStatus = String(body.nextStatus || '').trim();
    const allowedStatuses = new Set([
      'assigned',
      'accepted',
      'arrived_restaurant',
      'picked_up',
      'arrived_customer',
      'delivered',
      'failed',
      'declined',
    ]);
    if (!assignmentId || !allowedStatuses.has(nextStatus)) {
      res.status(400).json({error: 'Valid assignmentId and nextStatus are required.'});
      return;
    }

    const isUuidLike = (v: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
    const col = isUuidLike(assignmentId) ? 'id' : 'external_id';

    const {data: existingAssign, error: lookupErr} = await admin
      .from('rider_assignments')
      .select('*')
      .eq(col, assignmentId)
      .maybeSingle();

    if (lookupErr || !existingAssign) {
      res.status(404).json({error: lookupErr?.message || 'Rider assignment not found.'});
      return;
    }
    const assignRec = existingAssign as Record<string, unknown>;

    // Authorization check: riders can ONLY update their own assignment
    const isAdminOrDispatch =
      verifiedUser.isOwner || ['owner', 'manager', 'counter', 'cashier'].includes(verifiedUser.role);
    if (!isAdminOrDispatch) {
      const qUid = `"${verifiedUser.localId.replace(/"/g, '""')}"`;
      const qEmail = `"${verifiedUser.email.replace(/"/g, '""')}"`;
      const {data: myRider} = await admin
        .from('riders')
        .select('id')
        .or(`user_id.eq.${qUid},email.eq.${qEmail}`)
        .maybeSingle();
      if (!myRider || String((myRider as {id: string}).id) !== String(assignRec.rider_id)) {
        res.status(403).json({error: 'You can only update your own assigned deliveries.'});
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const assignPatch: Record<string, unknown> = {
      status: nextStatus,
      updated_at: nowIso,
    };
    if (nextStatus === 'accepted') assignPatch.accepted_at = nowIso;
    if (nextStatus === 'arrived_restaurant') assignPatch.arrived_restaurant_at = nowIso;
    if (nextStatus === 'picked_up') assignPatch.picked_up_at = nowIso;
    if (nextStatus === 'arrived_customer') assignPatch.arrived_customer_at = nowIso;
    if (nextStatus === 'delivered') assignPatch.delivered_at = nowIso;
    if (nextStatus === 'failed') {
      assignPatch.failed_at = nowIso;
      if (body.failureReason) assignPatch.failure_reason = String(body.failureReason).slice(0, 300);
    }
    if (nextStatus === 'declined') {
      assignPatch.declined_at = nowIso;
      if (body.declineReason) assignPatch.decline_reason = String(body.declineReason).slice(0, 300);
    }
    if (body.collectedCashPkr != null && Number.isFinite(Number(body.collectedCashPkr))) {
      assignPatch.collected_cash_pkr = Math.max(0, Math.round(Number(body.collectedCashPkr)));
      assignPatch.cash_collected_at = nowIso;
    }
    if (body.cashHandoverStatus) {
      assignPatch.cash_handover_status = String(body.cashHandoverStatus);
    }

    const updAssign = await admin
      .from('rider_assignments')
      .update(assignPatch)
      .eq('id', String(assignRec.id));
    if (updAssign.error) {
      res.status(500).json({error: updAssign.error.message, code: updAssign.error.code});
      return;
    }

    // Synchronize canonical public.orders row so Counter, Admin & Customer Website update together
    const targetOrderId = String(body.orderId || assignRec.order_id || '').trim();
    if (targetOrderId) {
      const orderPatch: Record<string, unknown> = {updated_at: nowIso};
      if (nextStatus === 'picked_up' || nextStatus === 'arrived_customer') {
        orderPatch.status = 'dispatched';
        orderPatch.dispatched_at = nowIso;
      } else if (nextStatus === 'delivered') {
        const isCod = body.isCod ?? Boolean(assignRec.is_cod);
        orderPatch.status = isCod ? 'delivered' : 'completed';
        orderPatch.delivered_at = nowIso;
        if (!isCod) orderPatch.completed_at = nowIso;
      } else if (nextStatus === 'failed' || nextStatus === 'declined') {
        orderPatch.status = 'ready';
        orderPatch.rider_id = null;
        orderPatch.rider_name = null;
      }
      if (Object.keys(orderPatch).length > 1) {
        const orderCol = isUuidLike(targetOrderId) ? 'id' : 'order_number';
        await admin.from('orders').update(orderPatch).eq(orderCol, targetOrderId);
      }
    }

    res.json({ok: true, assignmentId: String(assignRec.id), orderId: targetOrderId, status: nextStatus});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed updating rider status.'});
  }
});

// ============================================================================
// OWNER-ONLY FINANCIAL RECORDS & ADMIN SOFT-DELETE + OFFLINE SYNC BATCH ROUTES
// ============================================================================

app.get(
  '/api/admin/financials/summary',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
    if (!verifiedUser || !verifiedUser.isOwner || verifiedUser.role !== 'owner') {
      res.status(403).json({
        error: 'Forbidden: Financial records and revenue ledgers are strictly restricted to the verified Owner/Admin.',
      });
      return;
    }
    try {
      const admin = getSupabaseServerAdminClient();
      if (!admin) {
        const diag = buildServerPermissionDiagnostic(null, 'payments');
        res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
        return;
      }
      const [ordersRes, paymentsRes, expensesRes, cashSessionsRes] = await Promise.all([
        admin.from('orders').select('id, status, payment_status, total_pkr, paid_pkr, deleted_at').limit(1000),
        admin.from('payments').select('id, amount_pkr, method, created_at').limit(1000),
        admin.from('expenses').select('id, amount_pkr, category, created_at').limit(500),
        admin.from('cash_sessions').select('id, status, opening_float_pkr, closing_cash_pkr, opened_at').limit(100),
      ]);
      const validOrders = (Array.isArray(ordersRes.data) ? ordersRes.data : []).filter(
        (o) => !o.deleted_at && String(o.status || '').toLowerCase() !== 'cancelled',
      );
      const totalRevenuePkr = validOrders.reduce((sum, o) => sum + Number(o.total_pkr || 0), 0);
      const totalCollectedPkr = (Array.isArray(paymentsRes.data) ? paymentsRes.data : []).reduce(
        (sum, p) => sum + Number(p.amount_pkr || 0),
        0,
      );
      const totalExpensesPkr = (Array.isArray(expensesRes.data) ? expensesRes.data : []).reduce(
        (sum, e) => sum + Number(e.amount_pkr || 0),
        0,
      );
      res.json({
        ok: true,
        orderCount: validOrders.length,
        totalRevenuePkr,
        totalCollectedPkr,
        totalExpensesPkr,
        openCashSessions: (Array.isArray(cashSessionsRes.data) ? cashSessionsRes.data : []).filter(
          (c) => String(c.status || '').toLowerCase() === 'open',
        ).length,
      });
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed loading financial summary.'});
    }
  },
);

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuidLike(value: string): boolean {
  return UUID_LIKE_RE.test(value);
}

app.post(
  '/api/ops/orders/soft-delete',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
    if (!verifiedUser || !verifiedUser.isOwner || verifiedUser.role !== 'owner') {
      res.status(403).json({
        error: 'Forbidden: Only the verified Owner/Super Admin may archive/delete orders.',
      });
      return;
    }

    const body = (req.body || {}) as {orderId?: string; reason?: string};
    const orderId = String(body.orderId || '').trim();
    const reason = String(body.reason || '').trim().slice(0, 400);
    if (!orderId) {
      res.status(400).json({error: 'orderId is required.'});
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({error: 'A deletion/archive reason (at least 3 characters) is required.'});
      return;
    }

    try {
      const admin = getSupabaseServerAdminClient();
      if (!admin) {
        const diag = buildServerPermissionDiagnostic(null, 'orders');
        res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
        return;
      }

      const lookupCol = isUuidLike(orderId) ? 'id' : 'external_id';
      let orderRowRes = await admin.from('orders').select('*').eq(lookupCol, orderId).maybeSingle();
      if (!orderRowRes.data && !isUuidLike(orderId)) {
        orderRowRes = await admin.from('orders').select('*').eq('order_number', orderId).maybeSingle();
      }
      const orderRec = orderRowRes.data as Record<string, unknown> | null;
      if (!orderRec) {
        res.status(404).json({error: 'Order not found.'});
        return;
      }

      const payStatus = String(orderRec.payment_status || '').toLowerCase();
      const ordStatus = String(orderRec.status || '').toLowerCase();
      const paidPkr = Number(orderRec.paid_pkr || 0);
      if (payStatus === 'paid' || ordStatus === 'completed' || paidPkr > 0) {
        res.status(409).json({
          error:
            'Financial record protection: paid or completed orders cannot be deleted. Use audited cancel/refund override instead.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const targetUuid = String(orderRec.id);
      const rpcRes = await admin.rpc('rpc_soft_delete_order', {
        p_order_id: targetUuid,
        p_reason: reason,
      });

      if (rpcRes.error) {
        // Fallback update if rpc_soft_delete_order was not yet refreshed with service_role support
        const existingMeta =
          orderRec.metadata && typeof orderRec.metadata === 'object'
            ? (orderRec.metadata as Record<string, unknown>)
            : {};
        const fallbackPatch: Record<string, unknown> = {
          deleted_at: nowIso,
          deleted_by: verifiedUser.email,
          delete_reason: reason,
          updated_by: verifiedUser.email,
          updated_at: nowIso,
          metadata: {
            ...existingMeta,
            deletedAt: nowIso,
            deletedBy: verifiedUser.email,
            deleteReason: reason,
          },
        };
        const updRes = await admin.from('orders').update(fallbackPatch).eq('id', targetUuid);
        if (updRes.error) {
          res.status(500).json({error: updRes.error.message, code: updRes.error.code});
          return;
        }
      } else {
        // Ensure deleted_by stores the verified Firebase owner email (not generic service_role)
        await admin
          .from('orders')
          .update({deleted_by: verifiedUser.email, delete_reason: reason, updated_by: verifiedUser.email})
          .eq('id', targetUuid);
      }

      // Release linked dining table if this order was still occupying it
      if (orderRec.table_id) {
        await admin
          .from('restaurant_tables')
          .update({status: 'free', active_order_id: null, guest_count: 0, updated_at: nowIso})
          .eq('id', String(orderRec.table_id))
          .eq('active_order_id', targetUuid);
      }

      // Best-effort audit record
      await admin.from('audit_logs').insert({
        actor_id: verifiedUser.localId,
        actor_email: verifiedUser.email,
        action: 'order_soft_deleted',
        entity_type: 'order',
        entity_id: targetUuid,
        details: {
          order_number: orderRec.order_number,
          previous_status: orderRec.status,
          delete_reason: reason,
        },
        created_at: nowIso,
      });

      res.json({
        ok: true,
        orderId: targetUuid,
        deletedAt: nowIso,
        deletedBy: verifiedUser.email,
        deleteReason: reason,
      });
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed archiving order.'});
    }
  },
);

// Server-Authorized Order Stage Transition Proxy (Counter, Kitchen, Manager, Owner, Assigned Rider)
// Verifies Firebase ID token + authoritative DB staff role/permissions server-side before
// executing public.rpc_transition_order_stage via SUPABASE_SECRET_KEY (service_role).
app.post(
  '/api/ops/orders/transition-stage',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
    if (!verifiedUser) {
      res.status(401).json({error: 'Authentication required.'});
      return;
    }

    const body = (req.body || {}) as {
      orderId?: string;
      nextStatus?: string;
      targetStage?: string;
      expectedRevision?: number;
      note?: string;
    };

    const orderId = String(body.orderId || '').trim();
    const rawNextStatus = String(body.nextStatus || body.targetStage || '').trim();
    const note = body.note ? String(body.note).trim().slice(0, 400) : null;
    const expectedRevision =
      typeof body.expectedRevision === 'number' && Number.isFinite(body.expectedRevision)
        ? Math.floor(body.expectedRevision)
        : null;

    if (!orderId) {
      res.status(400).json({error: 'orderId is required.'});
      return;
    }
    if (!rawNextStatus || !normalizeOrderStatus(rawNextStatus)) {
      res.status(400).json({error: `Unsupported target order status "${rawNextStatus}".`});
      return;
    }

    try {
      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (!admin) {
        const diag = buildServerPermissionDiagnostic(null, 'orders');
        res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
        return;
      }

      // 1. Validate order exists authoritatively in Supabase
      const lookupCol = isUuidLike(orderId) ? 'id' : 'external_id';
      let orderRowRes = await admin.from('orders').select('*').eq(lookupCol, orderId).maybeSingle();
      if (!orderRowRes.data && !isUuidLike(orderId)) {
        orderRowRes = await admin.from('orders').select('*').eq('order_number', orderId).maybeSingle();
      }
      if (orderRowRes.error && !orderRowRes.data) {
        const diag = buildServerPermissionDiagnostic(orderRowRes.error.code, 'orders');
        res.status(500).json({
          error: orderRowRes.error.message,
          code: orderRowRes.error.code,
          hint: diag.hint,
        });
        return;
      }
      const orderRec = orderRowRes.data as Record<string, unknown> | null;
      if (!orderRec) {
        res.status(404).json({error: `Order ${orderId} not found.`, notFound: true});
        return;
      }

      const targetUuid = String(orderRec.id);
      const orderNumber = String(orderRec.order_number || orderRec.external_id || targetUuid);
      const serverRevision = Math.max(1, Number(orderRec.order_revision ?? orderRec.revision ?? 1));

      // 2. If caller is a rider-only account, verify they are actually assigned to this order
      let isAssignedRider = false;
      const actorRoles = verifiedUser.roles?.length ? verifiedUser.roles : [verifiedUser.role];
      const isRiderOnlyCaller =
        !verifiedUser.isOwner &&
        actorRoles.includes('rider') &&
        !actorRoles.some((r) => ['owner', 'manager', 'counter', 'cashier', 'kitchen'].includes(r));

      if (isRiderOnlyCaller) {
        const orderRiderId = String(orderRec.rider_id || '').trim();
        const orderRiderExtId = String(orderRec.rider_external_id || '').trim();
        const {data: riderProfile} = await admin
          .from('riders')
          .select('id, external_id, email, status')
          .ilike('email', verifiedUser.email)
          .maybeSingle();

        const riderRec = riderProfile as Record<string, unknown> | null;
        if (riderRec && String(riderRec.status || '').toLowerCase() === 'approved') {
          const rid = String(riderRec.id || '');
          const rext = String(riderRec.external_id || '');
          if (
            (rid && (orderRiderId === rid || orderRiderExtId === rid)) ||
            (rext && (orderRiderId === rext || orderRiderExtId === rext))
          ) {
            isAssignedRider = true;
          } else {
            const {data: assignRow} = await admin
              .from('rider_assignments')
              .select('id, status')
              .eq('order_id', targetUuid)
              .eq('rider_id', rid)
              .maybeSingle();
            if (assignRow && !['declined', 'cancelled'].includes(String((assignRow as Record<string, unknown>).status || '').toLowerCase())) {
              isAssignedRider = true;
            }
          }
        }
      }

      // 3. Server-side RBAC + Workflow + Duplicate Acceptance + Revision Authorization
      const snapshot: ServerTransitionOrderSnapshot = {
        id: targetUuid,
        orderNumber,
        status: String(orderRec.status || 'pending'),
        orderType: String(orderRec.order_type || 'takeaway'),
        paymentMethod: (orderRec.payment_method as string | null) ?? null,
        paymentStatus: (orderRec.payment_status as string | null) ?? null,
        codCollectionStatus: (orderRec.cod_collection_status as string | null) ?? null,
        paidPkr: Number(orderRec.paid_pkr || 0),
        totalPkr: Number(orderRec.total_pkr ?? orderRec.total_amount ?? 0),
        operationalState: (orderRec.operational_state as string | null) ?? null,
        deletedAt: (orderRec.deleted_at as string | null) ?? null,
        bumpedIncomplete: Boolean(orderRec.bumped_incomplete),
        orderRevision: serverRevision,
        riderId: (orderRec.rider_id as string | null) ?? null,
      };

      const decision = authorizeOrderStageTransition({
        actor: {
          localId: verifiedUser.localId,
          email: verifiedUser.email,
          isOwner: verifiedUser.isOwner,
          role: verifiedUser.role,
          roles: verifiedUser.roles,
          permissions: verifiedUser.permissions,
        },
        order: snapshot,
        nextStatusRaw: rawNextStatus,
        expectedRevision,
        isAssignedRider,
      });

      if (!decision.allowed || !decision.toStatus) {
        res.status(decision.httpStatus).json({
          ok: false,
          error: decision.reason || 'Unauthorized to transition order stage.',
          alreadyHandled: Boolean(decision.alreadyHandled),
          conflict: Boolean(decision.conflict),
          fromStatus: decision.fromStatus,
          serverRevision,
        });
        return;
      }

      const nextStatus = decision.toStatus;
      const nextOpState = decision.operationalState || operationalStateForOrderStatus(nextStatus);
      const nowIso = new Date().toISOString();
      const nextRevision = serverRevision + 1;
      const auditNote =
        note || `Transitioned ${decision.fromStatus} -> ${nextStatus} by ${verifiedUser.email} (${verifiedUser.role})`;

      // 4. Execute privileged Supabase RPC via service_role (SUPABASE_SECRET_KEY)
      let viaRpc = false;
      let finalRevision = nextRevision;
      const rpcRes = await admin.rpc('rpc_transition_order_stage', {
        p_order_id: targetUuid,
        p_next_status: nextStatus,
        p_note: auditNote,
      });

      if (!rpcRes.error) {
        viaRpc = true;
        const rpcData = (rpcRes.data || {}) as Record<string, unknown>;
        if (typeof rpcData.order_revision === 'number' && Number.isFinite(rpcData.order_revision)) {
          finalRevision = rpcData.order_revision;
        }
        // Stamp authoritative Firebase staff email onto attribution columns (best-effort)
        const attrPatch: Record<string, unknown> = {};
        if ('updated_by' in orderRec) attrPatch.updated_by = verifiedUser.email;
        if ((nextStatus === 'accepted' || nextStatus === 'preparing') && 'accepted_by' in orderRec && !orderRec.accepted_by) {
          attrPatch.accepted_by = verifiedUser.email;
        }
        if (nextStatus === 'ready' && 'ready_by' in orderRec) {
          attrPatch.ready_by = verifiedUser.email;
        }
        if (nextStatus === 'completed' && 'completed_by' in orderRec) {
          attrPatch.completed_by = verifiedUser.email;
        }
        if (Object.keys(attrPatch).length > 0) {
          await admin.from('orders').update(attrPatch).eq('id', targetUuid);
        }
      } else {
        const rpcErrMsg = String(rpcRes.error.message || '');
        // Surface real DB conflict/duplicate errors directly instead of masking them
        if (/conflict|already|archived|cannot transition|not found/i.test(rpcErrMsg)) {
          res.status(409).json({
            ok: false,
            error: rpcErrMsg,
            alreadyHandled: /already/i.test(rpcErrMsg),
            conflict: /conflict/i.test(rpcErrMsg),
          });
          return;
        }

        // Optimistically-locked atomic service_role fallback when live DB RPC hasn't yet been upgraded to 011/012
        const rawCurrentStatus = String(orderRec.status || '');
        const patch: Record<string, unknown> = {
          status: nextStatus,
          updated_at: nowIso,
        };
        if ('operational_state' in orderRec) patch.operational_state = nextOpState;
        if ('updated_by' in orderRec) patch.updated_by = verifiedUser.email;
        if ('order_revision' in orderRec) patch.order_revision = nextRevision;
        if (nextStatus === 'accepted' || nextStatus === 'preparing') {
          if ('accepted_at' in orderRec && !orderRec.accepted_at) patch.accepted_at = nowIso;
          if ('accepted_by' in orderRec && !orderRec.accepted_by) patch.accepted_by = verifiedUser.email;
        }
        if (nextStatus === 'preparing' && 'preparation_started_at' in orderRec && !orderRec.preparation_started_at) {
          patch.preparation_started_at = nowIso;
        }
        if (nextStatus === 'ready') {
          if ('ready_at' in orderRec && !orderRec.ready_at) patch.ready_at = nowIso;
          if ('ready_by' in orderRec) patch.ready_by = verifiedUser.email;
        }
        if (nextStatus === 'dispatched' && 'dispatched_at' in orderRec && !orderRec.dispatched_at) {
          patch.dispatched_at = nowIso;
        }
        if (nextStatus === 'delivered' && 'delivered_at' in orderRec && !orderRec.delivered_at) {
          patch.delivered_at = nowIso;
        }
        if (nextStatus === 'completed') {
          if ('completed_at' in orderRec && !orderRec.completed_at) patch.completed_at = nowIso;
          if ('completed_by' in orderRec) patch.completed_by = verifiedUser.email;
        }
        if (nextStatus === 'cancelled' && note && 'cancel_reason' in orderRec) {
          patch.cancel_reason = note;
        }

        // Atomic compare-and-swap on status (and order_revision if present) to prevent duplicate concurrent acceptance
        let updateQuery = admin
          .from('orders')
          .update(patch)
          .eq('id', targetUuid)
          .eq('status', rawCurrentStatus);
        if ('order_revision' in orderRec && orderRec.order_revision != null) {
          updateQuery = updateQuery.eq('order_revision', Number(orderRec.order_revision));
        }

        const updRes = await updateQuery.select('id, status, order_revision').maybeSingle();
        if (updRes.error) {
          res.status(500).json({error: updRes.error.message, code: updRes.error.code});
          return;
        }
        if (!updRes.data) {
          res.status(409).json({
            ok: false,
            conflict: true,
            alreadyHandled: true,
            error: `Order #${orderNumber} was already updated concurrently. Refreshing latest status.`,
          });
          return;
        }

        // Sync public_order_tracking (best-effort)
        const trackPatch: Record<string, unknown> = {status: nextStatus, updated_at: nowIso};
        if (nextStatus === 'preparing') trackPatch.preparation_started_at = nowIso;
        if (nextStatus === 'ready') trackPatch.ready_at = nowIso;
        if (nextStatus === 'completed') trackPatch.completed_at = nowIso;
        await admin.from('public_order_tracking').update(trackPatch).eq('order_id', targetUuid);

        // Release linked table on completion/cancellation (supports both restaurant_tables and dining_tables)
        if (nextStatus === 'completed' || nextStatus === 'cancelled') {
          await admin
            .from('restaurant_tables')
            .update({status: 'free', active_order_id: null, guest_count: 0, updated_at: nowIso})
            .eq('active_order_id', targetUuid);
          if (orderRec.table_id) {
            await admin
              .from('dining_tables')
              .update({status: 'free', active_order_id: null, active_order_external_id: null, guest_count: 0, updated_at: nowIso})
              .eq('id', String(orderRec.table_id))
              .eq('active_order_id', targetUuid);
          }
        }
      }

      // 5. Write authoritative audit_logs event (best-effort; never breaks committed transition)
      await admin.from('audit_logs').insert({
        actor_id: verifiedUser.localId,
        actor_email: verifiedUser.email,
        action:
          decision.fromStatus === 'pending' && (nextStatus === 'accepted' || nextStatus === 'preparing')
            ? 'counter_order_accepted'
            : 'order_stage_transition',
        entity_type: 'order',
        entity_id: targetUuid,
        details: {
          order_number: orderNumber,
          from_status: decision.fromStatus,
          to_status: nextStatus,
          operational_state: nextOpState,
          actor_role: verifiedUser.role,
          order_revision: finalRevision,
          via_rpc: viaRpc,
          note: auditNote,
        },
        created_at: nowIso,
      });

      res.json({
        ok: true,
        orderId: targetUuid,
        orderNumber,
        fromStatus: decision.fromStatus,
        toStatus: nextStatus,
        operationalState: nextOpState,
        acceptedAt:
          nextStatus === 'accepted' || nextStatus === 'preparing'
            ? String(orderRec.accepted_at || nowIso)
            : (orderRec.accepted_at as string | null) || undefined,
        acceptedBy:
          nextStatus === 'accepted' || nextStatus === 'preparing'
            ? String(orderRec.accepted_by || verifiedUser.email)
            : (orderRec.accepted_by as string | null) || undefined,
        orderRevision: finalRevision,
        updatedAt: nowIso,
        updatedBy: verifiedUser.email,
        viaRpc,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed transitioning order stage.',
      });
    }
  },
);

// ============================================================================
// SERVER-SIDE STAFF ACCESS CONTROL & SELF-AUTHORIZATION (FIREBASE -> SUPABASE SERVICE_ROLE)
// ============================================================================
// Resolves verified Firebase Auth Google users against public.staff_access via
// server-side SUPABASE_SECRET_KEY so browser clients never hit anon RLS (42501)
// and SUPABASE_SECRET_KEY is never exposed to frontend code.

async function verifyBearerGoogleIdentity(req: Request): Promise<
  | {
      ok: true;
      localId: string;
      email: string;
      emailVerified: boolean;
      displayName?: string;
      photoUrl?: string;
      superAdminClaim: boolean | null;
      token: string;
    }
  | {ok: false; status: 401 | 403; error: string}
> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return {ok: false, status: 401, error: 'Authorization Bearer token is required.'};
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return {ok: false, status: 401, error: 'Missing Bearer token.'};
  }

  const supaCaller = await verifySupabaseBearerToken(token);
  if (supaCaller) {
    return {
      ok: true,
      localId: supaCaller.uid,
      email: normalizeStaffEmail(supaCaller.email),
      emailVerified: true,
      superAdminClaim: supaCaller.isOwner ? true : null,
      token,
    };
  }

  let localId = '';
  let email = '';
  let emailVerified = false;
  let displayName: string | undefined;
  let photoUrl: string | undefined;
  let superAdminClaim: boolean | null = null;

  if (serverAuthTestHooks?.verifyToken) {
    const mocked = await serverAuthTestHooks.verifyToken(token);
    if (!mocked) {
      return {ok: false, status: 401, error: 'Invalid or expired Firebase session.'};
    }
    localId = String(mocked.uid || '');
    email = normalizeStaffEmail(mocked.email);
    emailVerified = mocked.email_verified === true;
    superAdminClaim = typeof mocked.superAdmin === 'boolean' ? mocked.superAdmin : null;
  } else {
    let decodedFromAdmin = false;
    const adminAuth = getAdminAuthInstance();
    if (adminAuth) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        localId = decoded.uid;
        email = normalizeStaffEmail(decoded.email);
        emailVerified = decoded.email_verified === true;
        displayName = typeof decoded.name === 'string' ? decoded.name : undefined;
        photoUrl = typeof decoded.picture === 'string' ? decoded.picture : undefined;
        superAdminClaim =
          typeof (decoded as Record<string, unknown>).superAdmin === 'boolean'
            ? Boolean((decoded as Record<string, unknown>).superAdmin)
            : null;
        decodedFromAdmin = true;
      } catch {
        decodedFromAdmin = false;
      }
    }

    if (!decodedFromAdmin) {
      if (!firebaseConfig.apiKey) {
        return {ok: false, status: 401, error: 'Firebase project configuration unavailable.'};
      }
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({idToken: token}),
        },
      );
      if (!resp.ok) {
        return {ok: false, status: 401, error: 'Invalid or expired Firebase session.'};
      }
      const data = (await resp.json()) as {
        users?: {
          localId: string;
          email?: string;
          emailVerified?: boolean;
          displayName?: string;
          photoUrl?: string;
          customAttributes?: string;
        }[];
      };
      const rawUser = data.users?.[0];
      if (!rawUser) {
        return {ok: false, status: 401, error: 'Invalid or expired Firebase session.'};
      }
      localId = rawUser.localId;
      email = normalizeStaffEmail(rawUser.email);
      emailVerified = rawUser.emailVerified === true;
      displayName = rawUser.displayName || undefined;
      photoUrl = rawUser.photoUrl || undefined;
      if (typeof rawUser.customAttributes === 'string' && rawUser.customAttributes.trim()) {
        try {
          const claims = JSON.parse(rawUser.customAttributes) as Record<string, unknown>;
          if (typeof claims.superAdmin === 'boolean') superAdminClaim = claims.superAdmin;
        } catch {
          // ignore malformed customAttributes
        }
      }
    }
  }

  if (!localId || !emailVerified || !email) {
    return {ok: false, status: 403, error: 'Verified Google account required.'};
  }

  return {
    ok: true,
    localId,
    email,
    emailVerified,
    displayName,
    photoUrl,
    superAdminClaim,
    token,
  };
}

async function lookupStaffAccessRowByEmailAdmin(
  admin: NonNullable<ReturnType<typeof getSupabaseServerAdminClient>>,
  emailLower: string,
): Promise<Record<string, unknown> | null> {
  const exact = await admin.from('staff_access').select('*').eq('email', emailLower).maybeSingle();
  if (exact.data) return exact.data as Record<string, unknown>;
  const q = admin.from('staff_access').select('*');
  if (typeof (q as {ilike?: unknown}).ilike === 'function') {
    const ci = await q.ilike('email', emailLower).maybeSingle();
    if (ci.data) return ci.data as Record<string, unknown>;
  }
  return null;
}

// 1. Authenticated user self-authorization check (used by all portals on Firebase login)
app.get('/api/ops/staff-access/me', async (req: Request, res: Response) => {
  try {
    const identity = await verifyBearerGoogleIdentity(req);
    if (!identity.ok) {
      res.status(identity.status).json({error: identity.error});
      return;
    }

    const portalRaw = String(req.query.portal || '').trim().toLowerCase();
    const portal: ServerPortalKey =
      portalRaw === 'admin' ||
      portalRaw === 'counter' ||
      portalRaw === 'waiter' ||
      portalRaw === 'rider' ||
      portalRaw === 'customer'
        ? portalRaw
        : 'counter';

    const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
    const isOwner = Boolean(isOwnerStaffEmail(identity.email) && identity.superAdminClaim !== false);

    // Owner always resolves reliably even when user_id is NULL or public.profiles is empty
    if (isOwner) {
      let existingRow: Record<string, unknown> | null = null;
      if (admin) {
        existingRow = await lookupStaffAccessRowByEmailAdmin(admin, identity.email).catch(() => null);
        if (existingRow && existingRow.id) {
          const nowIso = new Date().toISOString();
          void admin
            .from('staff_access')
            .update({last_login_at: nowIso, last_activity_at: nowIso})
            .eq('id', existingRow.id);
        }
      }
      const ownerRecord = buildOwnerFallbackRecord({
        email: identity.email,
        name: identity.displayName,
        photoUrl: identity.photoUrl,
        firebaseUid: identity.localId,
        existingDbRow: existingRow,
      });
      res.json({
        ok: true,
        authorized: true,
        isOwner: true,
        firebaseUid: identity.localId,
        email: identity.email,
        roles: ownerRecord.roles,
        permissions: ownerRecord.permissions,
        record: ownerRecord,
      });
      return;
    }

    if (portal === 'customer') {
      res.json({
        ok: true,
        authorized: true,
        isOwner: false,
        firebaseUid: identity.localId,
        email: identity.email,
        roles: [],
        permissions: resolveServerEffectivePermissions(null, false),
        record: null,
      });
      return;
    }

    if (!admin) {
      res.status(503).json({
        error: 'Server operational database credentials are not configured.',
      });
      return;
    }

    let staffRecord: ServerAuthorizedStaffRecord | null = null;
    const dbRow = await lookupStaffAccessRowByEmailAdmin(admin, identity.email);
    if (dbRow) {
      staffRecord = mapDbRowToStaffRecord(dbRow);
      if (staffRecord.active && dbRow.id) {
        const nowIso = new Date().toISOString();
        void admin
          .from('staff_access')
          .update({last_login_at: nowIso, last_activity_at: nowIso})
          .eq('id', dbRow.id);
      }
    } else {
      // Fallback 1: Approved riders table
      const riderQuery = admin.from('riders').select('id, name, email, status, updated_at');
      const riderRes =
        typeof (riderQuery as {ilike?: unknown}).ilike === 'function'
          ? await riderQuery.ilike('email', identity.email).maybeSingle()
          : await riderQuery.eq('email', identity.email).maybeSingle();
      const riderRow = riderRes.data as Record<string, unknown> | null;
      if (riderRow && String(riderRow.status || '').toLowerCase() === 'approved') {
        const nowIso = new Date().toISOString();
        staffRecord = mapDbRowToStaffRecord({
          email: identity.email,
          name: riderRow.name || identity.displayName || identity.email.split('@')[0],
          role: 'rider',
          roles: ['rider'],
          status: 'active',
          active: true,
          created_at: nowIso,
          updated_at: String(riderRow.updated_at || nowIso),
        });
      } else {
        // Fallback 2: Legacy Firestore authorizedEmails when not yet synced
        const readDoc = serverAuthTestHooks?.lookupDoc ?? lookupFirestoreDocWithToken;
        const legacyDoc = await readDoc('authorizedEmails', identity.email, identity.token).catch(() => null);
        if (legacyDoc) {
          staffRecord = mapDbRowToStaffRecord({
            email: identity.email,
            name: legacyDoc.name || identity.displayName,
            role: legacyDoc.role,
            roles: legacyDoc.roles,
            status: legacyDoc.status,
            active: legacyDoc.active,
            can_manage_offers: legacyDoc.canManageOffers,
            can_release_tables: legacyDoc.canReleaseTables,
            permissions: legacyDoc.permissions,
            notes: legacyDoc.notes,
            created_by: legacyDoc.createdBy,
            created_at: legacyDoc.createdAt,
            updated_at: legacyDoc.updatedAt,
          });
        }
      }
    }

    if (!staffRecord) {
      res.json({
        ok: true,
        authorized: false,
        isOwner: false,
        firebaseUid: identity.localId,
        email: identity.email,
        roles: [],
        permissions: resolveServerEffectivePermissions(null, false),
        record: null,
        denialReason:
          portal === 'admin'
            ? 'Only the authorized restaurant owner account can open the Admin App.'
            : `Access not authorized for ${identity.email}. Ask the Restaurant Owner to enable your account in Staff Access Control.`,
      });
      return;
    }

    if (!staffRecord.active || staffRecord.status !== 'active') {
      res.json({
        ok: true,
        authorized: false,
        isOwner: false,
        firebaseUid: identity.localId,
        email: identity.email,
        roles: staffRecord.roles,
        permissions: resolveServerEffectivePermissions(null, false),
        record: staffRecord,
        denialReason:
          staffRecord.status === 'pending'
            ? 'Your staff access request is pending Owner approval.'
            : `Your staff access is currently ${staffRecord.status}. Contact the Restaurant Owner.`,
      });
      return;
    }

    const allowedForPortal = hasServerPortalAccess(staffRecord, portal, false);
    if (!allowedForPortal) {
      res.json({
        ok: true,
        authorized: false,
        isOwner: false,
        firebaseUid: identity.localId,
        email: identity.email,
        roles: staffRecord.roles,
        permissions: staffRecord.permissions,
        record: staffRecord,
        denialReason:
          portal === 'admin'
            ? 'Only the authorized restaurant owner account can open the Admin App.'
            : `Your assigned role (${staffRecord.roles.join(', ')}) does not include access to the ${portal} portal.`,
      });
      return;
    }

    res.json({
      ok: true,
      authorized: true,
      isOwner: false,
      firebaseUid: identity.localId,
      email: identity.email,
      roles: staffRecord.roles,
      permissions: staffRecord.permissions,
      record: staffRecord,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to verify staff access.',
    });
  }
});

// 2. Owner-only: List & search all staff_access records via service_role
app.get(
  '/api/ops/staff-access',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    try {
      const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
      if (!verifiedUser?.isOwner) {
        res.status(403).json({
          error: 'Only the authorized restaurant owner may view Staff Access Control records.',
        });
        return;
      }

      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (!admin) {
        res.status(503).json({error: 'SUPABASE_SECRET_KEY is not configured on the server.'});
        return;
      }

      const {data, error} = await admin
        .from('staff_access')
        .select('*')
        .order('updated_at', {ascending: false});

      if (error) {
        res.status(500).json({error: error.message || 'Unable to load staff access records.'});
        return;
      }

      const mapped = (data || []).map((row: Record<string, unknown>) => mapDbRowToStaffRecord(row));
      const hasOwnerInDb = mapped.some((r) => isOwnerStaffEmail(r.email));
      if (!hasOwnerInDb) {
        mapped.unshift(buildOwnerFallbackRecord({email: verifiedUser.email}));
      }

      const filtered = filterAndDeduplicateStaffRecords(mapped, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        role: typeof req.query.role === 'string' ? req.query.role : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });

      res.json({
        ok: true,
        count: filtered.length,
        totalCount: filterAndDeduplicateStaffRecords(mapped).length,
        staff: filtered,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load staff access records.',
      });
    }
  },
);

// 3. Owner-only: Create or update staff_access record (duplicate-safe upsert by normalized email)
app.post(
  '/api/ops/staff-access',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    try {
      const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
      if (!verifiedUser?.isOwner) {
        res.status(403).json({
          error: 'Only the authorized restaurant owner may create or modify staff access records.',
        });
        return;
      }

      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (!admin) {
        res.status(503).json({error: 'SUPABASE_SECRET_KEY is not configured on the server.'});
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const normalizedEmail = normalizeStaffEmail(body.email);
      if (!isValidStaffEmail(normalizedEmail)) {
        res.status(400).json({error: 'A valid staff email address is required.'});
        return;
      }

      const existingRow = await lookupStaffAccessRowByEmailAdmin(admin, normalizedEmail);
      const validation = buildStaffUpsertDbRow({
        email: normalizedEmail,
        name: typeof body.name === 'string' ? body.name : undefined,
        role: body.role,
        roles: body.roles,
        status: body.status,
        active: body.active,
        canManageOffers: body.canManageOffers ?? body.can_manage_offers,
        canReleaseTables: body.canReleaseTables ?? body.can_release_tables,
        permissions: body.permissions,
        photoUrl: body.photoUrl ?? body.photo_url,
        notes: body.notes,
        actorEmail: verifiedUser.email,
        existingRow,
      });

      if (!validation.ok || !validation.dbRow) {
        res.status(validation.statusCode || 400).json({error: validation.error || 'Invalid staff access payload.'});
        return;
      }

      let savedRow: Record<string, unknown> | null = null;
      const created = !existingRow;

      if (existingRow && existingRow.id) {
        const {data: updated, error: updateErr} = await admin
          .from('staff_access')
          .update(validation.dbRow)
          .eq('id', existingRow.id)
          .select('*')
          .single();
        if (updateErr) {
          res.status(500).json({error: updateErr.message || 'Unable to update staff access record.'});
          return;
        }
        savedRow = updated as Record<string, unknown>;
      } else {
        const {data: inserted, error: insertErr} = await admin
          .from('staff_access')
          .upsert(validation.dbRow, {onConflict: 'email'})
          .select('*')
          .single();
        if (insertErr) {
          res.status(500).json({error: insertErr.message || 'Unable to save staff access record.'});
          return;
        }
        savedRow = inserted as Record<string, unknown>;
      }

      const mappedRecord = mapDbRowToStaffRecord(savedRow || validation.dbRow);
      const auditAction = created
        ? 'grant'
        : existingRow?.status === 'pending' && mappedRecord.status === 'active'
          ? 'approve'
          : 'role_change';

      void admin.from('permission_audit_logs').insert({
        external_id: `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: auditAction,
        target_email: mappedRecord.email,
        target_name: mappedRecord.name,
        previous_role: existingRow ? String(existingRow.role || '') : null,
        new_role: mappedRecord.roles.join('+'),
        previous_status: existingRow ? String(existingRow.status || '') : null,
        new_status: mappedRecord.status,
        reason: mappedRecord.notes || (created ? 'Granted by Owner' : 'Updated by Owner'),
        actor_email: verifiedUser.email,
        created_at: new Date().toISOString(),
      });

      res.status(created ? 201 : 200).json({
        ok: true,
        created,
        record: mappedRecord,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to save staff access record.',
      });
    }
  },
);

// 4. Owner-only: Patch status, roles, or granular permissions for an existing staff record
app.patch(
  '/api/ops/staff-access/:email',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    try {
      const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
      if (!verifiedUser?.isOwner) {
        res.status(403).json({
          error: 'Only the authorized restaurant owner may update staff access records.',
        });
        return;
      }

      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (!admin) {
        res.status(503).json({error: 'SUPABASE_SECRET_KEY is not configured on the server.'});
        return;
      }

      const targetEmail = normalizeStaffEmail(decodeURIComponent(String(req.params.email || '')));
      if (!isValidStaffEmail(targetEmail)) {
        res.status(400).json({error: 'A valid target staff email is required.'});
        return;
      }

      const existingRow = await lookupStaffAccessRowByEmailAdmin(admin, targetEmail);
      if (!existingRow) {
        res.status(404).json({error: `Staff record for ${targetEmail} was not found.`});
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const validation = buildStaffUpsertDbRow({
        email: targetEmail,
        name: typeof body.name === 'string' ? body.name : undefined,
        role: body.role,
        roles: body.roles,
        status: body.status,
        active: body.active,
        canManageOffers: body.canManageOffers ?? body.can_manage_offers,
        canReleaseTables: body.canReleaseTables ?? body.can_release_tables,
        permissions: body.permissions,
        photoUrl: body.photoUrl ?? body.photo_url,
        notes: body.notes ?? body.reason,
        actorEmail: verifiedUser.email,
        existingRow,
      });

      if (!validation.ok || !validation.dbRow) {
        res.status(validation.statusCode || 400).json({error: validation.error || 'Invalid update payload.'});
        return;
      }

      const {data: updated, error: updateErr} = await admin
        .from('staff_access')
        .update(validation.dbRow)
        .eq('id', existingRow.id)
        .select('*')
        .single();

      if (updateErr) {
        res.status(500).json({error: updateErr.message || 'Unable to update staff record.'});
        return;
      }

      const mappedRecord = mapDbRowToStaffRecord((updated as Record<string, unknown>) || validation.dbRow);
      const nextAction =
        mappedRecord.status === 'active'
          ? 'activate'
          : mappedRecord.status === 'suspended'
            ? 'suspend'
            : mappedRecord.status === 'revoked'
              ? 'revoke'
              : 'role_change';

      void admin.from('permission_audit_logs').insert({
        external_id: `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: nextAction,
        target_email: mappedRecord.email,
        target_name: mappedRecord.name,
        previous_role: String(existingRow.role || ''),
        new_role: mappedRecord.roles.join('+'),
        previous_status: String(existingRow.status || ''),
        new_status: mappedRecord.status,
        reason: String(body.reason || body.notes || `Updated to ${mappedRecord.status}`).slice(0, 350),
        actor_email: verifiedUser.email,
        created_at: new Date().toISOString(),
      });

      res.json({
        ok: true,
        record: mappedRecord,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to update staff record.',
      });
    }
  },
);

// 5. Owner-only: Delete a non-owner staff record
app.delete(
  '/api/ops/staff-access/:email',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    try {
      const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser;
      if (!verifiedUser?.isOwner) {
        res.status(403).json({
          error: 'Only the authorized restaurant owner may delete staff access records.',
        });
        return;
      }

      const targetEmail = normalizeStaffEmail(decodeURIComponent(String(req.params.email || '')));
      if (!isValidStaffEmail(targetEmail)) {
        res.status(400).json({error: 'A valid target staff email is required.'});
        return;
      }
      if (isOwnerStaffEmail(targetEmail)) {
        res.status(403).json({error: 'The Primary Owner account cannot be deleted.'});
        return;
      }

      const admin = serverAuthTestHooks?.supabaseAdminClient ?? getSupabaseServerAdminClient();
      if (!admin) {
        res.status(503).json({error: 'SUPABASE_SECRET_KEY is not configured on the server.'});
        return;
      }

      const existingRow = await lookupStaffAccessRowByEmailAdmin(admin, targetEmail);
      if (!existingRow) {
        res.status(404).json({error: `Staff record for ${targetEmail} was not found.`});
        return;
      }

      const {error: delErr} = await admin.from('staff_access').delete().eq('id', existingRow.id);
      if (delErr) {
        res.status(500).json({error: delErr.message || 'Unable to delete staff record.'});
        return;
      }

      void admin.from('permission_audit_logs').insert({
        external_id: `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: 'delete',
        target_email: targetEmail,
        target_name: String(existingRow.name || ''),
        previous_role: String(existingRow.role || ''),
        new_role: null,
        previous_status: String(existingRow.status || ''),
        new_status: 'deleted',
        reason: String((req.body as {reason?: string} | undefined)?.reason || 'Removed by Owner').slice(0, 350),
        actor_email: verifiedUser.email,
        created_at: new Date().toISOString(),
      });

      res.json({
        ok: true,
        deletedEmail: targetEmail,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to delete staff record.',
      });
    }
  },
);

const processedSyncIdempotencyKeys = new Map<string, {status: 'applied'; serverRecordId: string; ts: number}>();

app.post(
  '/api/ops/sync-batch',
  verifyStaffForSupabaseOrders,
  async (req: Request, res: Response) => {
    const verifiedUser = (req as Request & {verifiedUser?: VerifiedUser}).verifiedUser!;
    const body = (req.body || {}) as {
      deviceId?: string;
      portal?: string;
      operations?: Array<{
        eventId?: string;
        idempotencyKey?: string;
        operationType?: string;
        orderId?: string;
        expectedRevision?: number;
        clientUpdatedAt?: string;
        payload?: Record<string, unknown>;
      }>;
    };
    const operations = Array.isArray(body.operations) ? body.operations.slice(0, 50) : [];
    if (operations.length === 0) {
      res.json({ok: true, results: []});
      return;
    }

    const admin = getSupabaseServerAdminClient();
    if (!admin) {
      const diag = buildServerPermissionDiagnostic(null, 'orders');
      res.status(503).json({error: diag.hint, secretKeyKind: diag.secretKeyKind});
      return;
    }

    const results: Array<{
      eventId: string;
      idempotencyKey: string;
      status: 'applied' | 'duplicate_skipped' | 'conflict' | 'failed';
      serverRecordId?: string;
      serverRevision?: number;
      error?: string;
    }> = [];

    for (const op of operations) {
      const eventId = String(op.eventId || '');
      const idempotencyKey = String(op.idempotencyKey || eventId);
      const orderId = String(op.orderId || '').trim();
      const opType = String(op.operationType || '').trim();

      if (!idempotencyKey || !orderId) {
        results.push({eventId, idempotencyKey, status: 'failed', error: 'Missing idempotencyKey or orderId.'});
        continue;
      }

      const prevHit = processedSyncIdempotencyKeys.get(idempotencyKey);
      if (prevHit) {
        results.push({
          eventId,
          idempotencyKey,
          status: 'duplicate_skipped',
          serverRecordId: prevHit.serverRecordId,
        });
        continue;
      }

      try {
        const lookupCol = isUuidLike(orderId) ? 'id' : 'external_id';
        let rowRes = await admin.from('orders').select('*').eq(lookupCol, orderId).maybeSingle();
        if (!rowRes.data && !isUuidLike(orderId)) {
          rowRes = await admin.from('orders').select('*').eq('order_number', orderId).maybeSingle();
        }
        const existing = rowRes.data as Record<string, unknown> | null;
        if (!existing) {
          results.push({eventId, idempotencyKey, status: 'failed', error: 'Target order not found on server.'});
          continue;
        }

        const serverRevision = Number(existing.order_revision ?? existing.revision ?? 1);
        const serverUpdatedMs = Date.parse(String(existing.updated_at || '')) || 0;
        const clientUpdatedMs = op.clientUpdatedAt ? Date.parse(op.clientUpdatedAt) || 0 : 0;

        // Safe conflict protection: never silently overwrite newer server state
        if (
          typeof op.expectedRevision === 'number' &&
          Number.isFinite(op.expectedRevision) &&
          serverRevision > op.expectedRevision &&
          serverUpdatedMs > clientUpdatedMs
        ) {
          results.push({
            eventId,
            idempotencyKey,
            status: 'conflict',
            serverRecordId: String(existing.id),
            serverRevision,
            error: `Server revision (${serverRevision}) is newer than offline client revision (${op.expectedRevision}).`,
          });
          continue;
        }

        const nowIso = new Date().toISOString();
        const nextRevision = serverRevision + 1;
        const payload = op.payload || {};

        if (opType === 'bump_order') {
          if (verifiedUser.role === 'rider') {
            results.push({eventId, idempotencyKey, status: 'failed', error: 'Riders cannot perform kitchen bump.'});
            continue;
          }
          const existingStatus = String(existing.status || '').toLowerCase();
          if (existingStatus === 'completed' || existingStatus === 'cancelled') {
            results.push({
              eventId,
              idempotencyKey,
              status: 'conflict',
              serverRecordId: String(existing.id),
              serverRevision,
              error: `Order is already ${existingStatus} on server.`,
            });
            continue;
          }
          const bumpPatch: Record<string, unknown> = {
            bumped_incomplete: true,
            incomplete_reason: String(payload.reason || payload.incompleteReason || 'other'),
            incomplete_note: payload.note ? String(payload.note).slice(0, 400) : null,
            bumped_at: String(payload.bumpedAt || nowIso),
            bumped_by: String(payload.bumpedBy || verifiedUser.email),
            updated_by: verifiedUser.email,
            updated_at: nowIso,
            order_revision: nextRevision,
          };
          const upd = await admin.from('orders').update(bumpPatch).eq('id', String(existing.id));
          if (upd.error) {
            results.push({eventId, idempotencyKey, status: 'failed', error: upd.error.message});
            continue;
          }
          processedSyncIdempotencyKeys.set(idempotencyKey, {
            status: 'applied',
            serverRecordId: String(existing.id),
            ts: Date.now(),
          });
          results.push({
            eventId,
            idempotencyKey,
            status: 'applied',
            serverRecordId: String(existing.id),
            serverRevision: nextRevision,
          });
          continue;
        }

        results.push({eventId, idempotencyKey, status: 'failed', error: `Unsupported operationType: ${opType}`});
      } catch (opErr) {
        results.push({
          eventId,
          idempotencyKey,
          status: 'failed',
          error: opErr instanceof Error ? opErr.message : 'Batch op failed',
        });
      }
    }

    res.json({ok: true, results});
  },
);

export async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = (async () => {
      const {createServer: createViteServer} = await import('vite');
      return createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : {server: httpServer},
        },
        appType: 'spa',
      });
    })();

    app.use((req, res, next) => {
      vitePromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path === '/health') {
          next();
          return;
        }
        const indexPath = path.join(distDir, 'index.html');
        if (fs.existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(404).json({error: 'Frontend bundle not found. Run npm run build first.'});
        }
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Dera Shanwari Admin server running on http://0.0.0.0:${PORT}`);
  });
  return httpServer;
}

if (process.env.DERA_SERVER_IMPORT_ONLY !== '1') {
  void startServer();
}
