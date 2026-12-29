import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_SECTIONS,
  normalizeLegacyAdminTab,
  resolveAdminSection,
} from '../../src/lib/adminRoutes.ts';
import {resolveRoleManifest} from '../../src/lib/roleManifest.ts';
import {resolveOrderStatusMeta} from '../../src/design/components.tsx';
import type {AdminTab} from '../../src/types.ts';
import {
  __resetServerAuthTestHooks,
  __setServerAuthTestHooks,
  app,
} from '../../server.ts';

const ALL_LEGACY_TABS: AdminTab[] = [
  'dashboard',
  'counter_monitor',
  'access_control',
  'departments',
  'pos',
  'orders',
  'offers',
  'waiter',
  'whatsapp_bot',
  'kds',
  'menu',
  'inventory',
  'finance',
  'staff',
  'waiters',
  'riders',
  'customers',
  'reports',
  'daily_reports',
  'ai_manager',
  'backend_health',
  'settings',
];

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('single-owner scan: no duplicate assign, transition, COD confirm, or print actions outside owners', () => {
  // Team E, 27 Dec: purana test exact 'Open in Counter' label maangta tha.
  // Naya hukum (Counter 3 button, print aik dafa, total sale sirf Admin) ke
  // baad ye Admin oversight screens read-only hain aur action Counter ke
  // paas hai, label badal gaya hai. Test ab label ki jagah asal single-owner
  // substance pin karta hai: koi duplicate action nahi, delegation saaf likhi hai.
  const kdsSource = fs.readFileSync(path.resolve('src/components/KdsAndPrintView.tsx'), 'utf8');
  assert.equal(kdsSource.includes('assignRiderToOrder('), false);
  assert.equal(kdsSource.includes('transitionOrderStage('), false);
  assert.equal(kdsSource.includes('printOrderReceipts('), false);
  assert.equal(kdsSource.includes('Read-only Oversight Footer'), true, 'KDS oversight must stay read-only');
  assert.equal(kdsSource.includes('Managed in Counter'), true, 'KDS must delegate order actions to Counter');
  assert.equal(kdsSource.includes('Awaiting rider in Counter'), true, 'KDS must delegate rider assignment to Counter');
  assert.equal(kdsSource.includes('Managed in Counter'), true);

  const ridersAdminSource = fs.readFileSync(path.resolve('src/components/StaffAndRidersView.tsx'), 'utf8');
  assert.equal(ridersAdminSource.includes('confirmRiderCashAtCounter'), false, 'COD cash confirm belongs only to Counter');
  assert.equal(ridersAdminSource.includes('Confirm Cash'), false);
  assert.equal(
    ridersAdminSource.includes('COD Cash Handover Ledger'),
    true,
    'Admin riders view keeps the read-only COD ledger, confirm stays at Counter',
  );
  assert.equal(ridersAdminSource.includes('received_at_counter'), true, 'Ledger only reports Counter-confirmed cash');

  const waBotSource = fs.readFileSync(path.resolve('src/components/WhatsAppOrderBotView.tsx'), 'utf8');
  assert.equal(waBotSource.includes('printOrderReceipts'), false, 'WhatsApp bot must delegate printing to Counter');
  assert.equal(waBotSource.includes('embeddedInCounter'), true, 'WhatsApp import runs embedded in Counter for printing');
  assert.equal(waBotSource.includes('Back to Counter'), true);
  assert.equal(waBotSource.includes("printStatus: 'not_printed'"), true, 'Imported order starts unprinted, Counter prints once');
  assert.equal(ridersAdminSource.includes('received_at_counter'), true);

  const waBotSource2 = fs.readFileSync(path.resolve('src/components/WhatsAppOrderBotView.tsx'), 'utf8');
  assert.equal(waBotSource2.includes('printOrderReceipts'), false, 'WhatsApp bot must delegate printing to Counter');
  assert.equal(waBotSource2.includes('Back to Counter'), true);

  // AdminLayout Admin AI ka kitchen_print action chalata hai (server prompt
  // mein allowed admin action). Print aik dafa hukum ke mutabiq ye seedha
  // printer nahi chalata: printOrderReceipts sirf preview kholta hai aur
  // asal print executeDirectPrint (claim/guard wala raasta) se confirm hota hai.
  const adminLayoutSource = fs.readFileSync(path.resolve('src/components/AdminLayout.tsx'), 'utf8');
  assert.equal(
    adminLayoutSource.split('printOrderReceipts(matched').length - 1,
    1,
    'AdminLayout may request print only from the single Admin AI kitchen_print action',
  );
  assert.equal(adminLayoutSource.includes("act.type === 'kitchen_print'"), true);
  assert.equal(adminLayoutSource.includes('onConfirmPrint={executeDirectPrint}'), true, 'Admin print confirms via guarded executeDirectPrint');
  assert.equal(adminLayoutSource.includes('dispatchRawBt'), false, 'AdminLayout must not bypass the print-once guard to RawBT');
  assert.equal(adminLayoutSource.includes('kitchen_print'), true);

  const aiViewSource = fs.readFileSync(path.resolve('src/components/AiAgentView.tsx'), 'utf8');
  assert.equal(aiViewSource.includes('printOrderReceipts('), false, 'AiAgentView buttons must delegate printing to Counter');
  assert.equal(aiViewSource.includes('Open in Counter to Print'), true);

  const ordersSource = fs.readFileSync(path.resolve('src/components/OrdersView.tsx'), 'utf8');
  assert.equal(ordersSource.includes('Reprint customer copy'), true, 'OrdersView owns Admin customer-copy reprint');

  const counterSource = fs.readFileSync(path.resolve('src/components/CounterApp.tsx'), 'utf8');
  assert.equal(counterSource.includes('Start preparing'), true);
  assert.equal(counterSource.includes('resolveBestAvailableRider'), true);
  assert.equal(counterSource.includes('confirmRiderCashAtCounter('), true);
});

test('CustomerSettingsPanel renders Staff portals after Terms & Conditions with Kitchen gated', () => {
  const src = fs.readFileSync(path.resolve('src/components/CustomerSettingsPanel.tsx'), 'utf8');
  assert.equal(src.includes('Staff portals'), true);
  assert.equal(src.includes('kitchenModeEnabled'), true);
  assert.equal(src.includes('No access — ask admin to allow this Gmail'), true);
  assert.equal(src.includes('Switch account'), true);
  const termsIdx = src.indexOf('Terms &amp; Conditions') !== -1 ? src.indexOf('Terms &amp; Conditions') : src.indexOf('Terms & Conditions');
  const portalsIdx = src.indexOf('Staff portals');
  assert.ok(portalsIdx > termsIdx && termsIdx >= 0, 'Staff portals must appear after Terms & Conditions');
});

test('adminRoutes consolidates Admin into 6 sections and maps all legacy tabs', () => {
  assert.equal(ADMIN_SECTIONS.length, 6);
  assert.deepEqual(
    ADMIN_SECTIONS.map((s) => s.id),
    ['home', 'orders', 'menu', 'staff', 'money', 'settings'],
  );
  assert.equal(normalizeLegacyAdminTab('pos'), 'dashboard');
  for (const tab of ALL_LEGACY_TABS) {
    const section = resolveAdminSection(tab);
    assert.ok(['home', 'orders', 'menu', 'staff', 'money', 'settings'].includes(section), `tab ${tab}`);
  }
});

test('roleManifest resolves distinct manifests for all portals and files exist', () => {
  const roles = ['customer', 'counter', 'waiter', 'rider', 'admin', 'kitchen'] as const;
  for (const role of roles) {
    const meta = resolveRoleManifest(role);
    assert.ok(meta.href.startsWith('./manifests/'));
    const diskPath = path.resolve('public', meta.href.replace(/^\.\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `manifest missing: ${diskPath}`);
  }
});

test('resolveOrderStatusMeta provides single-source-of-truth labels and tones', () => {
  assert.equal(resolveOrderStatusMeta('new').label, 'New');
  assert.equal(resolveOrderStatusMeta('preparing').label, 'Preparing');
  assert.equal(resolveOrderStatusMeta('ready').label, 'Ready');
  assert.equal(resolveOrderStatusMeta('out_for_delivery').label, 'On the way');
  assert.equal(resolveOrderStatusMeta('delivered', null, 'paid').label, 'Delivered');
  assert.equal(resolveOrderStatusMeta('delivered', null, 'unpaid').label, 'Delivered (COD due)');
  assert.equal(resolveOrderStatusMeta('cancelled').tone, 'danger');
});

test('POST /api/orders/create recomputes totals, enforces pause/blocklist/phone validation and App Check', async () => {
  const saved: Array<{id: string; orderDoc: Record<string, unknown>; trackingDoc: Record<string, unknown>}> = [];
  let seq = 141;

  const baseCatalog = {
    menuItems: [{id: 'm1', name: 'Chicken Karahi', pricePkr: 1500, available: true}],
    dailyOffers: [],
    settings: {
      defaultDeliveryFeePkr: 150,
      taxPercent: 0,
      minDeliveryOrderPkr: 500,
      pauseOnlineOrders: false,
      pauseOnlineOrdersMessage: '',
      blockedPhones: ['03009999999'],
    },
  };

  __setServerAuthTestHooks({
    orderStore: {
      getCatalog: async () => baseCatalog,
      nextDailyOrderSequence: async () => ++seq,
      saveOrder: async (id, orderDoc, trackingDoc) => {
        saved.push({id, orderDoc, trackingDoc});
      },
    },
    verifyAppCheck: async (token) => token === 'valid-appcheck',
  });

  try {
    await withServer(async (baseUrl) => {
      // 1. Valid order with tampered unitPricePkr is recomputed server-side
      const okRes = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          orderType: 'delivery',
          customerName: 'Usman',
          customerPhone: '03001234567',
          deliveryAddress: 'Street 4, Dera Ghazi Khan',
          items: [{itemId: 'm1', quantity: 2, unitPricePkr: 1}],
        }),
      });
      assert.equal(okRes.status, 201);
      const okJson = (await okRes.json()) as {
        ok: boolean;
        orderNumber: string;
        subtotalPkr: number;
        deliveryFeePkr: number;
        totalPkr: number;
      };
      assert.equal(okJson.ok, true);
      assert.equal(okJson.orderNumber, '#0142');
      assert.equal(okJson.subtotalPkr, 3000);
      assert.equal(okJson.deliveryFeePkr, 150);
      assert.equal(okJson.totalPkr, 3150);
      assert.equal(saved.length, 1);

      // 2. Blocked phone rejected with 403
      const blockedRes = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          orderType: 'delivery',
          customerName: 'Test',
          customerPhone: '03009999999',
          deliveryAddress: 'Street 1, Dera Ghazi Khan',
          items: [{itemId: 'm1', quantity: 1}],
        }),
      });
      assert.equal(blockedRes.status, 403);

      // 3. Invalid phone rejected with 400
      const badPhoneRes = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          orderType: 'delivery',
          customerName: 'Test',
          customerPhone: '123',
          deliveryAddress: 'Street 1, Dera Ghazi Khan',
          items: [{itemId: 'm1', quantity: 1}],
        }),
      });
      assert.equal(badPhoneRes.status, 400);

      // 4. Paused online ordering returns 503
      baseCatalog.settings.pauseOnlineOrders = true;
      const pausedRes = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          orderType: 'takeaway',
          customerName: 'Ali',
          customerPhone: '03112223334',
          items: [{itemId: 'm1', quantity: 1}],
        }),
      });
      assert.equal(pausedRes.status, 503);
      baseCatalog.settings.pauseOnlineOrders = false;

      // 5. Missing App Check rejected when REQUIRE_APP_CHECK=true
      process.env.REQUIRE_APP_CHECK = 'true';
      try {
        const noAcRes = await fetch(`${baseUrl}/api/orders/create`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            orderType: 'takeaway',
            customerName: 'Ali',
            customerPhone: '03112223335',
            items: [{itemId: 'm1', quantity: 1}],
          }),
        });
        assert.equal(noAcRes.status, 401);
      } finally {
        delete process.env.REQUIRE_APP_CHECK;
      }

      // 6. /api/push/notify-new-order rejects unauthenticated callers
      const unauthPush = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'x'}),
      });
      assert.ok(unauthPush.status === 401 || unauthPush.status === 403);
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});
