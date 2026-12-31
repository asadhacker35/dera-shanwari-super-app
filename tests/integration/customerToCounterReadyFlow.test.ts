import test from 'node:test';
import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {
  app,
  invalidateOrderCatalogCache,
  loadOrderCatalogCached,
  __setServerAuthTestHooks,
  __resetServerAuthTestHooks,
} from '../../server.ts';
import {
  __resetPushRegistryForTests,
  dispatchOrderLifecycleNotifications,
  registerPushDeviceToken,
} from '../../server/pushNotifications.ts';
import {
  buildServerOrderCreatePayload,
  isAutoRetryableOrderSyncError,
  submitCustomerOrderToServer,
} from '../../src/lib/customerOrderClient.ts';
import {recomputeOrderTotals} from '../../src/lib/orderFlowHardening.ts';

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

test('loadOrderCatalogCached falls back to bundled 92-dish sourceCatalog.json when Firestore is unavailable (fixes Menu abhi load nahi hua)', async () => {
  invalidateOrderCatalogCache();
  const catalog = await loadOrderCatalogCached({
    adminDb: null,
    supabaseReady: false,
  });

  assert.ok(catalog.menuItems.length >= 92, `Expected >= 92 bundled menu items, got ${catalog.menuItems.length}`);
  const beefKarahi = catalog.menuItems.find((m) =>
    String(m.name || '').toLowerCase().includes('special shanwari beef karahi'),
  );
  assert.ok(beefKarahi, 'Bundled catalog must contain Special Shanwari Beef Karahi');
  assert.equal(beefKarahi.pricePkr, 1250);
  assert.equal(beefKarahi.available, true);
});

test('recomputeOrderTotals supports normalized-name fallback for unknown itemId while strictly blocking explicitly unavailable items', () => {
  const catalog = [
    {id: 'karahi_live_1', name: 'Special Shanwari Beef Karahi', pricePkr: 1250, available: true},
    {id: 'tikka_off', name: 'Malai Boti', pricePkr: 600, available: false},
  ];

  // Unknown itemId (e.g. from cached client menu) resolves cleanly by exact normalized dish name
  const okRes = recomputeOrderTotals({
    orderType: 'delivery',
    items: [{itemId: 'legacy_old_id', name: 'Special Shanwari Beef Karahi', quantity: 1}],
    menuItems: catalog,
    defaultDeliveryFeePkr: 50,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.subtotalPkr, 1250);
  assert.equal(okRes.deliveryFeePkr, 50);
  assert.equal(okRes.totalPkr, 1300);

  // Explicitly matched unavailable item MUST still be rejected
  const blockedRes = recomputeOrderTotals({
    orderType: 'delivery',
    items: [{itemId: 'tikka_off', name: 'Malai Boti', quantity: 1}],
    menuItems: catalog,
    defaultDeliveryFeePkr: 50,
  });
  assert.equal(blockedRes.ok, false);
});

test('isAutoRetryableOrderSyncError classifies transient 503 and Menu abhi load nahi hua errors as auto-retryable', () => {
  assert.equal(
    isAutoRetryableOrderSyncError('Menu abhi load nahi hua, thodi dair baad dobara try karein.'),
    true,
  );
  assert.equal(isAutoRetryableOrderSyncError('Could not submit order (HTTP 503).'), true);
  assert.equal(isAutoRetryableOrderSyncError('Server is waking up'), true);
  assert.equal(isAutoRetryableOrderSyncError('Enter a valid Pakistan mobile number (03XXXXXXXXX).'), false);
  assert.equal(isAutoRetryableOrderSyncError('Online ordering is temporarily paused.'), true);
  assert.equal(isAutoRetryableOrderSyncError('Invalid quantity for "Beef Karahi".'), false);
});

test('End-to-end Customer -> Counter -> Accepted -> Preparing -> Ready flow works even with empty Firestore menuItems and dispatches pushes', async () => {
  __resetServerAuthTestHooks();
  __resetPushRegistryForTests();
  invalidateOrderCatalogCache();

  const orders = new Map<string, Record<string, unknown>>();
  const tracking = new Map<string, Record<string, unknown>>();
  const deliveredPushes: Array<{token: string; title: string; nextStatus?: string}> = [];

  await registerPushDeviceToken({
    userUid: 'counter_flow_uid',
    userEmail: 'counter.flow@gmail.com',
    portal: 'counter',
    role: 'counter',
    fcmToken: 'fcm_counter_flow_token_1234567890',
    deviceId: 'dev_counter_flow',
  });
  await registerPushDeviceToken({
    userUid: 'cust_flow_uid',
    userEmail: 'customer.flow@gmail.com',
    portal: 'customer',
    role: 'customer',
    fcmToken: 'fcm_customer_flow_token_9876543210',
    deviceId: 'dev_cust_flow',
  });

  const bundledCatalog = await loadOrderCatalogCached({
    adminDb: null,
    supabaseReady: false,
  });

  let seq = 478;
  __setServerAuthTestHooks({
    forceFcmConfigured: true,
    sendFcmPush: async (token, payload) => {
      const msg = payload.message as {notification?: {title?: string}; data?: Record<string, string>};
      deliveredPushes.push({
        token,
        title: String(msg.notification?.title || ''),
        nextStatus: msg.data?.status,
      });
      return {ok: true, statusCode: 200};
    },
    orderStore: {
      // Simulate bundled catalog fallback when Firestore is empty/unreachable
      getCatalog: async () => bundledCatalog,
      getExistingOrder: async (id) => orders.get(id) || null,
      nextDailyOrderSequence: async () => {
        seq += 1;
        return seq;
      },
      saveOrder: async (orderId, orderDoc, trackingDoc) => {
        orders.set(orderId, orderDoc);
        tracking.set(orderId, trackingDoc);
      },
    },
  });

  try {
    await withLiveServer(async (baseUrl) => {
      const clientOrderId = 'ord_ds_0478_598_flow';
      const payload = buildServerOrderCreatePayload({
        clientOrderId,
        orderType: 'delivery',
        customerName: 'Muhammad Ali',
        customerPhone: '03001234567',
        deliveryAddress: 'Dera Ghazi Khan Main Bazar',
        paymentMethod: 'Cash on Delivery',
        cartLines: [
          {
            lineId: 'line_beef_karahi',
            itemId: '06ee7bfb-6ccd-4e4d-a385-615108d0ca44',
            name: 'Special Shanwari Beef Karahi',
            unitPricePkr: 1, // tampered client price — server must use Rs 1,250 from catalog!
            quantity: 1,
            lineTotalPkr: 1,
          },
        ],
      });

      const created = await submitCustomerOrderToServer(payload, {
        endpointUrl: `${baseUrl}/api/orders/create`,
      });
      assert.equal(created.ok, true, `Expected order to succeed, got: ${!created.ok ? created.error : ''}`);
      if (!created.ok) return;

      assert.equal(created.orderId, clientOrderId);
      assert.equal(created.subtotalPkr, 1250);
      assert.equal(created.deliveryFeePkr, 150);
      assert.equal(created.totalPkr, 1400);
      assert.equal(created.status, 'new');
      assert.ok(orders.has(clientOrderId), 'Order must be saved for Counter');
      assert.ok(
        deliveredPushes.some((p) => p.token === 'fcm_counter_flow_token_1234567890'),
        'Counter must receive new-order push notification',
      );

      // Simulate Counter advancing order: new -> accepted -> preparing -> ready
      const stages: Array<[string, string]> = [
        ['new', 'accepted'],
        ['accepted', 'preparing'],
        ['preparing', 'ready'],
      ];
      for (const [prev, next] of stages) {
        deliveredPushes.length = 0;
        const current = orders.get(clientOrderId)!;
        orders.set(clientOrderId, {...current, status: next});
        tracking.set(clientOrderId, {...tracking.get(clientOrderId)!, status: next});

        await dispatchOrderLifecycleNotifications({
          orderId: clientOrderId,
          orderNumber: created.orderNumber,
          orderType: 'delivery',
          previousStatus: prev,
          nextStatus: next,
          customerUid: 'cust_flow_uid',
          customerEmail: 'customer.flow@gmail.com',
          fcmPushConfigured: true,
          sendTransport: async (token, msgPayload) => {
            const msg = msgPayload.message as {notification?: {title?: string}; data?: Record<string, string>};
            deliveredPushes.push({
              token,
              title: String(msg.notification?.title || ''),
              nextStatus: msg.data?.status,
            });
            return {ok: true, statusCode: 200};
          },
        });

        assert.equal(tracking.get(clientOrderId)?.status, next);
        assert.ok(
          deliveredPushes.some((p) => p.token === 'fcm_customer_flow_token_9876543210'),
          `Customer must receive push notification when Counter sets status to ${next}`,
        );
      }

      assert.equal(orders.get(clientOrderId)?.status, 'ready');
      assert.equal(tracking.get(clientOrderId)?.status, 'ready');
    });
  } finally {
    __resetServerAuthTestHooks();
    __resetPushRegistryForTests();
  }
});
