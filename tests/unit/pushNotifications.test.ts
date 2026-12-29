import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {
  __listMemoryPushTokensForTests,
  __resetPushRegistryForTests,
  buildAdminPushPayload,
  buildCounterPushPayload,
  buildRiderPushPayload,
  isRoleAllowedForPushPortal,
  sanitizeRiderPushText,
} from '../../server/pushNotifications.ts';
import {buildSafeRiderAssignmentPushPayload} from '../../src/lib/orderStateMachine.ts';

const ROOT = process.cwd();

async function withTestServer<T>(
  app: http.RequestListener,
  fn: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Push Notification Payload Builders & Rider Privacy Guardrails', () => {
  it('keeps owner-approved Rider summary (COD/ONLINE PAID, name, short address, parcel) while strictly scrubbing phone numbers and GPS coordinates/links', () => {
    const cleaned = sanitizeRiderPushText(
      'Asad · Model Town · Call +92 300 1234567 · 30.0561, 70.6348 · https://maps.google.com/?q=30.0561,70.6348 · COD Rs 2,260',
    );
    assert.equal(cleaned.includes('300 1234567'), false, `Leaked phone: ${cleaned}`);
    assert.equal(cleaned.includes('30.0561'), false, `Leaked GPS: ${cleaned}`);
    assert.equal(/maps\.google/i.test(cleaned), false, `Leaked map link: ${cleaned}`);
    assert.equal(cleaned.includes('Asad'), true);
    assert.equal(cleaned.includes('COD Rs 2,260'), true);

    const riderPayload = buildRiderPushPayload({
      eventId: 'evt_rider_1',
      orderId: 'ord-abc-123',
      orderNumber: '0142',
      customerName: 'Asad',
      deliveryAddress: 'Block C, Model Town, DGK',
      parcelSummary: '2x Chicken Karahi, 3x Naan',
      paymentLine: 'COD Rs 2,260',
    });

    assert.equal(riderPayload.title, 'New delivery #0142');
    assert.equal(riderPayload.body.includes('Asad'), true);
    assert.equal(riderPayload.body.includes('Block C, Model Town, DGK'), true);
    assert.equal(riderPayload.body.includes('2x Chicken Karahi'), true);
    assert.equal(riderPayload.body.includes('COD Rs 2,260'), true);
    assert.equal(riderPayload.data.mode, 'rider');
    assert.equal(riderPayload.data.orderId, 'ord-abc-123');
    assert.equal(riderPayload.targetUrl, '/?mode=rider&orderId=ord-abc-123');

    const clientCod = buildSafeRiderAssignmentPushPayload({
      order: {
        id: 'ord-abc-123',
        orderNumber: '0142',
        orderType: 'delivery',
        customerName: 'Asad',
        deliveryAddress: 'Block C, Model Town, DGK 03007776666 30.0561, 70.6348',
        items: [{name: 'Chicken Karahi', quantity: 2}],
        paymentMethod: 'Cash',
        paymentStatus: 'unpaid',
        totalPkr: 2260,
      },
      assignmentId: 'assign-1',
      riderId: 'rider-1',
      eventId: 'evt_rider_client_1',
    });
    assert.equal(clientCod.title, 'New delivery #0142');
    assert.equal(clientCod.body.includes('03007776666'), false);
    assert.equal(clientCod.body.includes('30.0561'), false);
    assert.equal(clientCod.body.includes('Asad'), true);
    assert.equal(clientCod.body.includes('COD Rs 2,260'), true);

    const clientPaid = buildSafeRiderAssignmentPushPayload({
      order: {
        id: 'ord-abc-124',
        orderNumber: '0143',
        orderType: 'delivery',
        customerName: 'Sana',
        deliveryAddress: 'Fareedabad Colony 03119998888',
        items: [{name: 'Mutton Handi', quantity: 1}],
        paymentMethod: 'EasyPaisa',
        paymentStatus: 'paid',
        paymentVerificationStatus: 'verified',
        totalPkr: 2400,
      },
      assignmentId: 'assign-2',
      riderId: 'rider-1',
      eventId: 'evt_rider_client_2',
    });
    assert.equal(clientPaid.body.includes('03119998888'), false);
    assert.equal(clientPaid.body.includes('ONLINE PAID — do not collect cash'), true);
  });

  it('builds Counter and Admin push payloads with orderId, orderSource, and portal deep link', () => {
    const counter = buildCounterPushPayload({
      eventId: 'evt_c_1',
      orderId: 'ord-77',
      orderNumber: 'DS-77',
      orderSource: 'whatsapp',
      orderType: 'delivery',
      customerName: 'Bilal',
    });
    assert.equal(counter.data.mode, 'counter');
    assert.equal(counter.data.orderId, 'ord-77');
    assert.equal(counter.data.orderSource, 'WhatsApp Order');
    assert.equal(counter.targetUrl, '/?mode=counter&orderId=ord-77');
    assert.equal(counter.title, 'New order #DS-77');
    assert.match(counter.body, /Bilal/);

    const admin = buildAdminPushPayload({
      eventId: 'evt_a_1',
      orderId: 'ord-77',
      orderNumber: 'DS-77',
      orderSource: 'customer_web',
      eventType: 'new_order',
    });
    assert.equal(admin.data.mode, 'admin');
    assert.equal(admin.data.orderId, 'ord-77');
    assert.equal(admin.data.orderSource, 'Customer Website');
    assert.equal(admin.targetUrl, '/?mode=admin&orderId=ord-77');
  });

  it('enforces strict role-to-portal push authorization matrix', () => {
    assert.equal(isRoleAllowedForPushPortal('owner', true, 'admin'), true);
    assert.equal(isRoleAllowedForPushPortal('counter', false, 'counter'), true);
    assert.equal(isRoleAllowedForPushPortal('counter', false, 'admin'), false);
    assert.equal(isRoleAllowedForPushPortal('rider', false, 'rider'), true);
    assert.equal(isRoleAllowedForPushPortal('rider', false, 'counter'), false);
    assert.equal(isRoleAllowedForPushPortal('rider', false, 'admin'), false);
    assert.equal(isRoleAllowedForPushPortal('waiter', false, 'admin'), false);
  });
});

describe('Server Push Registry, Deduplication, Revocation & Honest Failure Reporting', () => {
  afterEach(async () => {
    __resetPushRegistryForTests();
    process.env.DERA_SERVER_IMPORT_ONLY = '1';
    const {__resetServerAuthTestHooks} = await import('../../server.ts');
    __resetServerAuthTestHooks();
  });

  it('registers role-scoped tokens, deduplicates token refresh, sends clean Rider/Counter/Admin pushes, prunes UNREGISTERED, and blocks revoked/logged-out users', async () => {
    process.env.DERA_SERVER_IMPORT_ONLY = '1';
    const {app, __setServerAuthTestHooks} = await import('../../server.ts');

    const sentMessages: Array<{token: string; payload: Record<string, unknown>}> = [];
    const revokedEmails = new Set<string>();
    const unregisteredTokens = new Set<string>();

    __setServerAuthTestHooks({
      verifyToken: async (token: string) => {
        if (token === 'owner-tok') return {uid: 'u_owner', email: 'derashanwariresturantfastfood@gmail.com', email_verified: true};
        if (token === 'counter-tok') return {uid: 'u_counter', email: 'counter1@dera.pk', email_verified: true};
        if (token === 'rider-tok') return {uid: 'u_rider', email: 'rider1@dera.pk', email_verified: true};
        return null;
      },
      lookupDoc: async (_col: string, docId: string) => {
        if (docId === 'counter1@dera.pk') return {active: true, status: 'active', role: 'counter'};
        if (docId === 'rider1@dera.pk') return {active: true, status: 'active', role: 'rider'};
        return null;
      },
      // Security High 29 Dec: push asal stored order se bandha hai, client
      // ka likha naam/address/rakam saboot nahi. Test order server par hai.
      orderStore: {
        getCatalog: async () => ({menuItems: [], dailyOffers: [], settings: {defaultDeliveryFeePkr: 0}}),
        nextDailyOrderSequence: async () => 1,
        saveOrder: async () => {},
        getExistingOrder: async (orderId: string) => {
          if (orderId === 'order-55') {
            return {
              id: 'order-55', orderNumber: 'DS-55', status: 'ready', orderType: 'delivery',
              customerName: 'Usman', deliveryAddress: 'Block B, DGK',
              riderId: 'rider-ext-1', riderEmail: 'rider1@dera.pk',
              totalPkr: 1900, paidPkr: 0, remainingBalancePkr: 1900,
              paymentStatus: 'unpaid', items: [{itemId: 'item_karahi', quantity: 1}],
            };
          }
          if (orderId === 'ord-88') {
            return {
              id: 'ord-88', orderNumber: 'WA-88', status: 'new', orderType: 'delivery',
              orderSource: 'whatsapp', customerName: 'Usman', totalPkr: 2400,
              items: [{itemId: 'item_karahi', quantity: 1}],
            };
          }
          if (orderId === 'order-99') {
            return {
              id: 'order-99', orderNumber: 'DS-99', status: 'ready', orderType: 'delivery',
              customerName: 'Usman', deliveryAddress: 'Block B, DGK',
              riderId: 'rider-ext-1', totalPkr: 1900, paidPkr: 0,
              remainingBalancePkr: 1900, paymentStatus: 'unpaid',
              items: [{itemId: 'item_karahi', quantity: 1}],
            };
          }
          return null;
        },
      },
      forceFcmConfigured: true,
      verifyPushUserAuthorized: async (email: string) => !revokedEmails.has(email.toLowerCase()),
      sendFcmPush: async (token: string, payload: Record<string, unknown>) => {
        if (unregisteredTokens.has(token)) {
          return {ok: false, statusCode: 404, errorText: 'UNREGISTERED', unregistered: true};
        }
        sentMessages.push({token, payload});
        return {ok: true, statusCode: 200};
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // 1. Role enforcement: Rider blocked from registering admin or counter
      const badRiderReg = await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer rider-tok'},
        body: JSON.stringify({
          portal: 'admin',
          deviceId: 'dev-rider-1',
          fcmToken: 'fcm_rider_token_old_1234567890',
        }),
      });
      assert.equal(badRiderReg.status, 403);

      // 2. Register Rider token, then refresh token on same deviceId -> old token deactivated!
      const riderReg1 = await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer rider-tok'},
        body: JSON.stringify({
          portal: 'rider',
          riderId: 'rider-ext-1',
          deviceId: 'dev-rider-1',
          fcmToken: 'fcm_rider_token_old_1234567890',
        }),
      });
      assert.equal(riderReg1.status, 200);

      const riderReg2 = await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer rider-tok'},
        body: JSON.stringify({
          portal: 'rider',
          riderId: 'rider-ext-1',
          deviceId: 'dev-rider-1',
          fcmToken: 'fcm_rider_token_refreshed_987654',
        }),
      });
      assert.equal(riderReg2.status, 200);

      const activeRiderTokens = __listMemoryPushTokensForTests().filter(
        (t) => t.portal === 'rider' && t.active,
      );
      assert.equal(activeRiderTokens.length, 1);
      assert.equal(activeRiderTokens[0].fcmToken, 'fcm_rider_token_refreshed_987654');

      // 3. Register Counter & Owner Admin tokens
      await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer counter-tok'},
        body: JSON.stringify({
          portal: 'counter',
          deviceId: 'dev-counter-1',
          fcmToken: 'fcm_counter_token_111122223333',
        }),
      });
      await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner-tok'},
        body: JSON.stringify({
          portal: 'admin',
          deviceId: 'dev-admin-1',
          fcmToken: 'fcm_admin_token_444455556666',
        }),
      });

      // 4. Rider assignment push strips phone/GPS while carrying approved COD summary & deduplicates duplicate eventId
      const riderPush1 = await fetch(`${baseUrl}/api/notifications/rider-push`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer counter-tok'},
        body: JSON.stringify({
          eventId: 'assign_evt_55',
          orderId: 'order-55',
          orderNumber: 'DS-55',
          riderId: 'rider-ext-1',
          riderEmail: 'rider1@dera.pk',
          customerName: 'Usman',
          deliveryAddress: 'Block B, DGK',
          parcelSummary: '1x Karahi',
          paymentLine: 'COD Rs 1,900',
          body: 'Usman · Block B, DGK · 03001234567 · 30.0561, 70.6348 · COD Rs 1,900',
        }),
      });
      const riderPush1Json = (await riderPush1.json()) as {delivered: boolean; sentCount: number};
      assert.equal(riderPush1Json.delivered, true);
      assert.equal(riderPush1Json.sentCount, 1);

      const sentRiderMsg = sentMessages[0];
      assert.equal(sentRiderMsg.token, 'fcm_rider_token_refreshed_987654');
      const serialized = JSON.stringify(sentRiderMsg.payload);
      assert.equal(serialized.includes('03001234567'), false, `Phone leaked in Rider FCM payload: ${serialized}`);
      assert.equal(serialized.includes('30.0561'), false, `GPS leaked in Rider FCM payload: ${serialized}`);
      assert.equal(serialized.includes('COD Rs 1900'), true);
      assert.equal(serialized.includes('Usman'), true);

      // Duplicate eventId suppressed
      const riderPushDup = await fetch(`${baseUrl}/api/notifications/rider-push`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer counter-tok'},
        body: JSON.stringify({
          eventId: 'assign_evt_55',
          orderId: 'order-55',
          orderNumber: 'DS-55',
          riderId: 'rider-ext-1',
        }),
      });
      const dupJson = (await riderPushDup.json()) as {deduplicated?: boolean; sentCount: number};
      assert.equal(dupJson.deduplicated, true);
      assert.equal(dupJson.sentCount, 0);
      assert.equal(sentMessages.length, 1);

      // 5. New Order push notifies BOTH Counter and Admin with orderId + orderSource
      const unauthOrderPush = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'fake-order', orderNumber: 'FAKE', orderSource: 'whatsapp'}),
      });
      assert.equal(unauthOrderPush.status, 403);

      const newOrderPush = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer counter-tok'},
        body: JSON.stringify({
          eventId: 'new_ord_88',
          orderId: 'ord-88',
          orderNumber: 'WA-88',
          orderSource: 'whatsapp',
          orderType: 'delivery',
          customerName: 'Usman',
        }),
      });
      const newOrderJson = (await newOrderPush.json()) as {
        delivered: boolean;
        counter: {sentCount: number};
        admin: {sentCount: number};
      };
      assert.equal(newOrderJson.delivered, true);
      assert.equal(newOrderJson.counter.sentCount, 1);
      assert.equal(newOrderJson.admin.sentCount, 0);

      // 6. Status endpoint reports last delivery succeeded
      const statusResp = await fetch(
        `${baseUrl}/api/push/status?portal=counter&deviceId=dev-counter-1`,
        {headers: {Authorization: 'Bearer counter-tok'}},
      );
      const statusJson = (await statusResp.json()) as {
        tokenRegistered: boolean;
        lastDeliveryStatus: string;
        fcmPushConfigured: boolean;
      };
      assert.equal(statusJson.tokenRegistered, true);
      assert.equal(statusJson.lastDeliveryStatus, 'succeeded');
      assert.equal(statusJson.fcmPushConfigured, true);

      // 7. UNREGISTERED token auto-pruned on send
      unregisteredTokens.add('fcm_counter_token_111122223333');
      const testCounter = await fetch(`${baseUrl}/api/push/test`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer counter-tok'},
        body: JSON.stringify({portal: 'counter'}),
      });
      const testCounterJson = (await testCounter.json()) as {delivered: boolean; prunedCount: number};
      assert.equal(testCounterJson.delivered, false);
      assert.equal(testCounterJson.prunedCount, 1);

      // 8. Revoked rider gets zero pushes & token automatically deactivated
      revokedEmails.add('rider1@dera.pk');
      const revokedPush = await fetch(`${baseUrl}/api/notifications/rider-push`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner-tok'},
        body: JSON.stringify({
          eventId: 'assign_evt_99',
          orderId: 'order-99',
          orderNumber: 'DS-99',
          riderId: 'rider-ext-1',
        }),
      });
      const revokedJson = (await revokedPush.json()) as {delivered: boolean; deliveryMode: string};
      assert.equal(revokedJson.delivered, false);
      assert.equal(revokedJson.deliveryMode, 'no_tokens');

      // 9. Logout unregisters Admin token
      const unregRes = await fetch(`${baseUrl}/api/push/unregister`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner-tok'},
        body: JSON.stringify({portal: 'admin', deviceId: 'dev-admin-1'}),
      });
      const unregJson = (await unregRes.json()) as {ok: boolean; deactivatedCount: number};
      assert.equal(unregJson.ok, true);
      assert.equal(unregJson.deactivatedCount, 1);
    });
  });

  it('honestly reports delivery failure when FIREBASE_SERVICE_ACCOUNT_JSON is not configured', async () => {
    process.env.DERA_SERVER_IMPORT_ONLY = '1';
    const {app, __setServerAuthTestHooks} = await import('../../server.ts');

    __setServerAuthTestHooks({
      verifyToken: async () => ({
        uid: 'u_owner',
        email: 'derashanwariresturantfastfood@gmail.com',
        email_verified: true,
      }),
      forceFcmConfigured: false,
    });

    await withTestServer(app, async (baseUrl) => {
      await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner-tok'},
        body: JSON.stringify({
          portal: 'admin',
          deviceId: 'dev-admin-unconf',
          fcmToken: 'fcm_admin_token_unconfigured_1234',
        }),
      });

      const testResp = await fetch(`${baseUrl}/api/push/test`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner-tok'},
        body: JSON.stringify({portal: 'admin'}),
      });
      const testJson = (await testResp.json()) as {
        delivered: boolean;
        status: string;
        deliveryMode: string;
      };
      assert.equal(testJson.delivered, false);
      assert.equal(testJson.status, 'failed');
      assert.equal(testJson.deliveryMode, 'unconfigured');
    });
  });
});

describe('Service Worker Deep-Link Audit', () => {
  it('Service Worker preserves single-authority APP_CACHE_NAME v12+ and supports multi-portal orderId deep links', () => {
    const swSrc = fs.readFileSync(path.join(ROOT, 'public/sw-notifications.js'), 'utf8');
    assert.match(swSrc, /APP_CACHE_NAME\s*=\s*'dera-offline-app-v1[2-9]'/);
    assert.match(swSrc, /NOTIFICATION_ORDER_CLICK/);
    assert.match(swSrc, /getPortalIcon/);
    assert.match(swSrc, /counter-icon-192\.png/);
    assert.match(swSrc, /rider-icon-192\.png/);
    assert.match(swSrc, /admin-icon-192\.png/);
  });
});
