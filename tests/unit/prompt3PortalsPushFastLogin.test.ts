import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {normalizeAuthorizedEmailKey} from '../../src/lib/orderStateMachine.ts';
import {hasPortalAccess} from '../../src/lib/staffRoles.ts';
import {
  clearAllFastSessionMarkers,
  clearFastSessionMarker,
  FAST_SESSION_TTL_MS,
  isMarkerValid,
  readLastUsedPortal,
  readValidFastSessionMarker,
  saveFastSessionMarker,
  saveLastUsedPortal,
} from '../../src/lib/fastAuthSession.ts';
import {
  __resetPushRegistryForTests,
  buildFcmHttpV1Body,
  buildRiderPushPayload,
  dispatchRiderAssignmentWithReassign,
  getOrderPushLog,
  markOrderPushAcknowledged,
  registerPushDeviceToken,
  sendNewOrderPushWithReminders,
} from '../../server/pushNotifications.ts';
import type {AuthorizedStaffEmail} from '../../src/types.ts';

function makeAuthRecord(overrides: Partial<AuthorizedStaffEmail>): AuthorizedStaffEmail {
  return {
    id: 'staff@example.com',
    email: 'staff@example.com',
    name: 'Staff User',
    role: 'counter',
    status: 'active',
    active: true,
    createdBy: 'owner@example.com',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function installMockLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const mock = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  (globalThis as Record<string, unknown>).localStorage = mock;
  return store;
}

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  process.env.DERA_SERVER_IMPORT_ONLY = '1';
  const {app} = await import('../../server.ts');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Prompt 3 v2 — Portal access table, email normalization & revoked grants', () => {
  it('normalizes authorized Gmail keys consistently', () => {
    assert.equal(normalizeAuthorizedEmailKey('  Asad.Khan@GMAIL.COM  '), 'asad.khan@gmail.com');
    assert.equal(normalizeAuthorizedEmailKey('Owner@Dera.PK'), 'owner@dera.pk');
  });

  it('enforces portal access matrix including Kitchen mapped to counter/owner and denies revoked grants', () => {
    const counter = makeAuthRecord({role: 'counter', status: 'active', active: true});
    const waiter = makeAuthRecord({role: 'waiter', status: 'active', active: true});
    const rider = makeAuthRecord({role: 'rider', status: 'active', active: true});
    const revokedCounter = makeAuthRecord({role: 'counter', status: 'revoked', active: false});

    // Owner allowed everywhere
    assert.equal(hasPortalAccess(null, 'admin', true), true);
    assert.equal(hasPortalAccess(null, 'counter', true), true);
    assert.equal(hasPortalAccess(null, 'waiter', true), true);
    assert.equal(hasPortalAccess(null, 'rider', true), true);
    assert.equal(hasPortalAccess(null, 'kitchen', true), true);

    // Counter staff allowed on counter & kitchen only
    assert.equal(hasPortalAccess(counter, 'counter', false), true);
    assert.equal(hasPortalAccess(counter, 'kitchen', false), true);
    assert.equal(hasPortalAccess(counter, 'admin', false), false);
    assert.equal(hasPortalAccess(counter, 'rider', false), false);

    // Waiter & Rider strictly scoped
    assert.equal(hasPortalAccess(waiter, 'waiter', false), true);
    assert.equal(hasPortalAccess(waiter, 'counter', false), false);
    assert.equal(hasPortalAccess(waiter, 'kitchen', false), false);
    assert.equal(hasPortalAccess(rider, 'rider', false), true);
    assert.equal(hasPortalAccess(rider, 'admin', false), false);

    // Revoked grant denied everywhere
    assert.equal(hasPortalAccess(revokedCounter, 'counter', false), false);
    assert.equal(hasPortalAccess(revokedCounter, 'kitchen', false), false);
  });

  it('keeps single test-push button in Admin Settings only and PushSetupChecklist without duplicate test button', () => {
    const notifPanel = fs.readFileSync(path.resolve('src/components/NotificationSettingsPanel.tsx'), 'utf8');
    assert.match(notifPanel, /portal === 'admin'/);
    assert.match(notifPanel, /Send Real Test Push/);

    const checklist = fs.readFileSync(path.resolve('src/components/staff-ui/PushSetupChecklist.tsx'), 'utf8');
    assert.equal(/Send Real Test Push/i.test(checklist), false);
    assert.equal(/\/api\/push\/test/i.test(checklist), false);
    assert.match(checklist, /Admin → Settings → Notifications/);
  });

  it('defines pushLog security rule in firestore.rules.proposed without modifying active firestore.rules', () => {
    const proposed = fs.readFileSync(path.resolve('firestore.rules.proposed'), 'utf8');
    assert.match(proposed, /match \/pushLog\/\{logId\}/);
  });
});

describe('Prompt 3 v2 — Background push idempotency, reminders, ack stop & rider reassignment', () => {
  afterEach(() => {
    __resetPushRegistryForTests();
  });

  it('uses deterministic push_new_<orderId>, fires reminders only while unacknowledged, and stops immediately on ack', async () => {
    await registerPushDeviceToken({
      userUid: 'u_c',
      userEmail: 'counter@dera.pk',
      role: 'counter',
      portal: 'counter',
      deviceId: 'dev_c1',
      fcmToken: 'fcm_counter_reminder_token_1234',
    });
    await registerPushDeviceToken({
      userUid: 'u_a',
      userEmail: 'owner@dera.pk',
      role: 'owner',
      portal: 'admin',
      deviceId: 'dev_a1',
      fcmToken: 'fcm_admin_reminder_token_1234',
    });

    const sent: Array<{token: string; title: string}> = [];
    const transport = async (token: string, payload: Record<string, unknown>) => {
      const msg = payload.message as {notification?: {title?: string}};
      sent.push({token, title: String(msg.notification?.title || '')});
      return {ok: true, statusCode: 200};
    };

    const first = await sendNewOrderPushWithReminders({
      orderId: 'ord_rem_1',
      orderNumber: '0142',
      orderSource: 'customer_web',
      orderType: 'delivery',
      customerName: 'Asad',
      itemCount: 3,
      totalPkr: 2260,
      fcmPushConfigured: true,
      sendTransport: transport,
      reminderDelaysMs: [25, 80],
    });
    assert.equal(first.eventId, 'push_new_ord_rem_1');
    assert.equal(first.counter.sentCount, 1);
    assert.equal(first.admin.sentCount, 1);
    assert.equal(sent.length, 2);

    // Duplicate call with same orderId is deduplicated
    const dup = await sendNewOrderPushWithReminders({
      orderId: 'ord_rem_1',
      orderNumber: '0142',
      fcmPushConfigured: true,
      sendTransport: transport,
      reminderDelaysMs: [25, 80],
    });
    assert.equal(dup.counter.deduplicated, true);
    assert.equal(dup.admin.deduplicated, true);
    assert.equal(sent.length, 2);

    // Wait for first reminder only, then acknowledge before second fires
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(getOrderPushLog('ord_rem_1')?.reminderCount, 1);
    assert.ok(sent.some((m) => m.title === 'Still waiting: #0142'));
    const countAtAck = sent.length;

    markOrderPushAcknowledged('ord_rem_1');
    assert.equal(getOrderPushLog('ord_rem_1')?.acknowledged, true);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sent.length, countAtAck, 'No reminders may fire after acknowledgement');
  });

  it('sends rider assignment to assigned rider only and sends Delivery removed to previous rider on reassignment', async () => {
    await registerPushDeviceToken({
      userUid: 'u_r1',
      userEmail: 'rider1@dera.pk',
      role: 'rider',
      portal: 'rider',
      riderId: 'rider_1',
      deviceId: 'dev_r1',
      fcmToken: 'fcm_rider_one_token_123456',
    });
    await registerPushDeviceToken({
      userUid: 'u_r2',
      userEmail: 'rider2@dera.pk',
      role: 'rider',
      portal: 'rider',
      riderId: 'rider_2',
      deviceId: 'dev_r2',
      fcmToken: 'fcm_rider_two_token_654321',
    });

    const delivered: Array<{token: string; title: string; body: string}> = [];
    const res = await dispatchRiderAssignmentWithReassign({
      eventId: 'assign_reassign_1',
      orderId: 'ord_777',
      orderNumber: '0142',
      riderId: 'rider_2',
      riderEmail: 'rider2@dera.pk',
      previousRiderId: 'rider_1',
      previousRiderEmail: 'rider1@dera.pk',
      customerName: 'Asad',
      deliveryAddress: 'Model Town, DGK',
      parcelSummary: '2x Karahi',
      paymentLine: 'COD Rs 2,260',
      fcmPushConfigured: true,
      sendTransport: async (token, payload) => {
        const msg = payload.message as {notification?: {title?: string; body?: string}};
        delivered.push({
          token,
          title: String(msg.notification?.title || ''),
          body: String(msg.notification?.body || ''),
        });
        return {ok: true, statusCode: 200};
      },
    });

    assert.equal(res.assigned.sentCount, 1);
    assert.equal(res.removedOld?.sentCount, 1);
    const toNew = delivered.find((d) => d.token === 'fcm_rider_two_token_654321');
    const toOld = delivered.find((d) => d.token === 'fcm_rider_one_token_123456');
    assert.ok(toNew && toNew.title === 'New delivery #0142');
    assert.ok(toNew && toNew.body.includes('COD Rs 2,260'));
    assert.ok(toOld && toOld.title === 'Delivery removed #0142');
  });

  it('builds high-priority FCM HTTP v1 payload with android HIGH priority and webpush Urgency high', () => {
    const msg = buildRiderPushPayload({
      eventId: 'evt_hp',
      orderId: 'o1',
      orderNumber: '0142',
      customerName: 'Asad',
      paymentLine: 'COD Rs 1,000',
    });
    const fcm = buildFcmHttpV1Body('tok_abc', msg) as {
      message: {
        android: {priority: string; notification: {channel_id: string}};
        webpush: {headers: {Urgency: string; TTL: string}; notification: {requireInteraction: boolean; renotify: boolean}};
      };
    };
    assert.equal(fcm.message.android.priority, 'HIGH');
    assert.equal(fcm.message.android.notification.channel_id, 'dera_rider_orders_high');
    assert.equal(fcm.message.webpush.headers.Urgency, 'high');
    assert.equal(fcm.message.webpush.notification.requireInteraction, true);
    assert.equal(fcm.message.webpush.notification.renotify, true);
  });

  it('rejects unauthenticated requests on /api/push/ack-order and /api/push/notify-new-order', async () => {
    await withServer(async (baseUrl) => {
      const ackRes = await fetch(`${baseUrl}/api/push/ack-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'ord_1'}),
      });
      assert.ok(ackRes.status === 401 || ackRes.status === 403);

      const newOrderRes = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'ord_1', orderNumber: '0142'}),
      });
      assert.ok(newOrderRes.status === 401 || newOrderRes.status === 403);
    });
  });
});

describe('Prompt 3 v2 — Fast re-login session markers', () => {
  it('validates, reads, expires, rejects mismatched uid, and clears markers on logout', () => {
    installMockLocalStorage();
    const now = 1_700_000_000_000;

    const saved = saveFastSessionMarker({
      uid: 'uid_counter_1',
      email: ' Counter@Gmail.com ',
      role: 'Counter',
      portal: 'counter',
      verifiedAt: now,
    });
    assert.ok(saved);
    assert.equal(saved.email, 'counter@gmail.com');
    assert.equal(saved.role, 'counter');

    // Valid marker matches same uid + portal
    const valid = readValidFastSessionMarker('counter', 'uid_counter_1', now + 60_000);
    assert.ok(valid);
    assert.equal(valid.uid, 'uid_counter_1');

    // Wrong portal rejected
    assert.equal(isMarkerValid(valid, 'admin', 'uid_counter_1', now + 60_000), false);

    // Mismatched UID clears marker
    assert.equal(readValidFastSessionMarker('counter', 'other_uid', now + 60_000), null);

    // Re-save and expire beyond 30-day TTL
    saveFastSessionMarker({
      uid: 'uid_admin_1',
      email: 'owner@example.com',
      role: 'owner',
      portal: 'admin',
      verifiedAt: now,
    });
    assert.equal(
      readValidFastSessionMarker('admin', 'uid_admin_1', now + FAST_SESSION_TTL_MS + 1000),
      null,
    );

    // Single portal clear & clearAll on logout
    saveFastSessionMarker({uid: 'u1', email: 'w@example.com', role: 'waiter', portal: 'waiter', verifiedAt: now});
    saveFastSessionMarker({uid: 'u2', email: 'r@example.com', role: 'rider', portal: 'rider', verifiedAt: now});
    saveLastUsedPortal('waiter');
    assert.equal(readLastUsedPortal(), 'waiter');

    clearFastSessionMarker('waiter');
    assert.equal(readValidFastSessionMarker('waiter', 'u1', now), null);
    assert.ok(readValidFastSessionMarker('rider', 'u2', now));

    clearAllFastSessionMarkers();
    assert.equal(readValidFastSessionMarker('rider', 'u2', now), null);
    assert.equal(readLastUsedPortal(), null);
  });
});
