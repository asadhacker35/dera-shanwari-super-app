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

describe('Push Notification Payload Builders & Financial Scrubbing', () => {
  it('strictly scrubs PKR amounts, Rs, COD, and payment wording from Rider push payloads', () => {
    const cleaned = sanitizeRiderPushText('New Delivery #DS-101 (COD Rs 2,450) Collect Cash PKR 2450');
    assert.equal(/\b(?:pkr|rs|cod|collect cash|2,450|2450)\b/i.test(cleaned), false, `Leaked financial text: ${cleaned}`);

    const riderPayload = buildRiderPushPayload({
      eventId: 'evt_rider_1',
      orderId: 'ord-abc-123',
      orderNumber: 'DS-901',
      title: 'Order #DS-901 (COD Rs 3,500)',
      body: 'Collect cash PKR 3500 from customer gate',
    });

    assert.equal(riderPayload.data.mode, 'rider');
    assert.equal(riderPayload.data.orderId, 'ord-abc-123');
    assert.equal(riderPayload.targetUrl, '/?mode=rider&orderId=ord-abc-123');
    assert.equal('totalPkr' in riderPayload.data, false);
    assert.equal('paymentType' in riderPayload.data, false);
    assert.equal(/\b(?:pkr|rs|cod|3,500|3500|collect cash)\b/i.test(riderPayload.title), false);
    assert.equal(/\b(?:pkr|rs|cod|3,500|3500|collect cash)\b/i.test(riderPayload.body), false);

    const clientSafe = buildSafeRiderAssignmentPushPayload({
      order: {
        id: 'ord-abc-123',
        orderNumber: 'DS-901',
        orderType: 'delivery',
        paymentMethod: 'Cash',
        paymentStatus: 'unpaid',
        totalPkr: 3500,
      },
      assignmentId: 'assign-1',
      riderId: 'rider-1',
      eventId: 'evt_rider_client_1',
    });
    assert.equal(/\b(?:pkr|rs|cod|cash|payment|3500)\b/i.test(clientSafe.title + ' ' + clientSafe.body), false);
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
    assert.match(counter.title, /WhatsApp Order/);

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

      // 4. Rider assignment push strips any injected financial text/fields & deduplicates duplicate eventId
      const riderPush1 = await fetch(`${baseUrl}/api/notifications/rider-push`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer counter-tok'},
        body: JSON.stringify({
          eventId: 'assign_evt_55',
          orderId: 'order-55',
          orderNumber: 'DS-55',
          riderId: 'rider-ext-1',
          riderEmail: 'rider1@dera.pk',
          title: 'New Delivery #DS-55 (COD Rs 1,900)',
          body: 'Collect cash PKR 1900 at gate',
          totalPkr: 1900,
          paymentTypeLabel: 'COD',
        }),
      });
      const riderPush1Json = (await riderPush1.json()) as {delivered: boolean; sentCount: number};
      assert.equal(riderPush1Json.delivered, true);
      assert.equal(riderPush1Json.sentCount, 1);

      const sentRiderMsg = sentMessages[0];
      assert.equal(sentRiderMsg.token, 'fcm_rider_token_refreshed_987654');
      const serialized = JSON.stringify(sentRiderMsg.payload);
      assert.equal(/\b(?:1900|1,900|pkr|cod|totalpkr|paymenttype)\b/i.test(serialized), false, `Financial data leaked in Rider FCM payload: ${serialized}`);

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
      assert.equal(newOrderJson.admin.sentCount, 1);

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

describe('Migration 009 & 010 Deduplication Audit + Service Worker Deep-Link Audit', () => {
  it('Migration 010 avoids duplicating columns/grants from 009 and adds RLS-hardened FCM tables', () => {
    const sql009 = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/009_master_grants_and_central_schema.sql'),
      'utf8',
    );
    const sql010 = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/010_offline_sync_bump_and_financial_security.sql'),
      'utf8',
    );

    assert.match(sql009, /ADD COLUMN IF NOT EXISTS deleted_at/i);
    // 010 must NOT duplicate deleted_at / deleted_by / delete_reason or redundant revision column
    assert.equal(/ADD COLUMN IF NOT EXISTS deleted_at/i.test(sql010), false);
    assert.equal(/ADD COLUMN IF NOT EXISTS deleted_by/i.test(sql010), false);
    assert.equal(/ADD COLUMN IF NOT EXISTS delete_reason/i.test(sql010), false);
    assert.equal(/ADD COLUMN IF NOT EXISTS revision\b/i.test(sql010), false);
    assert.match(sql010, /order_revision = COALESCE\(order_revision, 1\) \+ 1/i);

    // 010 adds FCM push tables with RLS enabled & service_role-only access
    assert.match(sql010, /CREATE TABLE IF NOT EXISTS public\.device_push_tokens/i);
    assert.match(sql010, /CREATE TABLE IF NOT EXISTS public\.push_delivery_logs/i);
    assert.match(sql010, /ALTER TABLE public\.device_push_tokens ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql010, /REVOKE ALL PRIVILEGES ON TABLE public\.device_push_tokens FROM (?:PUBLIC,\s*)?anon, authenticated/i);
    assert.match(sql010, /GRANT ALL PRIVILEGES ON TABLE public\.device_push_tokens TO service_role/i);

    // Must never contain destructive table drops or truncates
    assert.equal(/\b(?:DROP TABLE|TRUNCATE TABLE)\b/i.test(sql010), false);
  });

  it('Service Worker preserves single-authority APP_CACHE_NAME v11 and supports multi-portal orderId deep links', () => {
    const swSrc = fs.readFileSync(path.join(ROOT, 'public/sw-notifications.js'), 'utf8');
    assert.match(swSrc, /APP_CACHE_NAME\s*=\s*'dera-offline-app-v11'/);
    assert.match(swSrc, /NOTIFICATION_ORDER_CLICK/);
    assert.match(swSrc, /getPortalIcon/);
    assert.match(swSrc, /counter-icon-192\.png/);
    assert.match(swSrc, /rider-icon-192\.png/);
    assert.match(swSrc, /admin-icon-192\.png/);
  });
});
