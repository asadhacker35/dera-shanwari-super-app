import {app, registerWebPushFcmToken} from '../firebase';
import {apiUrl} from './apiClient';
import {
  getNotificationPermissionState,
  registerNotificationServiceWorker,
  requestSystemNotificationPermission,
  showSystemNotification,
  type SystemNotificationPermission,
} from './notifications';

export type ClientPushPortal = 'admin' | 'counter' | 'waiter' | 'rider' | 'customer';

export interface PortalPushStatus {
  portal: ClientPushPortal;
  permission: SystemNotificationPermission;
  vapidConfigured: boolean;
  fcmPushConfigured: boolean;
  tokenRegistered: boolean;
  enabled: boolean;
  tokenPreview: string | null;
  activeDeviceCount: number;
  lastDeliveryStatus: 'succeeded' | 'failed' | 'none';
  lastDeliveryAt: string | null;
  lastDeliveryError: string | null;
  reason?: string;
}

const DEVICE_ID_STORAGE_KEY = 'dera_push_device_id_v1';
const PORTAL_ENABLED_PREFIX = 'dera_push_enabled_';
const PORTAL_TOKEN_PREFIX = 'dera_push_token_';
const foregroundSeenEvents = new Set<string>();

export function getOrCreatePushDeviceId(): string {
  if (typeof window === 'undefined') return 'server_device';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const created = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `dev_mem_${Date.now().toString(36)}`;
  }
}

export function isVapidKeyConfigured(): boolean {
  return Boolean((import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim());
}

export const STATIC_HOST_PUSH_API_MESSAGE =
  'Push API backend is not connected on this static host. Configure VITE_API_BASE_URL (Express backend) and VITE_FIREBASE_VAPID_KEY in deployment settings for background FCM push.';

export function isJsonPushApiResponse(resp: Pick<Response, 'headers'>): boolean {
  const ct = (resp.headers?.get?.('content-type') || '').toLowerCase();
  return ct.includes('application/json');
}

export function getLocalPushEnabledPreference(portal: ClientPushPortal): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(`${PORTAL_ENABLED_PREFIX}${portal}`);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function setLocalPushEnabledPreference(portal: ClientPushPortal, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${PORTAL_ENABLED_PREFIX}${portal}`, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

function getCachedTokenForPortal(portal: ClientPushPortal): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(`${PORTAL_TOKEN_PREFIX}${portal}`);
  } catch {
    return null;
  }
}

function setCachedTokenForPortal(portal: ClientPushPortal, token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) window.localStorage.setItem(`${PORTAL_TOKEN_PREFIX}${portal}`, token);
    else window.localStorage.removeItem(`${PORTAL_TOKEN_PREFIX}${portal}`);
  } catch {
    // ignore
  }
}

function detectClientPlatform(): string {
  if (typeof navigator === 'undefined') return 'web_pwa';
  const ua = (navigator.userAgent || '').toLowerCase();
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & {standalone?: boolean}).standalone === true);
  if (ua.includes('android')) return isStandalone ? 'android_pwa' : 'android_web';
  if (ua.includes('iphone') || ua.includes('ipad')) return isStandalone ? 'ios_pwa' : 'ios_web';
  return isStandalone ? 'desktop_pwa' : 'desktop_web';
}

export async function syncPortalPushRegistration(params: {
  idToken: string;
  portal: ClientPushPortal;
  riderId?: string;
  requestPermissionIfDefault?: boolean;
  enabled?: boolean;
}): Promise<{
  ok: boolean;
  permission: SystemNotificationPermission;
  tokenRegistered: boolean;
  fcmToken: string | null;
  tokenPreview: string | null;
  fcmPushConfigured: boolean;
  reason?: string;
}> {
  let permission = getNotificationPermissionState();
  if (permission === 'default' && params.requestPermissionIfDefault) {
    permission = await requestSystemNotificationPermission();
  }

  const swReg = await registerNotificationServiceWorker();
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      tokenRegistered: false,
      fcmToken: null,
      tokenPreview: null,
      fcmPushConfigured: false,
      reason:
        permission === 'denied'
          ? 'Browser/OS notifications are blocked for this site. Enable them in browser or Android App Info settings.'
          : permission === 'unsupported'
            ? 'This browser does not support Web Push notifications.'
            : 'Notification permission has not been granted yet.',
    };
  }

  const {token, reason} = await registerWebPushFcmToken(swReg);
  if (!token) {
    return {
      ok: false,
      permission,
      tokenRegistered: false,
      fcmToken: null,
      tokenPreview: null,
      fcmPushConfigured: false,
      reason: reason || 'Could not obtain FCM registration token.',
    };
  }

  const deviceId = getOrCreatePushDeviceId();
  const enabledPref =
    typeof params.enabled === 'boolean' ? params.enabled : getLocalPushEnabledPreference(params.portal);

  try {
    const resp = await fetch(apiUrl('/api/push/register'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        portal: params.portal,
        deviceId,
        fcmToken: token,
        riderId: params.riderId,
        platform: detectClientPlatform(),
        permissionState: permission,
        enabled: enabledPref,
      }),
    });

    if (!isJsonPushApiResponse(resp)) {
      return {
        ok: false,
        permission,
        tokenRegistered: false,
        fcmToken: token,
        tokenPreview: null,
        fcmPushConfigured: false,
        reason: STATIC_HOST_PUSH_API_MESSAGE,
      };
    }

    if (!resp.ok) {
      const errJson = (await resp.json().catch(() => ({}))) as {error?: string};
      return {
        ok: false,
        permission,
        tokenRegistered: false,
        fcmToken: token,
        tokenPreview: null,
        fcmPushConfigured: false,
        reason: errJson.error || `Server token registration failed (HTTP ${resp.status}).`,
      };
    }

    const data = (await resp.json()) as {
      registered?: boolean;
      fcmPushConfigured?: boolean;
      tokenPreview?: string | null;
    };
    setCachedTokenForPortal(params.portal, token);
    setLocalPushEnabledPreference(params.portal, enabledPref);

    return {
      ok: true,
      permission,
      tokenRegistered: Boolean(data.registered),
      fcmToken: token,
      tokenPreview: data.tokenPreview || null,
      fcmPushConfigured: Boolean(data.fcmPushConfigured),
    };
  } catch (err) {
    return {
      ok: false,
      permission,
      tokenRegistered: false,
      fcmToken: token,
      tokenPreview: null,
      fcmPushConfigured: false,
      reason: err instanceof Error ? err.message : 'Unable to reach push registration server.',
    };
  }
}

export async function unregisterPortalPush(params: {
  idToken?: string | null;
  portal: ClientPushPortal;
}): Promise<void> {
  const deviceId = getOrCreatePushDeviceId();
  const cachedToken = getCachedTokenForPortal(params.portal);
  setCachedTokenForPortal(params.portal, null);
  if (!params.idToken) return;
  try {
    await fetch(apiUrl('/api/push/unregister'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        portal: params.portal,
        deviceId,
        fcmToken: cachedToken || undefined,
      }),
    });
  } catch {
    // Non-fatal during logout
  }
}

export async function setPortalPushEnabled(params: {
  idToken: string;
  portal: ClientPushPortal;
  enabled: boolean;
}): Promise<{ok: boolean; enabled: boolean; error?: string}> {
  const deviceId = getOrCreatePushDeviceId();
  setLocalPushEnabledPreference(params.portal, params.enabled);
  try {
    const resp = await fetch(apiUrl('/api/push/preferences'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        portal: params.portal,
        deviceId,
        enabled: params.enabled,
        permissionState: getNotificationPermissionState(),
      }),
    });
    if (!isJsonPushApiResponse(resp)) {
      return {ok: false, enabled: params.enabled, error: STATIC_HOST_PUSH_API_MESSAGE};
    }
    if (!resp.ok) {
      const errJson = (await resp.json().catch(() => ({}))) as {error?: string};
      return {ok: false, enabled: params.enabled, error: errJson.error || `HTTP ${resp.status}`};
    }
    return {ok: true, enabled: params.enabled};
  } catch (err) {
    return {
      ok: false,
      enabled: params.enabled,
      error: err instanceof Error ? err.message : 'Failed updating notification preference',
    };
  }
}

export async function fetchPortalPushStatus(params: {
  idToken: string;
  portal: ClientPushPortal;
}): Promise<PortalPushStatus> {
  const permission = getNotificationPermissionState();
  const vapidConfigured = isVapidKeyConfigured();
  const deviceId = getOrCreatePushDeviceId();

  try {
    const resp = await fetch(
      apiUrl(
        `/api/push/status?portal=${encodeURIComponent(params.portal)}&deviceId=${encodeURIComponent(deviceId)}`,
      ),
      {
        headers: {Authorization: `Bearer ${params.idToken}`},
      },
    );
    if (!isJsonPushApiResponse(resp)) {
      return {
        portal: params.portal,
        permission,
        vapidConfigured,
        fcmPushConfigured: false,
        tokenRegistered: false,
        enabled: getLocalPushEnabledPreference(params.portal),
        tokenPreview: null,
        activeDeviceCount: 0,
        lastDeliveryStatus: 'none',
        lastDeliveryAt: null,
        lastDeliveryError: null,
        reason: !vapidConfigured
          ? 'VITE_FIREBASE_VAPID_KEY and VITE_API_BASE_URL must be configured in deployment settings to register FCM device tokens.'
          : STATIC_HOST_PUSH_API_MESSAGE,
      };
    }
    if (!resp.ok) {
      const errJson = (await resp.json().catch(() => ({}))) as {error?: string};
      return {
        portal: params.portal,
        permission,
        vapidConfigured,
        fcmPushConfigured: false,
        tokenRegistered: false,
        enabled: getLocalPushEnabledPreference(params.portal),
        tokenPreview: null,
        activeDeviceCount: 0,
        lastDeliveryStatus: 'none',
        lastDeliveryAt: null,
        lastDeliveryError: errJson.error || `Push status check failed (HTTP ${resp.status}).`,
        reason: errJson.error,
      };
    }
    const data = (await resp.json()) as {
      fcmPushConfigured?: boolean;
      fcmConfigReason?: string;
      tokenRegistered?: boolean;
      enabled?: boolean;
      tokenPreview?: string | null;
      activeDeviceCount?: number;
      lastDeliveryStatus?: 'succeeded' | 'failed' | 'none';
      lastDeliveryAt?: string | null;
      lastDeliveryError?: string | null;
    };

    let reason: string | undefined;
    if (permission === 'denied') {
      reason = 'Notification permission is denied in browser/Android settings.';
    } else if (permission !== 'granted') {
      reason = 'Notification permission has not been granted yet.';
    } else if (!vapidConfigured) {
      reason =
        'VITE_FIREBASE_VAPID_KEY is missing in this website build environment (redeploy after adding it to your host env vars).';
    } else if (!data.tokenRegistered) {
      reason = 'This device does not have an active FCM token registered yet. Tap Enable Alerts below.';
    } else if (!data.fcmPushConfigured) {
      reason =
        data.fcmConfigReason ||
        'Push notification server credentials (FIREBASE_SERVICE_ACCOUNT_JSON) are not configured on the running backend server.';
    }

    return {
      portal: params.portal,
      permission,
      vapidConfigured,
      fcmPushConfigured: Boolean(data.fcmPushConfigured),
      tokenRegistered: Boolean(data.tokenRegistered),
      enabled: data.tokenRegistered ? Boolean(data.enabled) : getLocalPushEnabledPreference(params.portal),
      tokenPreview: data.tokenPreview || null,
      activeDeviceCount: Number(data.activeDeviceCount || 0),
      lastDeliveryStatus: data.lastDeliveryStatus || 'none',
      lastDeliveryAt: data.lastDeliveryAt || null,
      lastDeliveryError: data.lastDeliveryError || null,
      reason,
    };
  } catch (err) {
    return {
      portal: params.portal,
      permission,
      vapidConfigured,
      fcmPushConfigured: false,
      tokenRegistered: false,
      enabled: getLocalPushEnabledPreference(params.portal),
      tokenPreview: null,
      activeDeviceCount: 0,
      lastDeliveryStatus: 'none',
      lastDeliveryAt: null,
      lastDeliveryError: err instanceof Error ? err.message : 'Network error checking push status.',
    };
  }
}

export async function sendPortalTestPush(params: {
  idToken: string;
  portal: ClientPushPortal;
}): Promise<{
  ok: boolean;
  delivered: boolean;
  deliveryMode: string;
  status: 'succeeded' | 'failed';
  sentCount: number;
  reason?: string;
}> {
  try {
    const resp = await fetch(apiUrl('/api/push/test'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({portal: params.portal}),
    });
    if (!isJsonPushApiResponse(resp)) {
      return {
        ok: false,
        delivered: false,
        deliveryMode: 'backend_not_configured',
        status: 'failed',
        sentCount: 0,
        reason: STATIC_HOST_PUSH_API_MESSAGE,
      };
    }
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      delivered?: boolean;
      deliveryMode?: string;
      status?: 'succeeded' | 'failed';
      sentCount?: number;
      reason?: string;
      error?: string;
    };
    return {
      ok: Boolean(resp.ok && data.ok),
      delivered: Boolean(data.delivered),
      deliveryMode: data.deliveryMode || 'failed',
      status: data.delivered ? 'succeeded' : 'failed',
      sentCount: Number(data.sentCount || 0),
      reason: data.reason || data.error,
    };
  } catch (err) {
    return {
      ok: false,
      delivered: false,
      deliveryMode: 'failed',
      status: 'failed',
      sentCount: 0,
      reason: err instanceof Error ? err.message : 'Unable to reach push test endpoint.',
    };
  }
}

/**
 * Listens for foreground FCM messages while the portal is open, deduplicating by eventId
 * so neither Service Worker nor Realtime listeners double-fire alerts.
 */
export async function subscribeForegroundFcmMessages(
  expectedPortal: ClientPushPortal,
  onNotification?: (payload: {
    eventId: string;
    title: string;
    body: string;
    orderId: string;
    mode: ClientPushPortal;
  }) => void,
): Promise<() => void> {
  if (typeof window === 'undefined' || !isVapidKeyConfigured()) {
    return () => {};
  }
  try {
    const messagingMod = await import('firebase/messaging');
    if (!(await messagingMod.isSupported())) return () => {};
    const messaging = messagingMod.getMessaging(app);
    return messagingMod.onMessage(messaging, (payload) => {
      const data = (payload.data || {}) as Record<string, string>;
      const eventId = data.eventId || `${data.orderId || ''}_${payload.messageId || Date.now()}`;
      if (foregroundSeenEvents.has(eventId)) return;
      foregroundSeenEvents.add(eventId);
      if (foregroundSeenEvents.size > 150) {
        const first = foregroundSeenEvents.values().next().value;
        if (first) foregroundSeenEvents.delete(first);
      }

      const mode = (data.mode as ClientPushPortal) || expectedPortal;
      const orderId = data.orderId || '';
      const title = payload.notification?.title || data.title || 'Dera Shanwari Order Alert';
      const body = payload.notification?.body || data.body || 'Tap to view order details.';

      onNotification?.({eventId, title, body, orderId, mode});

      if (getNotificationPermissionState() === 'granted') {
        void showSystemNotification({
          title,
          body,
          tag: eventId,
          orderId: orderId || undefined,
          mode,
          url: orderId
            ? `${window.location.origin}/?mode=${encodeURIComponent(mode)}&orderId=${encodeURIComponent(orderId)}`
            : `${window.location.origin}/?mode=${encodeURIComponent(mode)}`,
        });
      }
    });
  } catch {
    return () => {};
  }
}

/**
 * Triggers server-side FCM notifications for Counter & Owner Admin devices whenever
 * a new Customer Website, WhatsApp Bot, or Waiter order is created.
 */
export async function triggerNewOrderPushNotification(params: {
  orderId: string;
  orderNumber: string;
  orderSource: string;
  orderType?: string;
  customerName?: string;
  idToken?: string | null;
}): Promise<void> {
  if (!params.orderId && !params.orderNumber) return;
  try {
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (params.idToken) {
      headers.Authorization = `Bearer ${params.idToken}`;
    }
    await fetch(apiUrl('/api/push/notify-new-order'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        eventId: `new_order_${params.orderId || params.orderNumber}`,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        orderSource: params.orderSource,
        orderType: params.orderType || 'delivery',
        customerName: params.customerName || '',
      }),
    });
  } catch {
    // Non-blocking: order creation already persisted in Firebase Firestore
  }
}

/**
 * Triggers a targeted customer FCM push notification when an order moves stages
 * (accepted, sent to kitchen / KOT, ready, dispatched, delivered) or when a rider is assigned.
 */
export async function triggerCustomerOrderUpdatePush(params: {
  eventId?: string;
  orderId: string;
  orderNumber: string;
  customerUid?: string | null;
  customerEmail?: string | null;
  statusLabel: string;
  title: string;
  body: string;
  riderName?: string;
  riderPhone?: string;
  trackingUrl?: string;
  idToken?: string | null;
}): Promise<void> {
  if (!params.orderId || !params.idToken) return;
  if (!params.customerUid && !params.customerEmail) return;
  try {
    await fetch(apiUrl('/api/push/notify-customer-order'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        eventId: params.eventId,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        customerUid: params.customerUid || undefined,
        customerEmail: params.customerEmail || undefined,
        statusLabel: params.statusLabel,
        title: params.title,
        body: params.body,
        riderName: params.riderName || undefined,
        riderPhone: params.riderPhone || undefined,
        trackingUrl: params.trackingUrl || undefined,
      }),
    });
  } catch {
    // Non-blocking: publicOrderTracking realtime listener delivers live alerts while open
  }
}

/**
 * Broadcasts a newly published Daily Offer push notification to registered customer devices.
 */
export async function triggerNewOfferPushNotification(params: {
  offerId: string;
  title: string;
  discountedPricePkr?: number;
  regularPricePkr?: number;
  idToken?: string | null;
}): Promise<void> {
  if (!params.offerId || !params.title || !params.idToken) return;
  try {
    await fetch(apiUrl('/api/push/notify-offer'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        eventId: `offer_${params.offerId}`,
        offerId: params.offerId,
        title: params.title,
        discountedPricePkr: params.discountedPricePkr,
        regularPricePkr: params.regularPricePkr,
      }),
    });
  } catch {
    // Non-blocking: live Firestore offer listener updates active customers immediately
  }
}
