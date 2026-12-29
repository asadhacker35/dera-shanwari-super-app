/* Dera Shanwari Offline-First PWA & Background Notification Service Worker (SINGLE SW) */
const APP_CACHE_NAME = 'dera-offline-app-v16';
const ASSET_CACHE_NAME = 'dera-hashed-assets-v2';
const MEDIA_CACHE_NAME = 'dera-media-cache-v6';
const KEEP_CACHES = new Set([APP_CACHE_NAME, ASSET_CACHE_NAME, MEDIA_CACHE_NAME]);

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
  './manifest.webmanifest',
  './manifests/admin.webmanifest',
  './manifests/counter.webmanifest',
  './manifests/waiter.webmanifest',
  './manifests/rider.webmanifest',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './apple-touch-icon.png',
  './branding/admin/admin-icon-192.png',
  './branding/counter/counter-icon-192.png',
  './branding/waiter/waiter-icon-192.png',
  './branding/rider/rider-icon-192.png',
];

const PRECACHE_BUILD_ASSETS = []; /* __DERA_BUILD_ASSETS__ */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (typeof caches === 'undefined' || !caches.open) return;
      const cache = await caches.open(APP_CACHE_NAME);
      await Promise.all(
        PRECACHE_PATHS.map(async (rel) => {
          try {
            const url = getScopeUrl(rel);
            const resp = await fetch(url, {cache: 'no-cache'});
            if (resp && resp.ok) {
              await cache.put(url, resp.clone());
              if (rel === './' || rel === './index.html') {
                await cache.put(getScopeUrl('./'), resp.clone());
                await cache.put(getScopeUrl('./index.html'), resp.clone());
              }
            }
          } catch {
            // Optional assets may be absent in some environments
          }
        }),
      );
      if (Array.isArray(PRECACHE_BUILD_ASSETS) && PRECACHE_BUILD_ASSETS.length > 0) {
        const assetCache = await caches.open(ASSET_CACHE_NAME);
        await Promise.all(
          PRECACHE_BUILD_ASSETS.map(async (rel) => {
            try {
              const url = getScopeUrl(rel);
              const existing = await assetCache.match(url);
              if (existing && existing.ok) return;
              const resp = await fetch(url, {cache: 'force-cache'});
              if (resp && resp.ok) {
                await assetCache.put(url, resp.clone());
              }
            } catch {
              // Individual optional chunk failed — continue precaching remaining assets
            }
          }),
        );
      }
    })(),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
          const keys = await caches.keys();
          await Promise.all(
            (keys || [])
              .filter((k) => !KEEP_CACHES.has(k))
              .map((k) => caches.delete(k)),
          );
        }
      } catch {
        // Ignore cache cleanup errors
      }
      await self.clients.claim();
    })(),
  );
});

function shouldBypassNetworkOnly(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  const path = urlObj.pathname.toLowerCase();
  // Never cache Firebase Auth, Firestore, Identity Toolkit, OAuth, version.json, Vite dev modules, or backend API routes
  if (
    host.includes('firestore.googleapis.com') ||
    host.includes('identitytoolkit.googleapis.com') ||
    host.includes('securetoken.googleapis.com') ||
    host.includes('firebaseio.com') ||
    host.includes('firebaseapp.com') ||
    host.includes('accounts.google.com') ||
    host.includes('oauth2.googleapis.com') ||
    (host.includes('googleapis.com') && !host.includes('fonts.googleapis.com')) ||
    path.includes('/__/auth/') ||
    path.startsWith('/api/') ||
    path.startsWith('/@vite/') ||
    path.startsWith('/@fs/') ||
    path.startsWith('/@react-refresh') ||
    path.startsWith('/src/') ||
    path.startsWith('/node_modules/') ||
    path.endsWith('/version.json') ||
    path === '/version.json' ||
    path.endsWith('.ts') ||
    path.endsWith('.tsx') ||
    urlObj.searchParams.has('import') ||
    path === '/health'
  ) {
    return true;
  }
  return false;
}

function isHashedAsset(urlObj) {
  const p = urlObj.pathname;
  return (
    p.includes('/assets/') &&
    (p.endsWith('.js') || p.endsWith('.css') || p.endsWith('.woff2') || p.endsWith('.woff') || p.endsWith('.png') || p.endsWith('.jpg') || p.endsWith('.svg'))
  );
}

// 1x1 transparent PNG so unreachable external dish images fall back cleanly without 504 console spam
const TRANSPARENT_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function emptyImageFallback() {
  try {
    const bin = atob(TRANSPARENT_PNG_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, {status: 200, headers: {'Content-Type': 'image/png'}});
  } catch {
    return new Response('', {status: 204});
  }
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

  // Never intercept service worker scripts or manifest
  if (
    isSameOrigin &&
    (urlObj.pathname.endsWith('sw-notifications.js') ||
      urlObj.pathname.endsWith('sw.js') ||
      urlObj.pathname.endsWith('.webmanifest'))
  ) {
    return;
  }

  // 1. Network-First (with offline cache fallback) for navigation requests
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = typeof caches !== 'undefined' ? await caches.open(APP_CACHE_NAME) : null;
        const scopeUrl = getScopeUrl('./');
        const indexUrl = getScopeUrl('./index.html');

        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 3500);
          let fresh;
          try {
            fresh = await fetch(req, {cache: 'no-cache', signal: controller.signal});
          } finally {
            clearTimeout(timeoutId);
          }
          if (fresh && fresh.ok && fresh.type === 'basic' && cache) {
            await cache.put(scopeUrl, fresh.clone());
            await cache.put(indexUrl, fresh.clone());
            return fresh;
          }
          if (fresh && fresh.ok) return fresh;
        } catch {
          // Offline — fall back to cached app shell
        }

        if (cache) {
          const cached =
            (await cache.match(req, {ignoreSearch: true})) ||
            (await cache.match(indexUrl)) ||
            (await cache.match(scopeUrl));
          if (cached) return cached;
        }

        return new Response('Offline — please reconnect to load Dera Shanwari.', {
          status: 503,
          headers: {'Content-Type': 'text/plain; charset=utf-8'},
        });
      })(),
    );
    return;
  }

  // 2. Cache-First for immutable hashed assets under /assets/
  if (isSameOrigin && isHashedAsset(urlObj)) {
    event.respondWith(
      (async () => {
        if (typeof caches === 'undefined') return fetch(req);
        try {
          const cache = await caches.open(ASSET_CACHE_NAME);
          const cached = await cache.match(req);
          if (cached) return cached;
          const fresh = await fetch(req);
          if (fresh && fresh.ok) {
            try {
              await cache.put(req, fresh.clone());
            } catch {
              // ignore cache storage quota/type errors — still return fresh response
            }
          }
          return fresh;
        } catch {
          return fetch(req).catch(() => new Response('', {status: 504}));
        }
      })(),
    );
    return;
  }

  // 3. Stale-while-revalidate for same-origin static icons & branding (never swallow valid response on cache error)
  if (isSameOrigin) {
    event.respondWith(
      (async () => {
        let cache = null;
        try {
          if (typeof caches !== 'undefined') cache = await caches.open(APP_CACHE_NAME);
        } catch {
          cache = null;
        }
        const cached = cache ? await cache.match(req).catch(() => null) : null;
        const netPromise = fetch(req)
          .then(async (resp) => {
            if (resp && resp.ok && cache) {
              try {
                await cache.put(req, resp.clone());
              } catch {
                // never reject network promise on cache write failure
              }
            }
            return resp;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(netPromise);
          return cached;
        }
        const networkResp = await netPromise;
        if (networkResp) return networkResp;
        return new Response('', {status: 504});
      })(),
    );
    return;
  }

  // 4. Cache-First for external fonts & dish images (never return 504 on missing external images)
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
        let cache = null;
        try {
          if (typeof caches !== 'undefined') cache = await caches.open(MEDIA_CACHE_NAME);
        } catch {
          cache = null;
        }
        const cached = cache ? await cache.match(req).catch(() => null) : null;
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp && (resp.ok || resp.type === 'opaque') && cache) {
            try {
              await cache.put(req, resp.clone());
            } catch {
              // ignore cache storage errors
            }
          }
          return resp && resp.ok ? resp : req.destination === 'image' ? emptyImageFallback() : resp;
        } catch {
          return req.destination === 'image'
            ? emptyImageFallback()
            : new Response('', {status: 200, headers: {'Content-Type': 'text/css'}});
        }
      })(),
    );
  }
});

const seenPushEventIds = new Set();

function getPortalIcon(mode) {
  if (mode === 'rider') return './branding/rider/rider-icon-192.png';
  if (mode === 'counter' || mode === 'kitchen') return './branding/counter/counter-icon-192.png';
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
      let matchedClient = null;
      for (const client of clientList) {
        try {
          const cUrl = new URL(client.url);
          if ((cUrl.searchParams.get('mode') || '') === mode) {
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
            matchedClient.postMessage({type: 'NOTIFICATION_ORDER_CLICK', orderId, mode});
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
            fallbackClient.postMessage({type: 'NOTIFICATION_ORDER_CLICK', orderId, mode});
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
