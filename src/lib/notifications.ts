export type SystemNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

let swRegPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function isMobileOrRestrictedNotificationEnv(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
}

export function getNotificationPermissionState(): SystemNotificationPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    return Notification.permission as SystemNotificationPermission;
  } catch {
    return 'unsupported';
  }
}

export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return null;
  }
  if (swRegPromise) return swRegPromise;

  swRegPromise = (async () => {
    try {
      const existing = await navigator.serviceWorker.getRegistration('./sw-notifications.js');
      if (existing) return existing;
      const reg = await navigator.serviceWorker.register('./sw-notifications.js', {scope: './'});
      return reg;
    } catch {
      try {
        const ready = await navigator.serviceWorker.ready;
        return ready || null;
      } catch {
        return null;
      }
    }
  })();

  return swRegPromise;
}

export async function requestSystemNotificationPermission(): Promise<SystemNotificationPermission> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      void registerNotificationServiceWorker();
    }
    return result as SystemNotificationPermission;
  } catch {
    return getNotificationPermissionState();
  }
}

export interface SystemNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  orderId?: string;
  mode?: 'admin' | 'counter' | 'waiter' | 'rider' | 'customer';
}

export async function showSystemNotification(payload: SystemNotificationPayload): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  try {
    if (Notification.permission !== 'granted') {
      return false;
    }
  } catch {
    return false;
  }

  const notifIcon =
    payload.mode === 'rider'
      ? './branding/rider/rider-icon-192.png'
      : payload.mode === 'counter'
        ? './branding/counter/counter-icon-192.png'
        : payload.mode === 'waiter'
          ? './branding/waiter/waiter-icon-192.png'
          : payload.mode === 'customer'
            ? './branding/customer/customer-icon-192.png'
            : './branding/admin/admin-icon-192.png';

  const options: NotificationOptions & {vibrate?: number[]; renotify?: boolean} = {
    body: payload.body,
    icon: notifIcon,
    badge: notifIcon,
    tag: payload.tag || `dera-alert-${Date.now()}`,
    renotify: true,
    requireInteraction: true,
    vibrate: [280, 120, 280, 120, 280],
    data: {
      url: payload.url || window.location.href,
      orderId: payload.orderId,
      mode: payload.mode || 'admin',
    },
  };

  try {
    let reg = await registerNotificationServiceWorker();
    if ((!reg || !reg.active) && 'serviceWorker' in navigator) {
      const readyReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (readyReg) reg = readyReg;
    }
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(payload.title, options);
      return true;
    }
  } catch {
    // Fall through safely
  }

  // Android Chrome strictly prohibits `new Notification(...)` and requires ServiceWorkerRegistration.showNotification().
  if (isMobileOrRestrictedNotificationEnv()) {
    return false;
  }

  try {
    const n = new Notification(payload.title, {
      body: payload.body,
      tag: options.tag,
      requireInteraction: true,
    });
    n.onclick = () => {
      window.focus();
      if (payload.orderId) {
        window.dispatchEvent(
          new CustomEvent('dera-notification-order-click', {
            detail: {orderId: payload.orderId, mode: payload.mode || 'admin'},
          }),
        );
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
