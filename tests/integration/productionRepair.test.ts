import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {
  app,
  __setServerAuthTestHooks,
  __resetServerAuthTestHooks,
  parseServiceAccountFromEnv,
} from '../../server.ts';
import {
  __resetPushRegistryForTests,
  __listMemoryPushTokensForTests,
  setPushPersistenceAdapter,
  registerPushDeviceToken,
  dispatchPushNotification,
  sendNewOrderPushWithReminders,
  markOrderPushAcknowledged,
  getOrderPushLog,
  dispatchRiderAssignmentWithReassign,
  buildCustomerPushPayload,
  type RegisteredPushTokenRecord,
} from '../../server/pushNotifications.ts';
import {
  buildServerOrderCreatePayload,
  submitCustomerOrderToServer,
} from '../../src/lib/customerOrderClient.ts';
import {evaluateCodHandover} from '../../src/lib/orderStateMachine.ts';
import {attachFirestoreDocIdentity} from '../../src/lib/orderDocumentRef.ts';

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

function makeOrderStoreFixture() {
  const orders = new Map<string, Record<string, unknown>>();
  const tracking = new Map<string, Record<string, unknown>>();
  const occupiedTables = new Map<string, Record<string, unknown>>();
  let seq = 0;

  return {
    orders,
    tracking,
    occupiedTables,
    getSequenceCount: () => seq,
    store: {
      getCatalog: async () => ({
        menuItems: [
          {
            id: 'item_karahi',
            name: 'Chicken Karahi Full',
            pricePkr: 2400,
            available: true,
            categoryName: 'Karahi',
            modifiers: [
              {id: 'mod_garlic', name: 'Extra Garlic Butter', priceDeltaPkr: 150},
            ],
          },
          {
            id: 'item_naan',
            name: 'Roghni Naan',
            pricePkr: 80,
            available: true,
            categoryName: 'Tandoor',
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
          blockedPhones: ['03999999999'],
        },
      }),
      getExistingOrder: async (orderId: string) => orders.get(orderId) || null,
      nextDailyOrderSequence: async () => {
        seq += 1;
        return seq;
      },
      saveOrder: async (orderId: string, orderDoc: Record<string, unknown>, trackingDoc: Record<string, unknown>) => {
        orders.set(orderId, orderDoc);
        tracking.set(orderId, trackingDoc);
      },
      markTableOccupied: async (tableId: string, patch: Record<string, unknown>) => {
        occupiedTables.set(tableId, patch);
      },
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Customer Checkout via POST /api/orders/create (Pricing, Delivery, Phone,
//    Rate Limiting, Duplicate/Idempotency Prevention, Atomic Write, Tracking)
// ---------------------------------------------------------------------------
test('Customer checkout enforces server-side menu/offer/modifier pricing, delivery fee, atomic tracking, and idempotent retry', async () => {
  __resetServerAuthTestHooks();
  __resetPushRegistryForTests();
  const fixture = makeOrderStoreFixture();
  const sentPushes: Array<{token: string; payload: Record<string, unknown>}> = [];

  await registerPushDeviceToken({
    userUid: 'counter_uid_1',
    userEmail: 'counter@derashanwari.com',
    portal: 'counter',
    role: 'counter',
    fcmToken: 'fcm_counter_token_1234567890',
    deviceId: 'dev_counter_1',
  });

  __setServerAuthTestHooks({
    orderStore: fixture.store,
    forceFcmConfigured: true,
    sendFcmPush: async (token, payload) => {
      sentPushes.push({token, payload});
      return {ok: true, statusCode: 200};
    },
  });

  try {
    await withLiveServer(async (baseUrl) => {
      const clientOrderId = 'ord_web_idempotent_1001';
      // Client sends tampered/low prices; server MUST ignore client prices and recompute from catalog
      const payload = buildServerOrderCreatePayload({
        clientOrderId,
        orderType: 'delivery',
        customerName: 'Bilal Ahmed',
        customerPhone: '0300-1234567',
        deliveryAddress: 'Block D, Model Town, Dera Ghazi Khan',
        paymentMethod: 'Cash',
        cartLines: [
          {
            lineId: 'line_1',
            itemId: 'item_karahi',
            name: 'Chicken Karahi Full',
            unitPricePkr: 1, // tampered!
            quantity: 1,
            lineTotalPkr: 1,
            modifiers: [{name: 'Extra Garlic Butter', priceDeltaPkr: 0}], // tampered!
          },
          {
            lineId: 'offer::offer_family',
            itemId: 'offer::offer_family',
            name: 'Family BBQ Platter',
            unitPricePkr: 10, // tampered!
            quantity: 1,
            lineTotalPkr: 10,
          },
        ],
      });

      const result1 = await submitCustomerOrderToServer(payload, {
        endpointUrl: `${baseUrl}/api/orders/create`,
      });

      if (!result1.ok) assert.fail(`Expected ok, got ${result1.error}`);
      // 2400 + 150 (modifier) + 3500 (offer) = 6050 subtotal + 150 delivery = 6200
      assert.equal(result1.subtotalPkr, 6050);
      assert.equal(result1.deliveryFeePkr, 150);
      assert.equal(result1.totalPkr, 6200);
      assert.equal(result1.orderId, clientOrderId);
      assert.equal(result1.duplicate, false);
      assert.equal(fixture.getSequenceCount(), 1);

      // Atomic orders + publicOrderTracking write
      const storedOrder = fixture.orders.get(clientOrderId);
      const storedTracking = fixture.tracking.get(clientOrderId);
      assert.ok(storedOrder, 'Order must be saved in orders collection');
      assert.ok(storedTracking, 'Public tracking doc must be saved atomically');
      assert.equal(storedOrder.totalPkr, 6200);
      assert.equal(storedOrder.deliveryFeePkr, 150);
      assert.equal(storedTracking.orderNumber, result1.orderNumber);
      // Public tracking MUST NOT leak customer phone or street address
      assert.equal('customerPhone' in storedTracking, false);
      assert.equal('deliveryAddress' in storedTracking, false);

      // Counter portal doc identity preserves all server-created fields
      const normalized = attachFirestoreDocIdentity(
        clientOrderId,
        storedOrder as unknown as import('../../src/types').OrderRecord,
      );
      assert.equal(normalized.id, clientOrderId);
      assert.equal(normalized.totalPkr, 6200);
      assert.equal(normalized.orderNumber, result1.orderNumber);

      // Duplicate/Offline retry with same clientOrderId returns HTTP 200 duplicate without incrementing sequence
      const result2 = await submitCustomerOrderToServer(payload, {
        endpointUrl: `${baseUrl}/api/orders/create`,
      });
      if (!result2.ok) assert.fail(`Expected duplicate ok, got ${result2.error}`);
      assert.equal(result2.duplicate, true);
      assert.equal(result2.orderNumber, result1.orderNumber);
      assert.equal(result2.totalPkr, 6200);
      assert.equal(fixture.getSequenceCount(), 1);
    });
  } finally {
    markOrderPushAcknowledged('ord_web_idempotent_1001');
    __resetServerAuthTestHooks();
    __resetPushRegistryForTests();
  }
});

// ---------------------------------------------------------------------------
// 2. Customer Checkout Validation: Invalid Phone, Blocked Phone, Rate Limit,
//    and QR Dine-In Waiter/Table Synchronization
// ---------------------------------------------------------------------------
test('Customer checkout rejects invalid/blocked phones, enforces per-phone rate limit, and accepts QR dine-in orders', async () => {
  __resetServerAuthTestHooks();
  __resetPushRegistryForTests();
  const fixture = makeOrderStoreFixture();
  __setServerAuthTestHooks({orderStore: fixture.store});

  try {
    await withLiveServer(async (baseUrl) => {
      const endpointUrl = `${baseUrl}/api/orders/create`;
      const karahiLine = {
        lineId: 'line_k',
        itemId: 'item_karahi',
        name: 'Chicken Karahi Full',
        unitPricePkr: 2400,
        quantity: 1,
        lineTotalPkr: 2400,
      };

      // Invalid phone
      const badPhoneRes = await submitCustomerOrderToServer(
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_bad_phone_1',
          orderType: 'delivery',
          customerName: 'Test',
          customerPhone: '12345',
          deliveryAddress: 'Model Town DGK',
          paymentMethod: 'Cash',
          cartLines: [karahiLine],
        }),
        {endpointUrl},
      );
      assert.equal(badPhoneRes.ok, false);
      if (badPhoneRes.ok) throw new Error('Expected failure');
      assert.equal(badPhoneRes.statusCode, 400);
      assert.equal(badPhoneRes.fallbackAllowed, false);

      // Blocked phone
      const blockedRes = await submitCustomerOrderToServer(
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_blocked_1',
          orderType: 'delivery',
          customerName: 'Blocked',
          customerPhone: '03999999999',
          deliveryAddress: 'Model Town DGK',
          paymentMethod: 'Cash',
          cartLines: [karahiLine],
        }),
        {endpointUrl},
      );
      assert.equal(blockedRes.ok, false);
      if (blockedRes.ok) throw new Error('Expected blocked failure');
      assert.equal(blockedRes.statusCode, 403);

      // QR Dine-In order (Waiter/Table sync) without customer phone
      const qrRes = await submitCustomerOrderToServer(
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_qr_table_5',
          orderType: 'dine_in',
          customerName: 'Table 5 Guest',
          customerPhone: '',
          tableId: 'table_5',
          tableLabel: 'Table 5',
          guestCount: 4,
          qrVerifiedTable: true,
          paymentMethod: 'Cash',
          cartLines: [karahiLine],
        }),
        {endpointUrl},
      );
      if (!qrRes.ok) assert.fail(`Expected QR dine-in ok, got ${qrRes.error}`);
      assert.equal(qrRes.deliveryFeePkr, 0);
      assert.equal(qrRes.totalPkr, 2400);
      const savedQr = fixture.orders.get('ord_qr_table_5')!;
      assert.equal(savedQr.tableId, 'table_5');
      assert.equal(savedQr.tableLabel, 'Table 5');
      assert.equal(savedQr.guestCount, 4);
      assert.equal(fixture.occupiedTables.get('table_5')?.status, 'occupied');
      assert.equal(fixture.occupiedTables.get('table_5')?.activeOrderId, 'ord_qr_table_5');

      // QR Dine-In order with EMPTY name & EMPTY phone succeeds and marks Table 8 occupied
      const namelessQrRes = await submitCustomerOrderToServer(
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_qr_table_8_nameless',
          orderType: 'dine_in',
          customerName: '',
          customerPhone: '',
          tableId: 'table_8',
          tableLabel: 'Table 8',
          guestCount: 3,
          qrVerifiedTable: true,
          paymentMethod: 'Cash',
          cartLines: [karahiLine],
        }),
        {endpointUrl},
      );
      if (!namelessQrRes.ok) assert.fail(`Expected nameless QR dine-in ok, got ${namelessQrRes.error}`);
      assert.equal(fixture.orders.get('ord_qr_table_8_nameless')?.customerName, 'Table 8 Guest');
      assert.equal(fixture.occupiedTables.get('table_8')?.status, 'occupied');
      assert.equal(fixture.occupiedTables.get('table_8')?.activeOrderId, 'ord_qr_table_8_nameless');
      assert.equal(fixture.occupiedTables.get('table_8')?.guestCount, 3);

      // Delivery without customer name is STILL rejected with 400
      const namelessDeliveryRes = await submitCustomerOrderToServer(
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_delivery_nameless',
          orderType: 'delivery',
          customerName: '',
          customerPhone: '03001234567',
          deliveryAddress: 'Model Town DGK',
          paymentMethod: 'Cash',
          cartLines: [karahiLine],
        }),
        {endpointUrl},
      );
      assert.equal(namelessDeliveryRes.ok, false);
      if (namelessDeliveryRes.ok) throw new Error('Expected failure');
      assert.equal(namelessDeliveryRes.statusCode, 400);

      // Per-phone rate limiting: 5 orders allowed in window, 6th rejected with 429
      const ratePhone = '03112223334';
      for (let i = 1; i <= 5; i += 1) {
        const res = await submitCustomerOrderToServer(
          buildServerOrderCreatePayload({
            clientOrderId: `ord_rate_${i}`,
            orderType: 'takeaway',
            customerName: 'Rate Tester',
            customerPhone: ratePhone,
            paymentMethod: 'Cash',
            cartLines: [karahiLine],
          }),
          {endpointUrl},
        );
        assert.equal(res.ok, true, `Order ${i} should succeed`);
      }
      const rateLimited = await submitCustomerOrderToServer(
        buildServerOrderCreatePayload({
          clientOrderId: 'ord_rate_6',
          orderType: 'takeaway',
          customerName: 'Rate Tester',
          customerPhone: ratePhone,
          paymentMethod: 'Cash',
          cartLines: [karahiLine],
        }),
        {endpointUrl},
      );
      assert.equal(rateLimited.ok, false);
      if (rateLimited.ok) throw new Error('Expected 429');
      assert.equal(rateLimited.statusCode, 429);
    });
  } finally {
    for (let i = 1; i <= 5; i += 1) markOrderPushAcknowledged(`ord_rate_${i}`);
    markOrderPushAcknowledged('ord_qr_table_5');
    __resetServerAuthTestHooks();
    __resetPushRegistryForTests();
  }
});

// ---------------------------------------------------------------------------
// 3. Push Notifications: All 4 Portals (Customer, Counter, Waiter, Rider),
//    Token Refresh, UNREGISTERED Cleanup, Persistence Adapter, 60s/180s
//    Reminders & Immediate Cancellation on Accept
// ---------------------------------------------------------------------------
test('Push notifications register across Customer/Counter/Waiter/Rider, clean invalid tokens, persist, and cancel reminders on accept', async () => {
  __resetPushRegistryForTests();
  const persistedTokens = new Map<string, RegisteredPushTokenRecord>();
  const persistedLogs = new Map<string, Record<string, unknown>>();

  setPushPersistenceAdapter({
    saveToken: async (rec) => {
      persistedTokens.set(`${rec.portal}::${rec.fcmToken}`, rec);
    },
    deactivateTokens: async (tokens, revokedAt) => {
      for (const [k, rec] of persistedTokens.entries()) {
        if (tokens.includes(rec.fcmToken)) {
          persistedTokens.set(k, {...rec, active: false, revokedAt});
        }
      }
    },
    listActiveTokensForPortal: async (portal) =>
      [...persistedTokens.values()].filter((t) => t.portal === portal && t.active && t.enabled),
    writePushLog: async (logId, entry) => {
      persistedLogs.set(logId, entry);
    },
  });

  try {
    // Register tokens for Customer, Counter, Waiter, Rider
    await registerPushDeviceToken({
      userUid: 'cust_1',
      userEmail: 'customer@example.com',
      portal: 'customer',
      role: 'customer',
      fcmToken: 'fcm_cust_valid_token_123456',
      deviceId: 'dev_cust_1',
    });
    await registerPushDeviceToken({
      userUid: 'counter_1',
      userEmail: 'counter@derashanwari.com',
      portal: 'counter',
      role: 'counter',
      fcmToken: 'fcm_counter_stale_token_1234',
      deviceId: 'dev_counter_1',
    });
    // Token refresh on same device replaces stale token cleanly
    await registerPushDeviceToken({
      userUid: 'counter_1',
      userEmail: 'counter@derashanwari.com',
      portal: 'counter',
      role: 'counter',
      fcmToken: 'fcm_counter_fresh_token_5678',
      deviceId: 'dev_counter_1',
    });
    await registerPushDeviceToken({
      userUid: 'waiter_1',
      userEmail: 'waiter@derashanwari.com',
      portal: 'waiter',
      role: 'waiter',
      fcmToken: 'fcm_waiter_valid_token_12345',
      deviceId: 'dev_waiter_1',
    });
    await registerPushDeviceToken({
      userUid: 'rider_1',
      userEmail: 'rider1@derashanwari.com',
      portal: 'rider',
      role: 'rider',
      riderId: 'rider_1',
      fcmToken: 'fcm_rider1_invalid_token_999',
      deviceId: 'dev_rider_1',
    });
    await registerPushDeviceToken({
      userUid: 'rider_2',
      userEmail: 'rider2@derashanwari.com',
      portal: 'rider',
      role: 'rider',
      riderId: 'rider_2',
      fcmToken: 'fcm_rider2_valid_token_88888',
      deviceId: 'dev_rider_2',
    });

    // Stale counter token was replaced (not duplicated)
    const activeCounterTokens = __listMemoryPushTokensForTests().filter(
      (t) => t.portal === 'counter' && t.active,
    );
    assert.equal(activeCounterTokens.length, 1);
    assert.equal(activeCounterTokens[0].fcmToken, 'fcm_counter_fresh_token_5678');

    // Customer push notification dispatches cleanly
    const custPayload = buildCustomerPushPayload({
      eventId: 'evt_cust_1',
      orderId: 'ord_cust_1',
      orderNumber: 'DS-101',
      statusLabel: 'Preparing',
    });
    const custRes = await dispatchPushNotification({
      portal: 'customer',
      eventId: 'evt_cust_1',
      orderId: 'ord_cust_1',
      orderNumber: 'DS-101',
      fcmPayload: custPayload,
      fcmPushConfigured: true,
      sendTransport: async () => ({ok: true, statusCode: 200}),
    });
    assert.equal(custRes.sentCount, 1);

    // Rider assignment + reassignment prunes UNREGISTERED old rider token and sends privacy-safe push to new rider
    const reassign = await dispatchRiderAssignmentWithReassign({
      eventId: 'evt_reassign_1',
      orderId: 'ord_deliv_1',
      orderNumber: 'DS-202',
      riderId: 'rider_2',
      riderEmail: 'rider2@derashanwari.com',
      previousRiderId: 'rider_1',
      previousRiderEmail: 'rider1@derashanwari.com',
      customerName: 'Usman',
      deliveryAddress: 'Block C, DGK',
      parcelSummary: '3 items',
      paymentLine: 'COD Rs 2,800',
      fcmPushConfigured: true,
      sendTransport: async (token) => {
        if (token === 'fcm_rider1_invalid_token_999') {
          return {ok: false, statusCode: 404, unregistered: true, errorText: 'UNREGISTERED'};
        }
        return {ok: true, statusCode: 200};
      },
    });
    assert.equal(reassign.removedOld?.prunedCount, 1);
    assert.equal(reassign.assigned.sentCount, 1);
    assert.equal(persistedTokens.get('rider::fcm_rider1_invalid_token_999')?.active, false);

    // 60s & 180s reminders fire if unaccepted, and STOP immediately once accepted
    const reminderEventIds: string[] = [];
    let orderAccepted = false;
    await sendNewOrderPushWithReminders({
      orderId: 'ord_remind_test',
      orderNumber: 'DS-303',
      orderSource: 'customer_web',
      orderType: 'delivery',
      totalPkr: 1500,
      itemCount: 2,
      fcmPushConfigured: true,
      reminderDelaysMs: [25, 70],
      isOrderStillNew: async () => !orderAccepted,
      sendTransport: async (_token, payload) => {
        const msg = payload.message as {data?: Record<string, string>} | undefined;
        if (msg?.data?.eventId) reminderEventIds.push(msg.data.eventId);
        return {ok: true, statusCode: 200};
      },
    });
    // Initial push fired immediately
    assert.ok(reminderEventIds.some((id) => id.startsWith('push_new_ord_remind_test')));
    await new Promise((r) => setTimeout(r, 45));
    // First reminder fired
    assert.ok(reminderEventIds.some((id) => id.startsWith('push_rem1_ord_remind_test')));
    // Accept order before second reminder
    orderAccepted = true;
    markOrderPushAcknowledged('ord_remind_test');
    await new Promise((r) => setTimeout(r, 60));
    // Second reminder MUST NOT fire after acknowledgement
    assert.equal(
      reminderEventIds.some((id) => id.startsWith('push_rem2_ord_remind_test')),
      false,
    );
    assert.equal(getOrderPushLog('ord_remind_test')?.acknowledged, true);
    assert.ok(persistedLogs.size > 0);
  } finally {
    setPushPersistenceAdapter(null);
    __resetPushRegistryForTests();
  }
});

// ---------------------------------------------------------------------------
// 4. Authorization Failures & COD Handover Discrepancy Detection
// ---------------------------------------------------------------------------
test('Server API enforces 401/403 authorization failures on staff/admin/push endpoints and COD handover flags shortages', async () => {
  __resetServerAuthTestHooks();
  __resetPushRegistryForTests();
  __setServerAuthTestHooks({
    verifyToken: async (tok) => {
      if (tok === 'rider_token') {
        return {uid: 'u_rider', email: 'rider@derashanwari.com', email_verified: true};
      }
      if (tok === 'customer_token') {
        return {uid: 'u_cust', email: 'customer@example.com', email_verified: true};
      }
      return null;
    },
    lookupDoc: async (col, docId) => {
      if (col === 'authorizedEmails' && docId === 'rider@derashanwari.com') {
        return {active: true, status: 'active', role: 'rider', roles: ['rider']};
      }
      return null;
    },
  });

  try {
    await withLiveServer(async (baseUrl) => {
      // Unauthenticated request to /api/push/register -> 401
      const unauthPush = await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({portal: 'counter', fcmToken: 'tok_1234567890123456'}),
      });
      assert.equal(unauthPush.status, 401);

      // Rider attempting to register for Counter portal -> 403
      const wrongPortal = await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer rider_token',
        },
        body: JSON.stringify({portal: 'counter', fcmToken: 'tok_1234567890123456'}),
      });
      assert.equal(wrongPortal.status, 403);

      // Verified customer registering for Customer portal -> 200
      const custPush = await fetch(`${baseUrl}/api/push/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer customer_token',
        },
        body: JSON.stringify({
          portal: 'customer',
          deviceId: 'dev_cust_test_1',
          fcmToken: 'tok_cust_1234567890_valid_token',
        }),
      });
      assert.equal(custPush.status, 200);

      // Non-owner attempting Owner-only staff UID resolution -> 403
      const nonOwner = await fetch(`${baseUrl}/api/admin/staff/resolve-uid`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer rider_token',
        },
        body: JSON.stringify({email: 'someone@example.com'}),
      });
      assert.equal(nonOwner.status, 403);

      // Team H naya hukum: health bina login sirf ok/status deta hai.
      // Project/database pehchan aur key hai ya nahi, ye andar ki khabar
      // bahir nahi jayegi. Purana test wahi pehchan maangta tha, is liye
      // test naye hukum par hai aur pehle se sakht hai.
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as Record<string, unknown>;
      assert.deepEqual(Object.keys(healthBody).sort(), ['ok', 'status']);
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.status, 'ok');
      assert.equal(JSON.stringify(healthBody).includes('BEGIN PRIVATE KEY'), false);
    });

    // COD handover outcome: exact settles cleanly; shortage flags discrepancy for Admin review
    const exact = evaluateCodHandover({expectedPkr: 2500, counterReceivedPkr: 2500});
    assert.equal(exact.hasDiscrepancy, false);
    assert.equal(exact.operationalState, 'COMPLETED');
    assert.equal(exact.shortagePkr, 0);

    const shortage = evaluateCodHandover({expectedPkr: 2500, counterReceivedPkr: 2000});
    assert.equal(shortage.hasDiscrepancy, true);
    assert.equal(shortage.shortagePkr, 500);
    assert.equal(shortage.codCollectionStatus, 'disputed');
  } finally {
    __resetServerAuthTestHooks();
    __resetPushRegistryForTests();
  }
});

// ---------------------------------------------------------------------------
// 5. Firebase Service Account Parser, Security & Deployment Config Invariants
// ---------------------------------------------------------------------------
test('Firebase Admin service account parser normalizes escaped newlines and deployment config preserves production invariants', () => {
  const parsed = parseServiceAccountFromEnv(
    JSON.stringify({
      project_id: 'gen-lang-client-0720723059',
      client_email: 'firebase-adminsdk@gen-lang-client-0720723059.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nLINE1\\nLINE2\\n-----END PRIVATE KEY-----\\n',
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.project_id, 'gen-lang-client-0720723059');
  assert.equal(String(parsed.private_key || '').includes('\nLINE1\n'), true);

  const root = process.cwd();
  // package-lock.json exists for reproducible npm ci
  assert.equal(fs.existsSync(path.join(root, 'package-lock.json')), true);

  // firebase.json preserves exact named database
  const fbJson = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  assert.equal(fbJson.firestore.database, 'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693');

  // GitHub workflow is frontend-only (no broken unconfigured functions deploy, no auto rules deploy)
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/static.yml'), 'utf8');
  assert.match(workflow, /npm ci/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /(npm test|npx tsx --test)/);
  assert.match(workflow, /VITE_API_BASE_URL/);
  assert.doesNotMatch(workflow, /--only[^\n]*functions/);
  assert.doesNotMatch(workflow, /firestore:rules/);

  // .env.example has zero real secrets
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.match(envExample, /FIREBASE_SERVICE_ACCOUNT_JSON=""/);
  assert.match(envExample, /VITE_API_BASE_URL=""/);
  assert.match(envExample, /VITE_FIREBASE_VAPID_KEY=""/);
  assert.doesNotMatch(envExample, /BEGIN PRIVATE KEY|AIza[0-9A-Za-z_-]{20}/);

  // Always-on backend deployment configs exist
  assert.equal(fs.existsSync(path.join(root, 'Dockerfile')), true);
  assert.equal(fs.existsSync(path.join(root, 'render.yaml')), true);
  assert.equal(fs.existsSync(path.join(root, 'DEPLOYMENT.md')), true);
});
