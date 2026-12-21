/* Dera Shanwari Offline-First PWA & Background Notification Service Worker */
const APP_CACHE_NAME = 'dera-offline-app-v11';
const MEDIA_CACHE_NAME = 'dera-media-cache-v5';

function getScopeUrl(relativePath) {
  try {
    return new URL(relativePath, self.registration.scope).href;
  } catch {
    return relativePath;
  }
}

const PRECACHE_PATHS = [
  './',
  './index.html',
  './app.js',
  './style.css',
  './manifest.webmanifest',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './apple-touch-icon.png',
  './branding/customer/customer-logo-original.png',
  './branding/counter/counter-icon-192.png',
  './branding/waiter/waiter-icon-192.png',
  './branding/admin/admin-icon-192.png',
  './branding/rider/rider-icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE_NAME).then(async (cache) => {
      await Promise.all(
        PRECACHE_PATHS.map(async (rel) => {
          try {
            const url = getScopeUrl(rel);
            const resp = await fetch(url, {cache: 'no-cache'});
            if (resp && (resp.ok || resp.type === 'opaque')) {
              await cache.put(url, resp.clone());
              if (rel === './' || rel === './index.html') {
                await cache.put(getScopeUrl('./'), resp.clone());
                await cache.put(getScopeUrl('./index.html'), resp.clone());
              }
            }
          } catch {
            // Optional assets (like icons) may not be present on all deployments
          }
        }),
      );
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== APP_CACHE_NAME && k !== MEDIA_CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function shouldBypassNetworkOnly(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  const path = urlObj.pathname.toLowerCase();
  // Never cache Firebase Auth, Firestore, Supabase API, Identity Toolkit, OAuth, Vite dev modules, or backend API routes
  if (
    host.includes('firestore.googleapis.com') ||
    host.includes('identitytoolkit.googleapis.com') ||
    host.includes('securetoken.googleapis.com') ||
    host.includes('firebaseio.com') ||
    host.includes('firebaseapp.com') ||
    host.includes('supabase.co') ||
    host.includes('accounts.google.com') ||
    host.includes('oauth2.googleapis.com') ||
    (host.includes('googleapis.com') && !host.includes('fonts.googleapis.com')) ||
    path.includes('/__/auth/') ||
    path.startsWith('/api/') ||
    path.startsWith('/@vite/') ||
    path.startsWith('/@fs/') ||
    path.startsWith('/@react-refresh') ||
    path.startsWith('/src/') ||
    path.startsWith('/database/') ||
    path.startsWith('/node_modules/') ||
    path.endsWith('.ts') ||
    path.endsWith('.tsx') ||
    urlObj.searchParams.has('import') ||
    path === '/health'
  ) {
    return true;
  }
  return false;
}

function isNetworkFirstCodeAsset(req, urlObj) {
  const pathname = urlObj.pathname.toLowerCase();
  const dest = req.destination;
  return (
    dest === 'script' ||
    dest === 'style' ||
    dest === 'manifest' ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.mjs') ||
    pathname.endsWith('.css') ||
    pathname.endsWith('.html') ||
    pathname.endsWith('manifest.webmanifest')
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let urlObj;
  try {
    urlObj = new URL(req.url);
  } catch {
    return;
  }

  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') return;
  if (shouldBypassNetworkOnly(urlObj)) return;

  const isSameOrigin = urlObj.origin === self.location.origin;

  // Always bypass cache for service worker scripts so updates propagate immediately
  if (
    isSameOrigin &&
    (urlObj.pathname.endsWith('sw-notifications.js') ||
      urlObj.pathname.endsWith('sw.js') ||
      urlObj.pathname.endsWith('firebase-messaging-sw.js'))
  ) {
    return;
  }

  // 1. Network-First (with offline cache fallback) for HTML navigation so fresh deploys activate immediately
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_CACHE_NAME);
        const scopeUrl = getScopeUrl('./');
        const indexUrl = getScopeUrl('./index.html');

        try {
          const fresh = await fetch(req, {cache: 'no-cache'});
          if (fresh && fresh.ok && fresh.type === 'basic') {
            await cache.put(scopeUrl, fresh.clone());
            await cache.put(indexUrl, fresh.clone());
            return fresh;
          }
        } catch {
          // Offline or unreachable — fall back to cached app shell
        }

        const cached =
          (await cache.match(req, {ignoreSearch: true})) ||
          (await cache.match(indexUrl)) ||
          (await cache.match(scopeUrl));
        if (cached) return cached;

        return new Response('Offline — please open once while connected to internet.', {
          status: 503,
          headers: {'Content-Type': 'text/plain; charset=utf-8'},
        });
      })(),
    );
    return;
  }

  // 2. Network-First (with offline cache fallback) for same-origin JS, CSS, and Web App Manifest
  // Prevents stale bundles after deployment while keeping instant offline relaunch working.
  if (isSameOrigin && isNetworkFirstCodeAsset(req, urlObj)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_CACHE_NAME);
        try {
          const fresh = await fetch(req, {cache: 'no-cache'});
          if (fresh && fresh.ok) {
            await cache.put(req, fresh.clone());
            return fresh;
          }
        } catch {
          // Offline or network stall — serve last known good bundle
        }
        const cached = (await cache.match(req)) || (await cache.match(req, {ignoreSearch: true}));
        return cached || new Response('', {status: 504});
      })(),
    );
    return;
  }

  // 3. Cache-First with background refresh for same-origin static icons & branding assets
  if (isSameOrigin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_CACHE_NAME);
        const cached = await cache.match(req);
        const netPromise = fetch(req)
          .then(async (resp) => {
            if (resp && resp.ok) {
              await cache.put(req, resp.clone());
            }
            return resp;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(netPromise);
          return cached;
        }
        const fresh = await netPromise;
        return fresh || new Response('', {status: 504});
      })(),
    );
    return;
  }

  // 4. Cache-First for Dish Images & Google Fonts (so menu photos & fonts load offline)
  const isCacheableMedia =
    req.destination === 'image' ||
    req.destination === 'font' ||
    req.destination === 'style' ||
    urlObj.hostname.includes('fonts.googleapis.com') ||
    urlObj.hostname.includes('fonts.gstatic.com') ||
    urlObj.hostname.includes('botline-media.s3');

  if (isCacheableMedia) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp && (resp.ok || resp.type === 'opaque')) {
            await cache.put(req, resp.clone());
          }
          return resp;
        } catch {
          return new Response('', {status: 504});
        }
      })(),
    );
  }
});

const seenPushEventIds = new Set();

function getPortalIcon(mode) {
  if (mode === 'rider') return './branding/rider/rider-icon-192.png';
  if (mode === 'counter') return './branding/counter/counter-icon-192.png';
  if (mode === 'waiter') return './branding/waiter/waiter-icon-192.png';
  if (mode === 'admin') return './branding/admin/admin-icon-192.png';
  return './pwa-192x192.png';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const mode = data.mode || (data.type === 'rider_assignment' ? 'rider' : 'admin');
  const orderId = data.orderId || '';
  const targetUrl =
    data.url ||
    data.targetUrl ||
    (orderId
      ? `./?mode=${encodeURIComponent(mode)}&orderId=${encodeURIComponent(orderId)}`
      : `./?mode=${encodeURIComponent(mode)}`);

  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((clientList) => {
      // Prefer an already-open window on the matching portal mode
      let matchedClient = null;
      for (const client of clientList) {
        try {
          const cUrl = new URL(client.url);
          const cMode = cUrl.searchParams.get('mode') || '';
          if (cMode === mode) {
            matchedClient = client;
            break;
          }
        } catch {
          // ignore malformed url
        }
      }
      if (matchedClient && 'focus' in matchedClient) {
        return matchedClient.focus().then(() => {
          if (orderId) {
            matchedClient.postMessage({
              type: 'NOTIFICATION_ORDER_CLICK',
              orderId,
              mode,
            });
          }
        });
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(getScopeUrl(targetUrl));
      }
      const fallbackClient = clientList[0];
      if (fallbackClient && 'focus' in fallbackClient) {
        return fallbackClient.focus().then(() => {
          if (orderId) {
            fallbackClient.postMessage({
              type: 'NOTIFICATION_ORDER_CLICK',
              orderId,
              mode,
            });
          }
        });
      }
      return undefined;
    }),
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {title: 'Dera Shanwari Alert', body: event.data.text()};
  }
  const notif = payload.notification || {};
  const data = payload.data || {};
  const eventId = data.eventId || payload.eventId || '';
  if (eventId) {
    if (seenPushEventIds.has(eventId)) return;
    seenPushEventIds.add(eventId);
    if (seenPushEventIds.size > 150) {
      const first = seenPushEventIds.values().next().value;
      if (first) seenPushEventIds.delete(first);
    }
  }

  const orderId = data.orderId || '';
  const mode = data.mode || (data.type === 'rider_assignment' ? 'rider' : 'admin');
  const title = notif.title || payload.title || 'Dera Shanwari Order Alert';
  const body = notif.body || payload.body || 'Tap to view order details.';
  const portalIcon = getPortalIcon(mode);
  const deepUrl = orderId
    ? `./?mode=${encodeURIComponent(mode)}&orderId=${encodeURIComponent(orderId)}`
    : data.targetUrl || data.url || `./?mode=${encodeURIComponent(mode)}`;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: portalIcon,
      badge: portalIcon,
      tag: eventId || payload.tag || (orderId ? `dera-${mode}-${orderId}` : `dera-${mode}-alert`),
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 120, 300, 120, 300],
      data: {...data, orderId, mode, url: deepUrl, targetUrl: deepUrl},
    }),
  );
});
