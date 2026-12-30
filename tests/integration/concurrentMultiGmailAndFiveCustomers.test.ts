import test from 'node:test';
import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {
  app,
  __setServerAuthTestHooks,
  __resetServerAuthTestHooks,
} from '../../server.ts';
import {
  __resetPushRegistryForTests,
  __listMemoryPushTokensForTests,
  registerPushDeviceToken,
} from '../../server/pushNotifications.ts';
import {
  buildScopedKey,
  resolveSessionContext,
} from '../../src/lib/multiSessionAuth.ts';
import {
  buildServerOrderCreatePayload,
  submitCustomerOrderToServer,
} from '../../src/lib/customerOrderClient.ts';

const OWNER_EMAIL = 'derashanwariresturantfastfood@gmail.com';

async function withLiveServer(fn: (baseUrl: string) => Promise<void>) {
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const {port} = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Simultaneous multi-Gmail login: Counter, Rider, Waiter, Admin, and Customer stay isolated with zero session collision', async () => {
  __resetServerAuthTestHooks();
  __resetPushRegistryForTests();

  // 1. Verify Firebase App & storage scope isolation across simultaneous portals & slots
  const sessions = [
    resolveSessionContext({portal: 'admin'}),
    resolveSessionContext({portal: 'counter', rawSession: 'c1'}),
    resolveSessionContext({portal: 'counter', rawSession: 'c2'}),
    resolveSessionContext({portal: 'rider', rawSession: 'r1'}),
    resolveSessionContext({portal: 'rider', rawSession: 'r2'}),
    resolveSessionContext({portal: 'waiter', rawSession: 'w1'}),
    resolveSessionContext({portal: 'customer'}),
  ];
  const appNames = new Set(sessions.map((s) => s.firebaseAppName));
  const scopes = new Set(sessions.map((s) => s.storageScope));
  const keys = new Set(sessions.map((s) => buildScopedKey('dera_auth_session', s.storageScope)));

  assert.equal(appNames.size, sessions.length, 'Every portal/slot must have its own Firebase App name');
  assert.equal(scopes.size, sessions.length, 'Every portal/slot must have its own storage scope');
  assert.equal(keys.size, sessions.length, 'Every portal/slot must have its own scoped storage key');

  // 2. Concurrent live HTTP calls using 6 distinct verified Gmail accounts at the same time
  const usersByToken: Record<string, {uid: string; email: string; role: string; portal: string; riderId?: string}> = {
    tok_owner_gmail: {uid: 'uid_owner', email: OWNER_EMAIL, role: 'admin', portal: 'admin'},
    tok_counter_1: {uid: 'uid_c1', email: 'counter.shift1@gmail.com', role: 'counter', portal: 'counter'},
    tok_counter_2: {uid: 'uid_c2', email: 'counter.shift2@gmail.com', role: 'counter', portal: 'counter'},
    tok_rider_1: {uid: 'uid_r1', email: 'rider.ali@gmail.com', role: 'rider', portal: 'rider', riderId: 'rider_ali'},
    tok_rider_2: {uid: 'uid_r2', email: 'rider.bilal@gmail.com', role: 'rider', portal: 'rider', riderId: 'rider_bilal'},
    tok_waiter_1: {uid: 'uid_w1', email: 'waiter.hamza@gmail.com', role: 'waiter', portal: 'waiter'},
  };

  const revokedEmails = new Set<string>();

  __setServerAuthTestHooks({
    verifyToken: async (token) => {
      const u = usersByToken[token];
      if (!u) return null;
      return {
        uid: u.uid,
        email: u.email,
        email_verified: true,
        superAdmin: u.email === OWNER_EMAIL,
      };
    },
    verifyPushUserAuthorized: async (email, portal) => {
      if (revokedEmails.has(email)) return false;
      const found = Object.values(usersByToken).find((u) => u.email === email);
      if (!found) return false;
      if (found.email === OWNER_EMAIL) return true;
      return found.portal === portal;
    },
    lookupDoc: async (collectionPath, docId) => {
      if (collectionPath === 'admins' && docId === OWNER_EMAIL) {
        return {role: 'super_admin', active: true, email: OWNER_EMAIL};
      }
      if (collectionPath === 'authorizedEmails') {
        const staff = Object.values(usersByToken).find((u) => u.email === docId);
        if (staff && staff.email !== OWNER_EMAIL) {
          const isRevoked = revokedEmails.has(staff.email);
          return {
            email: staff.email,
            role: staff.role,
            active: !isRevoked,
            status: isRevoked ? 'revoked' : 'active',
            roles: [staff.role],
            portals: [staff.portal],
            ...(staff.riderId ? {riderId: staff.riderId} : {}),
          };
        }
      }
      return null;
    },
  });

  try {
    await withLiveServer(async (baseUrl) => {
      // A) Fire verify-super-admin concurrently for all 6 Gmail accounts
      const adminChecks = await Promise.all(
        Object.entries(usersByToken).map(async ([token, user]) => {
          const resp = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
            headers: {Authorization: `Bearer ${token}`},
          });
          return {email: user.email, role: user.role, status: resp.status};
        }),
      );
      for (const check of adminChecks) {
        if (check.email === OWNER_EMAIL) {
          assert.equal(check.status, 200, 'Owner Gmail must pass verify-super-admin');
        } else {
          assert.equal(
            check.status,
            403,
            `Non-owner staff (${check.email} / ${check.role}) must be blocked from Admin`,
          );
        }
      }

      // B) Register distinct push devices concurrently for Counter 1, Counter 2, Rider 1, Rider 2, Waiter 1
      const regResults = await Promise.all(
        Object.entries(usersByToken).map(async ([token, user]) => {
          const resp = await fetch(`${baseUrl}/api/push/register`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              portal: user.portal,
              role: user.role,
              fcmToken: `fcm_${user.uid}_token_9999999999`,
              deviceId: `dev_${user.uid}`,
              platform: 'web',
              ...(user.riderId ? {riderId: user.riderId} : {}),
            }),
          });
          return {email: user.email, status: resp.status, body: await resp.json()};
        }),
      );
      for (const reg of regResults) {
        assert.equal(reg.status, 200, `Push register failed for ${reg.email}: ${JSON.stringify(reg.body)}`);
      }

      const registered = __listMemoryPushTokensForTests();
      const registeredEmails = new Set(registered.map((r) => r.userEmail));
      assert.equal(registeredEmails.size, Object.keys(usersByToken).length);
      assert.ok(registeredEmails.has('counter.shift1@gmail.com'));
      assert.ok(registeredEmails.has('counter.shift2@gmail.com'));
      assert.ok(registeredEmails.has('rider.ali@gmail.com'));
      assert.ok(registeredEmails.has('rider.bilal@gmail.com'));
      assert.ok(registeredEmails.has('waiter.hamza@gmail.com'));

      // C) Verify /api/push/status concurrently returns isolated status for each role
      const statusChecks = await Promise.all(
        Object.entries(usersByToken).map(async ([token, user]) => {
          const resp = await fetch(`${baseUrl}/api/push/status?portal=${encodeURIComponent(user.portal)}`, {
            headers: {Authorization: `Bearer ${token}`},
          });
          return {email: user.email, status: resp.status};
        }),
      );
      for (const sc of statusChecks) {
        assert.equal(sc.status, 200, `Push status failed for ${sc.email}`);
      }

      // D) Instant revocation: flip Counter 2 to revoked and confirm immediate 403 while Counter 1 stays 200
      revokedEmails.add('counter.shift2@gmail.com');
      const [revokedResp, activeResp] = await Promise.all([
        fetch(`${baseUrl}/api/push/status?portal=counter`, {
          headers: {Authorization: 'Bearer tok_counter_2'},
        }),
        fetch(`${baseUrl}/api/push/status?portal=counter`, {
          headers: {Authorization: 'Bearer tok_counter_1'},
        }),
      ]);
      assert.equal(revokedResp.status, 403, 'Revoked staff Gmail must immediately lose access');
      assert.equal(activeResp.status, 200, 'Other active Counter Gmail must remain unaffected');
    });
  } finally {
    __resetServerAuthTestHooks();
    __resetPushRegistryForTests();
  }
});

test('5 different customers placing orders simultaneously succeed with unique sequential numbers and coalesce duplicate retries', async () => {
  __resetServerAuthTestHooks();
  __resetPushRegistryForTests();

  const orders = new Map<string, Record<string, unknown>>();
  const tracking = new Map<string, Record<string, unknown>>();
  const occupiedTables = new Map<string, Record<string, unknown>>();
  const sentPushes: Array<{token: string; payload: Record<string, unknown>}> = [];
  let seq = 0;

  await registerPushDeviceToken({
    userUid: 'counter_uid_concurrent',
    userEmail: 'counter.shift1@gmail.com',
    portal: 'counter',
    role: 'counter',
    fcmToken: 'fcm_counter_concurrent_1234567890',
    deviceId: 'dev_counter_concurrent',
  });

  __setServerAuthTestHooks({
    forceFcmConfigured: true,
    sendFcmPush: async (token, payload) => {
      sentPushes.push({token, payload});
      return {ok: true, statusCode: 200};
    },
    orderStore: {
      getCatalog: async () => ({
        menuItems: [
          {
            id: 'item_karahi',
            name: 'Chicken Karahi Full',
            pricePkr: 2400,
            available: true,
            categoryName: 'Karahi',
            modifiers: [{id: 'mod_garlic', name: 'Extra Garlic Butter', priceDeltaPkr: 150}],
          },
          {
            id: 'item_naan',
            name: 'Roghni Naan',
            pricePkr: 80,
            available: true,
            categoryName: 'Tandoor',
          },
          {
            id: 'item_tikka',
            name: 'Chicken Tikka',
            pricePkr: 450,
            available: true,
            categoryName: 'BBQ',
          },
        ],
        dailyOffers: [
          {
            id: 'offer_family',
            title: 'Family BBQ Platter',
            discountedPricePkr: 3500,
            published: true,
            available: true,
          },
        ],
        settings: {
          defaultDeliveryFeePkr: 150,
          taxPercent: 0,
          minDeliveryOrderPkr: 300,
          pauseOnlineOrders: false,
          blockedPhones: [],
        },
      }),
      getExistingOrder: async (orderId: string) => {
        // Small async delay to exercise in-flight coalescing under genuine concurrency
        await new Promise((r) => setTimeout(r, 15));
        return orders.get(orderId) || null;
      },
      nextDailyOrderSequence: async () => {
        await new Promise((r) => setTimeout(r, 10));
        seq += 1;
        return seq;
      },
      saveOrder: async (orderId, orderDoc, trackingDoc) => {
        await new Promise((r) => setTimeout(r, 20));
        orders.set(orderId, orderDoc);
        tracking.set(orderId, trackingDoc);
      },
      markTableOccupied: async (tableId, patch) => {
        occupiedTables.set(tableId, patch);
      },
    },
  });

  try {
    await withLiveServer(async (baseUrl) => {
      const endpointUrl = `${baseUrl}/api/orders/create`;

      const customerPayloads = [
        // Customer 1: Delivery + Karahi + Modifier + Offer (tampered client prices ignored)
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_cust_sim_001',
          orderType: 'delivery',
          customerName: 'Ali Raza',
          customerPhone: '03001111111',
          deliveryAddress: 'Block A, Model Town, DG Khan',
          paymentMethod: 'Cash',
          cartLines: [
            {
              lineId: 'c1_l1',
              itemId: 'item_karahi',
              name: 'Chicken Karahi Full',
              unitPricePkr: 1, // tampered
              quantity: 1,
              lineTotalPkr: 1,
              modifiers: [{name: 'Extra Garlic Butter', priceDeltaPkr: 0}],
            },
            {
              lineId: 'offer::offer_family',
              itemId: 'offer::offer_family',
              name: 'Family BBQ Platter',
              unitPricePkr: 5, // tampered
              quantity: 1,
              lineTotalPkr: 5,
            },
          ],
        }),
        // Customer 2: Delivery + 2x Tikka
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_cust_sim_002',
          orderType: 'delivery',
          customerName: 'Usman Tariq',
          customerPhone: '03002222222',
          deliveryAddress: 'Block B, Gulgasht, DG Khan',
          paymentMethod: 'Cash',
          cartLines: [
            {
              lineId: 'c2_l1',
              itemId: 'item_tikka',
              name: 'Chicken Tikka',
              unitPricePkr: 450,
              quantity: 2,
              lineTotalPkr: 900,
            },
          ],
        }),
        // Customer 3: Delivery + 5x Naan
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_cust_sim_003',
          orderType: 'delivery',
          customerName: 'Sana Khan',
          customerPhone: '03003333333',
          deliveryAddress: 'Block C, Faridabad, DG Khan',
          paymentMethod: 'Cash',
          cartLines: [
            {
              lineId: 'c3_l1',
              itemId: 'item_naan',
              name: 'Roghni Naan',
              unitPricePkr: 80,
              quantity: 5,
              lineTotalPkr: 400,
            },
          ],
        }),
        // Customer 4: Takeaway + Karahi (no delivery fee)
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_cust_sim_004',
          orderType: 'takeaway',
          customerName: 'Bilal Hassan',
          customerPhone: '03004444444',
          paymentMethod: 'Cash',
          cartLines: [
            {
              lineId: 'c4_l1',
              itemId: 'item_karahi',
              name: 'Chicken Karahi Full',
              unitPricePkr: 2400,
              quantity: 1,
              lineTotalPkr: 2400,
            },
          ],
        }),
        // Customer 5: QR Dine-In Table T5 + 3x Tikka + 3x Naan (no delivery fee)
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_cust_sim_005',
          orderType: 'dine_in',
          tableId: 'T5',
          customerName: 'Zainab Bibi',
          customerPhone: '03005555555',
          paymentMethod: 'Cash',
          cartLines: [
            {
              lineId: 'c5_l1',
              itemId: 'item_tikka',
              name: 'Chicken Tikka',
              unitPricePkr: 450,
              quantity: 3,
              lineTotalPkr: 1350,
            },
            {
              lineId: 'c5_l2',
              itemId: 'item_naan',
              name: 'Roghni Naan',
              unitPricePkr: 80,
              quantity: 3,
              lineTotalPkr: 240,
            },
          ],
        }),
      ];

      // Fire all 5 distinct customer orders + 1 simultaneous duplicate retry of Customer 1
      const allPromises = [
        ...customerPayloads.map((p) => submitCustomerOrderToServer(p, {endpointUrl})),
        submitCustomerOrderToServer(customerPayloads[0], {endpointUrl}),
      ];
      const results = await Promise.all(allPromises);

      const primaryResults = results.slice(0, 5);
      const duplicateRetryResult = results[5];

      for (let i = 0; i < primaryResults.length; i += 1) {
        const res = primaryResults[i];
        assert.equal(res.ok, true, `Customer ${i + 1} order failed: ${!res.ok ? res.error : ''}`);
      }
      assert.equal(duplicateRetryResult.ok, true, 'Duplicate retry must resolve cleanly');

      // Ensure exactly 5 orders stored (zero 6th order, zero overwrites)
      assert.equal(orders.size, 5, `Expected exactly 5 unique orders, got ${orders.size}`);
      assert.equal(tracking.size, 5, `Expected exactly 5 tracking docs, got ${tracking.size}`);
      assert.equal(seq, 5, `Expected sequence counter to advance exactly 5 times, got ${seq}`);

      const orderIds = primaryResults.map((r) => (r.ok ? r.orderId : ''));
      assert.equal(new Set(orderIds).size, 5, 'All 5 orders must have distinct orderIds');

      const orderNumbers = primaryResults.map((r) => (r.ok ? String(r.orderNumber) : ''));
      assert.equal(new Set(orderNumbers).size, 5, 'All 5 orders must have distinct order numbers');

      // Verify server-computed PKR totals
      const r1 = primaryResults[0];
      const r2 = primaryResults[1];
      const r3 = primaryResults[2];
      const r4 = primaryResults[3];
      const r5 = primaryResults[4];
      assert.ok(r1.ok && r2.ok && r3.ok && r4.ok && r5.ok && duplicateRetryResult.ok);

      assert.equal(r1.totalPkr, 6200); // 2400 + 150 + 3500 + 150 delivery
      assert.equal(r2.totalPkr, 1050); // 900 + 150 delivery
      assert.equal(r3.totalPkr, 550);  // 400 + 150 delivery
      assert.equal(r4.totalPkr, 2400); // takeaway, no delivery
      assert.equal(r5.totalPkr, 1590); // 1350 + 240 dine-in, no delivery

      // Duplicate retry must reference Customer 1's order and report duplicate: true (either coalesced or primary won race)
      assert.equal(duplicateRetryResult.orderId, 'ord_cust_sim_001');
      assert.equal(
        r1.duplicate || duplicateRetryResult.duplicate,
        true,
        'One of the simultaneous Customer 1 requests must be marked duplicate: true',
      );

      // Dine-in table T5 must be marked occupied
      assert.ok(occupiedTables.has('T5'), 'Dine-in order must mark Table T5 occupied');

      // Counter push notifications dispatched for all 5 orders
      assert.ok(
        sentPushes.length >= 5,
        `Expected at least 5 counter push notifications, got ${sentPushes.length}`,
      );
    });
  } finally {
    __resetServerAuthTestHooks();
    __resetPushRegistryForTests();
  }
});
