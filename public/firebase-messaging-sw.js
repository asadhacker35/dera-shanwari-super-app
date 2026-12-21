/* Firebase Cloud Messaging Background Service Worker for Dera Shanwari Rider, Counter & Admin */
const seenFcmEvents = new Set();

function getPortalIcon(mode) {
  if (mode === 'rider') return './branding/rider/rider-icon-192.png';
  if (mode === 'counter') return './branding/counter/counter-icon-192.png';
  if (mode === 'waiter') return './branding/waiter/waiter-icon-192.png';
  if (mode === 'admin') return './branding/admin/admin-icon-192.png';
  return './pwa-192x192.png';
}

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {notification: {title: 'Dera Shanwari Alert', body: event.data.text()}};
  }
  const notif = payload.notification || {};
  const data = payload.data || {};
  const eventId = data.eventId || '';
  if (eventId) {
    if (seenFcmEvents.has(eventId)) return;
    seenFcmEvents.add(eventId);
    if (seenFcmEvents.size > 150) {
      const first = seenFcmEvents.values().next().value;
      if (first) seenFcmEvents.delete(first);
    }
  }

  const orderId = data.orderId || '';
  const mode = data.mode || (data.type === 'rider_assignment' ? 'rider' : 'admin');
  const icon = getPortalIcon(mode);
  const targetUrl = orderId
    ? `./?mode=${encodeURIComponent(mode)}&orderId=${encodeURIComponent(orderId)}`
    : data.targetUrl || data.url || `./?mode=${encodeURIComponent(mode)}`;

  event.waitUntil(
    self.registration.showNotification(notif.title || 'Dera Shanwari Order Alert', {
      body: notif.body || 'Tap to open order details.',
      icon,
      badge: icon,
      tag: eventId || (orderId ? `dera-${mode}-${orderId}` : `dera-${mode}-push`),
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 120, 300, 120, 300],
      data: {...data, orderId, mode, url: targetUrl, targetUrl},
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const orderId = data.orderId || '';
  const mode = data.mode || (data.type === 'rider_assignment' ? 'rider' : 'admin');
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
          if (cUrl.searchParams.get('mode') === mode) {
            matchedClient = client;
            break;
          }
        } catch {
          // ignore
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
        return self.clients.openWindow(new URL(targetUrl, self.registration.scope).href);
      }
      return undefined;
    }),
  );
});
