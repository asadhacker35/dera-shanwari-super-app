/* Firebase Cloud Messaging Background Service Worker for Dera Shanwari Rider & Ops */
const seenFcmEvents = new Set();

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {notification: {title: 'Dera Shanwari Rider', body: event.data.text()}};
  }
  const notif = payload.notification || {};
  const data = payload.data || {};
  const eventId = data.eventId || '';
  if (eventId) {
    if (seenFcmEvents.has(eventId)) return;
    seenFcmEvents.add(eventId);
    if (seenFcmEvents.size > 100) {
      const first = seenFcmEvents.values().next().value;
      if (first) seenFcmEvents.delete(first);
    }
  }

  const orderId = data.orderId || '';
  const mode = data.mode || 'rider';
  const targetUrl = orderId
    ? `./?mode=${encodeURIComponent(mode)}&orderId=${encodeURIComponent(orderId)}`
    : `./?mode=${encodeURIComponent(mode)}`;

  event.waitUntil(
    self.registration.showNotification(notif.title || 'New Delivery Assigned', {
      body: notif.body || 'Tap to open and accept your Dera Shanwari order.',
      icon: './branding/rider/rider-icon-192.png',
      badge: './branding/rider/rider-icon-192.png',
      tag: eventId || (orderId ? `dera-rider-${orderId}` : 'dera-rider-push'),
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 120, 300, 120, 300],
      data: {...data, orderId, mode, url: targetUrl},
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const orderId = data.orderId || '';
  const mode = data.mode || 'rider';
  const targetUrl =
    data.url ||
    (orderId
      ? `./?mode=${encodeURIComponent(mode)}&orderId=${encodeURIComponent(orderId)}`
      : `./?mode=${encodeURIComponent(mode)}`);

  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (orderId) {
            client.postMessage({type: 'NOTIFICATION_ORDER_CLICK', orderId, mode});
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
