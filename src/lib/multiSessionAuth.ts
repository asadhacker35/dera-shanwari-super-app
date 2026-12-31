export type SessionPortal = 'customer' | 'admin' | 'counter' | 'waiter' | 'rider' | 'kitchen';

export interface ActiveSessionContext {
  portal: SessionPortal;
  /** Explicit tab/person slot from ?session=<id>, or null for the default portal session. */
  slot: string | null;
  /** Unique Firebase app instance name. Default Admin stays '[DEFAULT]' for backward compatibility. */
  firebaseAppName: string;
  /**
   * Storage key suffix for portal-scoped caches and session markers.
   * Ensures signing out of one portal or person slot never clears another.
   */
  storageScope: string;
  /** Use sessionStorage persistence when an explicit ?session=<id> slot is active so each tab stays isolated. */
  useTabSessionPersistence: boolean;
  /** Short human-readable label displayed in auth/header switcher UI. */
  displayLabel: string;
}

const VALID_PORTALS: ReadonlySet<SessionPortal> = new Set([
  'customer',
  'admin',
  'counter',
  'waiter',
  'rider',
  'kitchen',
]);

const RESERVED_SESSION_IDS = new Set(['default', 'none', 'null', 'undefined']);

export const WORKSPACE_ACCENT_KEYS = ['ember', 'emerald', 'royal', 'gold'] as const;
export type WorkspaceAccent = (typeof WORKSPACE_ACCENT_KEYS)[number];

export interface WorkspaceAccentPreset {
  id: WorkspaceAccent;
  label: string;
  swatch: string;
  hover: string;
  textLight: string;
  textDark: string;
  softLight: string;
  softDark: string;
}

export const WORKSPACE_ACCENT_PRESETS: Record<WorkspaceAccent, WorkspaceAccentPreset> = {
  ember: {
    id: 'ember',
    label: 'Ember',
    swatch: '#EA580C',
    hover: '#C2410C',
    textLight: '#C2410C',
    textDark: '#FB923C',
    softLight: 'rgba(234, 88, 12, 0.11)',
    softDark: 'rgba(234, 88, 12, 0.22)',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    swatch: '#059669',
    hover: '#047857',
    textLight: '#047857',
    textDark: '#34D399',
    softLight: 'rgba(5, 150, 105, 0.11)',
    softDark: 'rgba(16, 185, 129, 0.22)',
  },
  royal: {
    id: 'royal',
    label: 'Royal',
    swatch: '#2563EB',
    hover: '#1D4ED8',
    textLight: '#1D4ED8',
    textDark: '#60A5FA',
    softLight: 'rgba(37, 99, 235, 0.11)',
    softDark: 'rgba(59, 130, 246, 0.22)',
  },
  gold: {
    id: 'gold',
    label: 'Gold',
    swatch: '#B48324',
    hover: '#926718',
    textLight: '#8A6414',
    textDark: '#F0CA6E',
    softLight: 'rgba(180, 131, 36, 0.14)',
    softDark: 'rgba(201, 162, 75, 0.22)',
  },
};

export function isValidWorkspaceAccent(value: unknown): value is WorkspaceAccent {
  return typeof value === 'string' && (WORKSPACE_ACCENT_KEYS as readonly string[]).includes(value);
}

/**
 * Normalizes a raw ?session= query value into a safe lowercase identifier.
 * Returns null if empty, reserved, or invalid.
 */
export function sanitizeSessionSlot(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  if (!cleaned || RESERVED_SESSION_IDS.has(cleaned)) return null;
  return cleaned;
}

/**
 * Detects the active portal from pathname, query string, or Vite env mode.
 */
export function detectPortalFromLocation(
  pathname: string,
  search: string,
  envMode: string = 'dual',
): SessionPortal {
  const normalizedEnv = String(envMode || 'dual').toLowerCase() as SessionPortal;
  if (VALID_PORTALS.has(normalizedEnv)) return normalizedEnv;

  try {
    const params = new URLSearchParams(search || '');
    const modeParam = (params.get('mode') || params.get('app') || '').toLowerCase();
    const path = (pathname || '/').replace(/\/+$/, '').toLowerCase();

    if (modeParam === 'kitchen' || path === '/kitchen' || path.endsWith('/kitchen')) {
      return 'kitchen';
    }
    if (modeParam === 'counter' || path === '/counter' || path.endsWith('/counter')) {
      return 'counter';
    }
    if (
      modeParam === 'rider' ||
      path === '/rider' ||
      path === '/delivery' ||
      path.endsWith('/rider') ||
      path.endsWith('/delivery')
    ) {
      return 'rider';
    }
    if (
      modeParam === 'waiter' ||
      modeParam === 'table' ||
      path === '/waiter' ||
      path === '/table' ||
      path.endsWith('/waiter') ||
      path.endsWith('/table')
    ) {
      return 'waiter';
    }
    if (
      modeParam === 'customer' ||
      path === '/order' ||
      path === '/customer' ||
      path === '/menu' ||
      path.endsWith('/order') ||
      path.endsWith('/customer') ||
      path.endsWith('/menu')
    ) {
      return 'customer';
    }
    if (modeParam === 'admin' || path === '/admin' || path.endsWith('/admin')) {
      return 'admin';
    }
  } catch {
    // Fallback to customer on malformed URL
  }
  return 'customer';
}

/**
 * Computes an isolated Firebase App instance name & storage namespace for a portal/tab.
 * - Default Admin portal uses '[DEFAULT]' so already-logged-in Owners stay signed in seamlessly.
 * - Every other portal gets its own named Firebase App ('ds-counter', 'ds-waiter', 'ds-rider',
 *   'ds-kitchen', 'ds-customer') so separate portals on the same browser can stay logged in
 *   with DIFFERENT Gmail accounts simultaneously.
 * - Any explicit ?session=<slot> tab gets its own app name ('ds-slot-<portal>-<slot>') AND
 *   tab-scoped browserSessionPersistence so 2 people can even open the SAME portal in 2 tabs
 *   with 2 different Gmail accounts!
 */
export function resolveSessionContext(params: {
  portal: SessionPortal;
  rawSession?: string | null;
}): ActiveSessionContext {
  const portal: SessionPortal = VALID_PORTALS.has(params.portal) ? params.portal : 'customer';
  const slot = sanitizeSessionSlot(params.rawSession);

  if (slot) {
    return {
      portal,
      slot,
      firebaseAppName: `ds-slot-${portal}-${slot}`,
      storageScope: `${portal}__slot_${slot}`,
      useTabSessionPersistence: true,
      displayLabel: `${portal.toUpperCase()} · ${slot}`,
    };
  }

  // Keep Admin default session on [DEFAULT] for zero disruption to existing owner logins
  if (portal === 'admin') {
    return {
      portal,
      slot: null,
      firebaseAppName: '[DEFAULT]',
      storageScope: 'admin',
      useTabSessionPersistence: false,
      displayLabel: 'ADMIN · primary',
    };
  }

  return {
    portal,
    slot: null,
    firebaseAppName: `ds-portal-${portal}`,
    storageScope: portal,
    useTabSessionPersistence: false,
    displayLabel: `${portal.toUpperCase()} · primary`,
  };
}

/**
 * Generates a clean short slot ID for opening a fresh isolated Gmail session tab.
 */
export function generateSessionSlotId(prefix: string = 'u'): string {
  const cleanPrefix = sanitizeSessionSlot(prefix) || 'u';
  const timePart = Date.now().toString(36).slice(-4);
  const randPart = Math.random().toString(36).slice(2, 5);
  return `${cleanPrefix}${timePart}${randPart}`.slice(0, 16);
}

/**
 * Builds an isolated URL pointing to a portal with a dedicated ?session=<slot> namespace.
 */
export function buildIsolatedSessionUrl(params: {
  baseHref: string;
  portal: SessionPortal;
  slot?: string | null;
}): string {
  const slot = sanitizeSessionSlot(params.slot) || generateSessionSlotId('g');
  try {
    const url = new URL(params.baseHref);
    const cleanedPath = url.pathname.replace(
      /\/(?:admin|counter|waiter|rider|kitchen|delivery|table|order|customer|menu)\/?$/i,
      '/',
    );
    url.pathname = cleanedPath.endsWith('/') ? cleanedPath : `${cleanedPath}/`;
    url.searchParams.delete('app');
    url.searchParams.delete('demo');
    if (params.portal === 'customer') {
      url.searchParams.delete('mode');
    } else {
      url.searchParams.set('mode', params.portal);
    }
    url.searchParams.set('session', slot);
    return url.toString();
  } catch {
    const query = params.portal === 'customer' ? `session=${slot}` : `mode=${params.portal}&session=${slot}`;
    return `/?${query}`;
  }
}

/**
 * Returns a portal-and-slot scoped localStorage/sessionStorage key so accounts never overwrite each other.
 */
export function buildScopedKey(baseKey: string, scope: string): string {
  const safeScope = String(scope || 'default').replace(/[^a-z0-9_-]/gi, '_');
  if (safeScope === 'admin' || safeScope === 'default') return baseKey;
  return `${baseKey}__${safeScope}`;
}

export function getActiveSessionFromWindow(): ActiveSessionContext {
  if (typeof window === 'undefined') {
    return resolveSessionContext({portal: 'customer', rawSession: null});
  }
  const envMode = String(
    (typeof import.meta !== 'undefined' &&
      (import.meta as unknown as {env?: Record<string, string | undefined>}).env?.VITE_APP_MODE) ||
      'dual',
  );
  let portal = detectPortalFromLocation(window.location.pathname, window.location.search, envMode);
  const params = new URLSearchParams(window.location.search);
  const rawSession = params.get('session') || params.get('account');

  if (envMode.toLowerCase() === 'dual' && !rawSession && !params.get('tableId') && !params.get('table')) {
    const hasExplicitMode = Boolean(params.get('mode') || params.get('app'));
    const path = (window.location.pathname || '/').replace(/\/+$/, '').toLowerCase();
    const hasPortalPath = /\/(?:admin|counter|waiter|rider|kitchen|delivery|table|order|customer|menu)$/i.test(path);
    if (!hasExplicitMode && !hasPortalPath) {
      try {
        const lastPortal = (window.localStorage.getItem('dera_last_used_portal_v1') || '').toLowerCase();
        if (['admin', 'counter', 'waiter', 'rider', 'kitchen'].includes(lastPortal)) {
          portal = lastPortal as SessionPortal;
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  return resolveSessionContext({portal, rawSession});
}
