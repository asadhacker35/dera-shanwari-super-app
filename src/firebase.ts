import {getApps, initializeApp, type FirebaseApp} from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  setPersistence,
} from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
} from 'firebase/firestore';
import {getStorage} from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';
import {getActiveSessionFromWindow, type ActiveSessionContext} from './lib/multiSessionAuth';

// Resolve isolated session context so each portal (admin, counter, waiter, rider, kitchen, customer)
// and any explicit ?session=<slot> tab runs its own independent Firebase Auth session.
export const activeSession: ActiveSessionContext = getActiveSessionFromWindow();

if (typeof document !== 'undefined') {
  document.documentElement.dataset.sessionScope = activeSession.storageScope;
  document.documentElement.dataset.sessionApp = activeSession.firebaseAppName;
  if (activeSession.slot) {
    document.documentElement.dataset.sessionSlot = activeSession.slot;
  }
}

function getOrCreateFirebaseApp(appName: string): FirebaseApp {
  if (appName === '[DEFAULT]') {
    const existingDefault = getApps().find((a) => a.name === '[DEFAULT]');
    return existingDefault ?? initializeApp(firebaseConfig);
  }
  const existing = getApps().find((a) => a.name === appName);
  return existing ?? initializeApp(firebaseConfig, appName);
}

// Singleton Firebase App scoped to active portal/session (prevents duplicate instances across HMR / re-mounts)
const app = getOrCreateFirebaseApp(activeSession.firebaseAppName);

function createFirestoreInstance() {
  // Uses memoryLocalCache() to prevent multi-tab IndexedDB assertion crashes (ID: b815 / ca9)
  // Uses experimentalForceLongPolling: true to avoid 10-second WebChannel stalls behind proxies/WebViews.
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        ignoreUndefinedProperties: true,
        localCache: memoryLocalCache(),
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();

// Safe debounced reconnect ONLY when browser actually transitions from offline -> online.
// Never call enableNetwork(db) aggressively on every visibilitychange event.
if (typeof window !== 'undefined') {
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener('online', () => {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void enableNetwork(db).catch(() => {});
      }
    }, 800);
  });
}

export const auth = getAuth(app);

// Explicit Firebase Auth persistence:
// - Explicit ?session=<slot> tabs use browserSessionPersistence so 2 people can even open
//   the SAME portal in 2 tabs of the same browser with 2 different Gmail accounts.
// - Default per-portal apps use indexedDB/localStorage keyed by Firebase app name so Admin,
//   Counter, Waiter, Rider, Kitchen, and Customer never overwrite each other's login.
export const authPersistenceReady: Promise<void> =
  typeof window !== 'undefined'
    ? activeSession.useTabSessionPersistence
      ? setPersistence(auth, browserSessionPersistence)
          .catch(() => setPersistence(auth, browserLocalPersistence))
          .catch(() => {
            // Fallback to default SDK persistence if storage APIs are restricted
          })
      : setPersistence(auth, indexedDBLocalPersistence)
          .catch(() => setPersistence(auth, browserLocalPersistence))
          .catch(() => {
            // Fallback to default SDK persistence if storage APIs are restricted
          })
    : Promise.resolve();

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({prompt: 'select_account'});
export const storage = getStorage(app);

export const PRIMARY_OWNER_EMAIL = 'derashanwariresturantfastfood@gmail.com';
export const SUPER_ADMIN_EMAIL = PRIMARY_OWNER_EMAIL;

export const OWNER_EMAILS = new Set([PRIMARY_OWNER_EMAIL]);

export function isPrimaryOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
}

export function isSuperAdminEmail(email?: string | null): boolean {
  return isPrimaryOwnerEmail(email);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function redactEmail(email?: string | null): string | null {
  if (!email) return null;
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const local = parts[0];
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${parts[1]}`;
}

export function isFirestoreInternalError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    msg.includes('INTERNAL ASSERTION FAILED') ||
    msg.includes('Unexpected state (ID:') ||
    msg.includes('ID: b815') ||
    msg.includes('ID: ca9')
  );
}

/**
 * Formats any raw Firebase/network/JSON exception into a clean, actionable staff message.
 * Never exposes stack traces, minified bundle URLs, or internal SDK assertions in UI alerts.
 */
export function formatStaffFriendlyError(
  error: unknown,
  fallback = 'Operation could not be completed. Please try again.',
): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();

  if (isFirestoreInternalError(error)) {
    return 'Database sync hit a temporary browser state conflict. Please refresh the page and retry.';
  }
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission-denied')) {
    return 'Permission denied. Please sign in with an authorized account.';
  }
  if (lower.includes('resource-exhausted') || lower.includes('quota exceeded')) {
    return 'Daily Firestore free-tier quota reached. Showing cached offline data until quota resets at midnight Pacific.';
  }
  if (
    lower.includes('network_timeout') ||
    lower.includes('unavailable') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return 'Network connection is slow or offline. Changes will sync automatically once online.';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'This record was already removed or updated on another device.';
  }
  if (raw.trim().startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as {error?: string};
      if (parsed.error) {
        return formatStaffFriendlyError(parsed.error, fallback);
      }
    } catch {
      return fallback;
    }
  }
  const firstLine = raw.split('\n')[0]?.trim() || '';
  if (!firstLine || firstLine.length > 180 || firstLine.includes('https://') || firstLine.includes('at ')) {
    return fallback;
  }
  return firstLine;
}

export function logFirestoreDiagnostic(
  operationType: OperationType,
  path: string | null,
  error: unknown,
  details?: Record<string, unknown>,
): string {
  const traceId = `ds_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const code =
    (error as {code?: string} | null)?.code ||
    (isFirestoreInternalError(error) ? 'sdk-internal-assertion' : 'unknown');
  const rawMessage = error instanceof Error ? error.message : String(error || 'Unknown error');
  const diagnostic = {
    traceId,
    timestamp: new Date().toISOString(),
    operationType,
    path,
    code,
    message: rawMessage.slice(0, 320),
    auth: {
      signedIn: Boolean(auth.currentUser),
      uidPrefix: auth.currentUser?.uid ? `${auth.currentUser.uid.slice(0, 6)}...` : null,
      emailRedacted: redactEmail(auth.currentUser?.email),
      emailVerified: Boolean(auth.currentUser?.emailVerified),
    },
    ...(details ? {details} : {}),
  };
  console.error('[DeraAdmin:FirestoreDiagnostic]', JSON.stringify(diagnostic));
  return traceId;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  logFirestoreDiagnostic(operationType, path, error);
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatStaffFriendlyError(error));
}

const FS_QUOTA_COOLDOWN_KEY = 'dera_fs_quota_cooldown_until_v1';

function hasValidFirebaseClientConfig(): boolean {
  const projectId = String(firebaseConfig?.projectId || '').trim();
  const apiKey = String(firebaseConfig?.apiKey || '').trim();
  const dbId = String(firebaseConfig?.firestoreDatabaseId || '').trim();
  if (!projectId || !apiKey || !dbId) return false;
  if (projectId === 'remixed-project-id' || apiKey.startsWith('YOUR_')) return false;
  return true;
}

export async function testConnection(retryAttempt = 0): Promise<{ok: boolean; message?: string}> {
  if (!hasValidFirebaseClientConfig()) {
    console.error('Please check your Firebase configuration.');
    return {ok: false, message: 'Firebase configuration is missing or incomplete'};
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {ok: false, message: 'Offline mode active'};
  }
  try {
    const cooldownUntil =
      typeof localStorage !== 'undefined' ? Number(localStorage.getItem(FS_QUOTA_COOLDOWN_KEY) || '0') : 0;
    if (Number.isFinite(cooldownUntil) && cooldownUntil > Date.now()) {
      return {ok: false, message: 'Firestore quota cooldown active — using cached/SQL data'};
    }
  } catch {
    // ignore storage errors
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {ok: true};
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const lower = msg.toLowerCase();
    if (lower.includes('resource-exhausted') || lower.includes('quota exceeded')) {
      try {
        localStorage.setItem(FS_QUOTA_COOLDOWN_KEY, String(Date.now() + 15 * 60_000));
      } catch {
        // ignore
      }
      return {ok: false, message: 'Firestore daily quota reached'};
    }
    if (lower.includes('the client is offline') || lower.includes('unavailable') || lower.includes('offline')) {
      // Transient slow network / proxy stall: retry once after a short wait without resetting active watch streams
      if (retryAttempt < 1 && (typeof navigator === 'undefined' || navigator.onLine)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 2500));
        return testConnection(retryAttempt + 1);
      }
      console.warn(
        '[Firebase] Firestore backend temporarily unreachable — continuing with cached data until connection resumes.',
      );
      return {ok: false, message: 'Offline or Firestore temporarily unreachable'};
    }
    return {ok: true};
  }
}

// Defer startup connectivity probe until page finishes initial boot so it never competes with auth/bundle startup
if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine) {
  const scheduleProbe = () => {
    window.setTimeout(() => {
      if (navigator.onLine) void testConnection();
    }, 1500);
  };
  if (document.readyState === 'complete') {
    scheduleProbe();
  } else {
    window.addEventListener('load', scheduleProbe, {once: true});
  }
}

/**
 * Registers a Web Push FCM token when running in a supported HTTPS browser
 * AND a public Web Push VAPID key (VITE_FIREBASE_VAPID_KEY) is configured.
 * Returns honest status without pretending push works if VAPID or permissions are missing.
 */
export async function registerWebPushFcmToken(
  swRegistration?: ServiceWorkerRegistration | null,
): Promise<{token: string | null; reason?: string}> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return {token: null, reason: 'Browser does not support Web Push notifications'};
  }
  if (Notification.permission !== 'granted') {
    return {token: null, reason: 'Notification permission not granted'};
  }
  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  if (!vapidKey) {
    return {
      token: null,
      reason: 'VITE_FIREBASE_VAPID_KEY not configured — using live Firestore + Service Worker alerts while open',
    };
  }
  try {
    const messagingMod = await import('firebase/messaging');
    const supported = await messagingMod.isSupported();
    if (!supported) {
      return {token: null, reason: 'Firebase Web Messaging unsupported in this browser/WebView'};
    }
    const messaging = messagingMod.getMessaging(app);
    const token = await messagingMod.getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swRegistration || undefined,
    });
    if (!token) {
      return {token: null, reason: 'FCM did not return a registration token'};
    }
    return {token};
  } catch (err) {
    return {
      token: null,
      reason: err instanceof Error ? err.message : 'Unable to register FCM Web Push token',
    };
  }
}

export {app, firebaseConfig};
