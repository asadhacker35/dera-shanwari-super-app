import test from 'node:test';
import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {
  app,
  __resetServerAuthTestHooks,
  __setServerAuthTestHooks,
} from '../server.ts';
import {
  mapSupabaseOrderToUiRecord,
  toCanonicalOrderStatus,
  isValidCanonicalTransition,
} from '../server/supabaseAdmin.ts';
import {__setAuthMiddlewareTestVerifier} from '../src/middleware/auth.ts';
import {
  buildOrderStageTransitionPatch,
  validateOrderStatusTransition,
} from '../src/lib/orderDocumentRef.ts';
import {
  buildSupabaseOrderUpsertPayload,
  isHtmlOrProxyInterstitialResponse,
  mapSupabaseRowToUiOrder,
  mergeUnifiedOrderLists,
} from '../src/lib/supabaseOrderMapper.ts';
import {formatThermalKitchenTicket} from '../src/lib/rawbtPrint.ts';
import {isSqlClientTransientError} from '../src/lib/sqlOrdersClient.ts';
import type {OrderRecord} from '../src/types.ts';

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

test('mapSupabaseOrderToUiRecord normalizes CUSTOMER_WEBSITE and CUSTOMER_AI_CHATBOT to customer_web channel', () => {
  const webRow = {
    id: '00000000-0000-4000-8000-000000000001',
    external_id: 'ord_web_1',
    order_number: 'DS-0010',
    idempotency_key: 'ord_web_1',
    order_source: 'CUSTOMER_WEBSITE',
    order_type: 'delivery',
    status: 'NEW',
    customer_name: 'Ayesha',
    customer_phone: '03001234567',
    delivery_address: 'G-11 Markaz, Islamabad',
    subtotal_pkr: 1200,
    delivery_fee_pkr: 150,
    total_pkr: 1350,
    paid_pkr: 0,
    payment_method: 'Cash on Delivery',
    payment_status: 'unpaid',
    created_at: '2026-12-25T05:00:00.000Z',
    updated_at: '2026-12-25T05:00:00.000Z',
    order_items: [
      {
        id: 'item_1',
        menu_item_id: 'm_karahi',
        name: 'Chicken Karahi Half',
        variant_label: 'Half',
        unit_price_pkr: 1200,
        quantity: 1,
        line_total_pkr: 1200,
      },
    ],
    metadata: {},
  };

  const mapped = mapSupabaseOrderToUiRecord(webRow);
  assert.equal(mapped.id, 'ord_web_1');
  assert.equal(mapped.channel, 'customer_web');
  assert.equal(mapped.status, 'new');
  assert.equal(mapped.canonicalStatus, 'pending');
  assert.equal(mapped.totalPkr, 1350);
  assert.equal(Array.isArray(mapped.items), true);
  assert.equal((mapped.items as Array<{name: string}>)[0]?.name, 'Chicken Karahi Half');
});

test('Canonical order status mapping and transition rules stay aligned across portals', () => {
  assert.equal(toCanonicalOrderStatus('pending'), 'pending');
  assert.equal(toCanonicalOrderStatus('NEW'), 'pending');
  assert.equal(toCanonicalOrderStatus('preparing'), 'preparing');
  assert.equal(isValidCanonicalTransition('pending', 'preparing'), true);
  assert.equal(isValidCanonicalTransition('ready', 'completed'), true);
  assert.equal(isValidCanonicalTransition('completed', 'pending'), false);

  const sampleOrder = {
    id: 'ord_stage_1',
    orderNumber: 'DS-0021',
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'new',
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    items: [],
    subtotalPkr: 900,
    taxPkr: 0,
    deliveryFeePkr: 150,
    discountPkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1050,
    paidPkr: 0,
    customerName: 'Bilal',
    customerPhone: '03009876543',
    createdAt: '2026-12-25T05:00:00.000Z',
    updatedAt: '2026-12-25T05:00:00.000Z',
  } as OrderRecord;

  const check = validateOrderStatusTransition(sampleOrder, 'PREPARING');
  assert.equal(check.allowed, true);
  const built = buildOrderStageTransitionPatch({
    liveOrder: sampleOrder,
    targetStage: 'PREPARING',
    actor: 'counter@derashanwari.com',
    nowIso: '2026-12-25T05:02:00.000Z',
    prepTargetMinutes: 20,
  });
  assert.equal(built.nextLegacyStatus, 'preparing');
  assert.equal(built.orderPatch.operationalState, 'PREPARING');
});

test('POST /api/orders/create enforces idempotency on duplicate clientOrderId and blocks double writes', async () => {
  __resetServerAuthTestHooks();
  const savedOrders = new Map<string, Record<string, unknown>>();
  let seq = 0;

  __setServerAuthTestHooks({
    verifyToken: async () => ({
      uid: 'cust_uid_flow_1',
      email: 'customer@example.com',
      email_verified: true,
    }),
    orderStore: {
      getCatalog: async () => ({
        menuItems: [
          {
            id: 'm_karahi',
            name: 'Chicken Karahi Full',
            pricePkr: 2400,
            available: true,
            categoryName: 'Karahi',
          },
        ],
        dailyOffers: [],
        settings: {
          defaultDeliveryFeePkr: 150,
          taxPercent: 0,
          minDeliveryOrderPkr: 300,
          pauseOnlineOrders: false,
          blockedPhones: [],
        },
      }),
      getExistingOrder: async (orderId: string) => savedOrders.get(orderId) || null,
      nextDailyOrderSequence: async () => {
        seq += 1;
        return seq;
      },
      saveOrder: async (orderId, orderDoc) => {
        savedOrders.set(orderId, orderDoc);
      },
    },
  });

  await withLiveServer(async (baseUrl) => {
    const body = {
      clientOrderId: 'ord_idemp_test_001',
      orderType: 'delivery',
      customerName: 'Usman Tariq',
      customerPhone: '03001112233',
      deliveryAddress: 'F-8/3 Islamabad',
      paymentMethod: 'Cash on Delivery',
      items: [
        {
          itemId: 'm_karahi',
          name: 'Chicken Karahi Full',
          quantity: 1,
          unitPricePkr: 2400,
        },
      ],
    };

    const r1 = await fetch(`${baseUrl}/api/orders/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-customer-token',
      },
      body: JSON.stringify(body),
    });
    assert.equal(r1.status, 201);
    const j1 = (await r1.json()) as {ok?: boolean; duplicate?: boolean; orderId?: string};
    assert.equal(j1.ok, true);
    assert.equal(j1.orderId, 'ord_idemp_test_001');
    assert.equal(savedOrders.size, 1);

    // Retry with same clientOrderId must return duplicate: true without incrementing sequence or inserting second row
    const r2 = await fetch(`${baseUrl}/api/orders/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-customer-token',
      },
      body: JSON.stringify(body),
    });
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as {ok?: boolean; duplicate?: boolean; orderId?: string};
    assert.equal(j2.ok, true);
    assert.equal(j2.duplicate, true);
    assert.equal(seq, 1);
    assert.equal(savedOrders.size, 1);
  });

  __resetServerAuthTestHooks();
});

test('/api/sql/* endpoints enforce authentication and strict RBAC isolation', async () => {
  __resetServerAuthTestHooks();
  __setAuthMiddlewareTestVerifier(null);

  try {
    await withLiveServer(async (baseUrl) => {
      // 1. Unauthenticated requests -> 401
      const unauthGet = await fetch(`${baseUrl}/api/sql/orders`);
      assert.equal(unauthGet.status, 401);

      const unauthPatch = await fetch(`${baseUrl}/api/sql/orders/ord_1`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({status: 'preparing'}),
      });
      assert.equal(unauthPatch.status, 401);

      const unauthDelete = await fetch(`${baseUrl}/api/sql/orders/ord_1`, {
        method: 'DELETE',
      });
      assert.equal(unauthDelete.status, 401);

      // 2. Customer role blocked from mutating/deleting or accessing staff-only endpoints
      __setAuthMiddlewareTestVerifier(async (token: string) => {
        if (token === 'customer-token') {
          return {
            uid: 'cust_rbac_1',
            email: 'plain-customer@example.com',
            name: 'Plain Customer',
            email_verified: true,
          } as unknown as import('firebase-admin/auth').DecodedIdToken;
        }
        if (token === 'counter-token') {
          return {
            uid: 'counter_rbac_1',
            email: 'counter-staff@example.com',
            name: 'Counter Staff',
            email_verified: true,
          } as unknown as import('firebase-admin/auth').DecodedIdToken;
        }
        if (token === 'rider-token') {
          return {
            uid: 'rider_rbac_1',
            email: 'rider-staff@example.com',
            name: 'Rider Staff',
            email_verified: true,
          } as unknown as import('firebase-admin/auth').DecodedIdToken;
        }
        return null;
      });

      __setServerAuthTestHooks({
        lookupDoc: async (collectionPath, docId) => {
          if (collectionPath === 'authorizedEmails' && docId === 'counter-staff@example.com') {
            return {active: true, status: 'active', role: 'counter', roles: ['counter']};
          }
          if (collectionPath === 'riders' && docId === 'rider_rbac_1') {
            return {status: 'approved'};
          }
          return null;
        },
      });

      const custPut = await fetch(`${baseUrl}/api/sql/orders/ord_any`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer customer-token',
        },
        body: JSON.stringify({status: 'completed'}),
      });
      assert.equal(custPut.status, 403);

      const custPatch = await fetch(`${baseUrl}/api/sql/orders/ord_any`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer customer-token',
        },
        body: JSON.stringify({status: 'preparing'}),
      });
      assert.equal(custPatch.status, 403);

      const custDel = await fetch(`${baseUrl}/api/sql/orders/ord_any`, {
        method: 'DELETE',
        headers: {Authorization: 'Bearer customer-token'},
      });
      assert.equal(custDel.status, 403);

      // 3. Rider role blocked from full order financials & print jobs
      const riderOrders = await fetch(`${baseUrl}/api/sql/orders`, {
        headers: {Authorization: 'Bearer rider-token'},
      });
      assert.equal(riderOrders.status, 403);

      const riderPrint = await fetch(`${baseUrl}/api/sql/print-jobs`, {
        headers: {Authorization: 'Bearer rider-token'},
      });
      assert.equal(riderPrint.status, 403);

      // 4. Counter role blocked from Admin-only DELETE /api/sql/orders/:id
      const counterDel = await fetch(`${baseUrl}/api/sql/orders/ord_any`, {
        method: 'DELETE',
        headers: {Authorization: 'Bearer counter-token'},
      });
      assert.equal(counterDel.status, 403);
    });
  } finally {
    __setAuthMiddlewareTestVerifier(null);
    __resetServerAuthTestHooks();
  }
});

test('isHtmlOrProxyInterstitialResponse identifies preview proxy 200 HTML interstitials accurately', () => {
  assert.equal(isHtmlOrProxyInterstitialResponse('text/html; charset=utf-8', 'https://preview.example/__cookie_check.html'), true);
  assert.equal(isHtmlOrProxyInterstitialResponse('text/html', '/api/sql/orders'), true);
  assert.equal(isHtmlOrProxyInterstitialResponse('', '/api/sql/orders'), true);
  assert.equal(isHtmlOrProxyInterstitialResponse('application/json', 'https://preview.example/__cookie_check.html'), true);
  assert.equal(isHtmlOrProxyInterstitialResponse('application/json; charset=utf-8', 'https://preview.example/api/sql/orders'), false);
});

test('buildSupabaseOrderUpsertPayload -> mapSupabaseRowToUiOrder round-trips Customer Web COD and Counter Table orders', () => {
  const tableOrder = {
    id: 'ord_table_7_001',
    orderNumber: 'DS-0077',
    channel: 'counter_pos',
    orderSource: 'DINE_IN',
    orderType: 'dine_in',
    tableId: 'tbl_7',
    tableNumber: 7,
    tableLabel: 'Table 7',
    guestCount: 4,
    status: 'preparing',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    subtotalPkr: 2400,
    totalPkr: 2400,
    paidPkr: 0,
    items: [
      {
        itemId: 'm_karahi',
        name: 'Shanwari Mutton Karahi',
        quantity: 1,
        unitPricePkr: 2400,
        lineTotalPkr: 2400,
      },
    ],
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-25T10:01:00.000Z',
  };

  const {rowPayload, legacyPayload} = buildSupabaseOrderUpsertPayload(tableOrder.id, tableOrder);
  assert.equal(rowPayload.order_type, 'dine_in');
  assert.equal(rowPayload.status, 'preparing');
  assert.equal(legacyPayload.order_source, 'qr_dine_in');

  const ui = mapSupabaseRowToUiOrder({
    ...rowPayload,
    id: '11111111-1111-4111-8111-111111111111',
    created_at: tableOrder.createdAt,
    updated_at: tableOrder.updatedAt,
  });
  assert.equal(ui.id, 'ord_table_7_001');
  assert.equal(ui.orderType, 'dine_in');
  assert.equal(ui.tableId, 'tbl_7');
  assert.equal(ui.status, 'preparing');
  assert.equal(ui.totalPkr, 2400);
});

test('mergeUnifiedOrderLists unifies Supabase, Firestore fallback, and pending local Counter Table orders without loss', () => {
  const supabaseOrder = {
    id: 'ord_sb_1',
    orderNumber: 'DS-0010',
    orderType: 'delivery',
    status: 'new',
    totalPkr: 1250,
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-25T10:00:00.000Z',
  } as OrderRecord;

  const firestoreFallbackCustomerOrder = {
    id: 'ord_fs_cod_2',
    orderNumber: 'DS-0011',
    orderType: 'delivery',
    status: 'new',
    totalPkr: 1250,
    createdAt: '2026-12-25T10:02:00.000Z',
    updatedAt: '2026-12-25T10:02:00.000Z',
  } as OrderRecord;

  const pendingCounterTableOrder = {
    id: 'ord_tbl_pending_3',
    orderNumber: 'DS-0012',
    orderType: 'dine_in',
    tableId: 'tbl_3',
    status: 'preparing',
    totalPkr: 1800,
    pendingSync: true,
    createdAt: '2026-12-25T10:04:00.000Z',
    updatedAt: '2026-12-25T10:04:00.000Z',
  } as OrderRecord;

  const merged = mergeUnifiedOrderLists({
    supabaseOrders: [supabaseOrder],
    firestoreOrders: [firestoreFallbackCustomerOrder],
    pendingLocalOrders: [pendingCounterTableOrder],
  });

  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.map((o) => o.id),
    ['ord_tbl_pending_3', 'ord_fs_cod_2', 'ord_sb_1'],
  );
});

test('formatThermalKitchenTicket prioritizes [ DRINKS / BAR ] section before [ KITCHEN ] and tags drink-only tickets', () => {
  const mixedOrder = {
    id: 'ord_drinks_mix',
    orderNumber: 'DS-0912',
    channel: 'counter_app',
    orderType: 'dine_in',
    tableLabel: 'Table 5',
    status: 'preparing',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    subtotalPkr: 1650,
    taxPkr: 0,
    deliveryFeePkr: 0,
    discountPkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1650,
    paidPkr: 0,
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-25T10:00:00.000Z',
    items: [
      {
        lineId: 'l1',
        itemId: 'm_karahi',
        name: 'Chicken Karahi Full',
        unitPricePkr: 1400,
        quantity: 1,
        lineTotalPkr: 1400,
      },
      {
        lineId: 'l2',
        itemId: 'm_drink',
        name: '1.5L Cold Drink',
        unitPricePkr: 250,
        quantity: 1,
        lineTotalPkr: 250,
      },
    ],
  } as OrderRecord;

  const mixedKot = formatThermalKitchenTicket(mixedOrder, '80mm');
  const drinksIdx = mixedKot.indexOf('[ DRINKS / BAR ]');
  const kitchenIdx = mixedKot.indexOf('[ KITCHEN ]');
  assert.equal(drinksIdx > 0, true);
  assert.equal(kitchenIdx > drinksIdx, true);

  const drinksOnlyKot = formatThermalKitchenTicket(
    {
      ...mixedOrder,
      items: [mixedOrder.items[1]],
    },
    '80mm',
  );
  assert.equal(drinksOnlyKot.includes('[ DRINKS / BAR TICKET ]'), true);
  assert.equal(drinksOnlyKot.includes('[ KITCHEN ]'), false);
});

test('isSqlClientTransientError treats preview proxy HTML interstitials as transient fallback-safe failures', () => {
  assert.equal(
    isSqlClientTransientError({
      status: 200,
      message: 'Preview proxy or static host blocked API JSON response (HTML interstitial)',
      isProxyHtml: true,
      isTransient: true,
      needsFirestoreFallback: true,
    }),
    true,
  );
  assert.equal(
    isSqlClientTransientError({
      status: 400,
      message: 'Validation error',
      isTransient: false,
    }),
    false,
  );
});
