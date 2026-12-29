import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildEveningReportData,
  buildEveningReportPdfBuffer,
  buildOrderEventMessage,
  canAccessWhatsAppAdminReport,
  getWhatsAppAdminConfig,
  handleWhatsAppAdminWebhook,
  isAdminReportRequest,
  notifyAdminOrderEvent,
  sendWhatsAppAdminText,
  verifyWhatsAppWebhookChallenge,
  verifyWhatsAppWebhookSignature,
  type WhatsAppFetch,
} from '../../server/whatsappAdminAgent.ts';

// WhatsApp Admin Agent, 27 Dec 2026. Zahid hukum asal code test: Admin ko
// order, kis ne, accept der, kitchen time, print waqt. Sham report PDF
// sale order late jaldi inventory lani wali cheez. Sirf Admin, Counter
// Waiter band. Env na ho to saaf band, farzi bhejhne ka dawa nahi.
// Test number aur token sab farzi test value hain, asal secret nahi.

const FAKE_ENV = {
  WHATSAPP_CLOUD_API_TOKEN: 'test-token-not-real',
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_ADMIN_NUMBER: '0300 1112233',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'test-verify-token',
  WHATSAPP_APP_SECRET: 'test-app-secret',
};

const ORDER = {
  id: 'ord_wa_1',
  orderNumber: 'DS-1042',
  channel: 'customer_web',
  orderType: 'delivery',
  status: 'ready',
  customerName: 'Bilal Ahmed',
  totalPkr: 2690,
  paidPkr: 2690,
  items: [
    {name: 'Special Mutton Karahi', quantity: 1, unitPricePkr: 2300, lineTotalPkr: 2300},
    {name: 'Garlic Naan', quantity: 3, unitPricePkr: 80, lineTotalPkr: 240},
  ],
  // 13:00 UTC = 18:00 PKT, 13:07 UTC accept, 13:32 UTC ready, 13:40 print.
  createdAt: '2026-12-27T13:00:00.000Z',
  acceptedAt: '2026-12-27T13:07:00.000Z',
  preparationStartedAt: '2026-12-27T13:07:00.000Z',
  readyAt: '2026-12-27T13:32:00.000Z',
  lastPrintedAt: '2026-12-27T13:40:00.000Z',
  prepTargetMinutes: 20,
};

test('order event message mein order number, kis ne, waqt aur total asal record se', () => {
  const created = buildOrderEventMessage(ORDER, 'order_created');
  assert.match(created, /Naya order aaya hai\. Order DS-1042/);
  assert.match(created, /Kis ne order kiya: Bilal Ahmed/);
  assert.match(created, /06:00 pm/i);
  assert.match(created, /Rs 2,690/);
  assert.match(created, /1x Special Mutton Karahi/);
});

test('accept der, kitchen time aur print waqt ka hisaab asal timestamp se', () => {
  const accepted = buildOrderEventMessage(ORDER, 'order_accepted');
  assert.match(accepted, /Accept mein der: 7 minute/);
  const ready = buildOrderEventMessage(ORDER, 'kitchen_ready');
  assert.match(ready, /Kitchen banne mein time: 25 minute/);
  assert.match(ready, /Accept mein der thi: 7 minute/);
  const printed = buildOrderEventMessage(ORDER, 'bill_printed');
  assert.match(printed, /Bill print ho gaya\. Order DS-1042/);
  assert.match(printed, /Print ka waqt: 06:40 pm/i);
  // Waqt record mein na ho to andaza nahi, saaf likha jata hai.
  const noTime = buildOrderEventMessage(
    {...ORDER, acceptedAt: undefined, autoAcceptedAt: undefined},
    'order_accepted',
  );
  assert.match(noTime, /record mein waqt nahi/);
});

test('sham report data: sale, order, late, jaldi, inventory, lani wali cheez', () => {
  const fast = {
    ...ORDER,
    id: 'ord_wa_2',
    orderNumber: 'DS-1043',
    totalPkr: 1000,
    paidPkr: 0,
    createdAt: '2026-12-27T14:00:00.000Z',
    acceptedAt: '2026-12-27T14:02:00.000Z',
    preparationStartedAt: '2026-12-27T14:02:00.000Z',
    readyAt: '2026-12-27T14:12:00.000Z',
  };
  const cancelled = {
    ...ORDER,
    id: 'ord_wa_3',
    orderNumber: 'DS-1044',
    status: 'cancelled',
    totalPkr: 5000,
  };
  const report = buildEveningReportData({
    orders: [ORDER, fast, cancelled],
    inventory: [
      {id: 'inv1', name: 'Chicken', currentStock: 2, minThreshold: 10, unit: 'kg'},
      {id: 'inv2', name: 'Atta', currentStock: 50, minThreshold: 10, unit: 'kg'},
    ],
    dateKey: '2026-12-27',
    now: new Date('2026-12-27T16:00:00.000Z'),
  });
  assert.equal(report.totalSalePkr, 3690);
  assert.equal(report.ordersCount, 2);
  assert.equal(report.cancelledCount, 1);
  assert.equal(report.lateAccept.length, 1);
  assert.equal(report.lateAccept[0].orderNumber, 'DS-1042');
  assert.equal(report.lateKitchen.length, 1);
  assert.equal(report.fastestKitchen?.orderNumber, 'DS-1043');
  assert.equal(report.fastestKitchen?.kitchenMinutes, 10);
  assert.deepEqual(report.bringList, [{name: 'Chicken', kami: 8, unit: 'kg'}]);
});

test('sham report PDF asal buffer banta hai', async () => {
  const report = buildEveningReportData({
    orders: [ORDER],
    inventory: [{id: 'inv1', name: 'Chicken', currentStock: 2, minThreshold: 10, unit: 'kg'}],
    dateKey: '2026-12-27',
  });
  const pdf = await buildEveningReportPdfBuffer(report);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  assert.ok(pdf.length > 1000, `PDF size ${pdf.length}`);
});

test('Counter Waiter Kitchen Rider report nahi le sakte, sirf Admin', () => {
  for (const role of ['counter', 'waiter', 'kitchen', 'rider', 'manager', 'cashier', '']) {
    assert.equal(canAccessWhatsAppAdminReport(role), false, role);
  }
  for (const role of ['admin', 'super_admin', 'owner']) {
    assert.equal(canAccessWhatsAppAdminReport(role), true, role);
  }
  // Server endpoint bhi Super Admin band hai, sirf UI par bharosa nahi.
  const serverSource = fs.readFileSync(
    path.join(process.cwd(), 'server.ts'),
    'utf8',
  );
  assert.match(
    serverSource,
    /'\/api\/whatsapp\/admin-agent\/report',\s*\n\s*verifyFirebaseIdToken,\s*\n\s*requireSuperAdmin,/,
  );
  assert.match(serverSource, /notifyAdminOrderEvent\(/);
});

test('env na ho to agent saaf band, setup error, message nahi jata, order nahi rukta', async () => {
  const config = getWhatsAppAdminConfig({});
  assert.equal(config.configured, false);
  assert.deepEqual(config.missing, [
    'WHATSAPP_CLOUD_API_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_ADMIN_NUMBER',
    'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    'WHATSAPP_APP_SECRET',
  ]);
  let fetchCalls = 0;
  const fetchImpl: WhatsAppFetch = async () => {
    fetchCalls += 1;
    return {ok: true, status: 200, json: async () => ({})};
  };
  const sent = await sendWhatsAppAdminText('test', {env: {}, fetchImpl});
  assert.equal(sent.sent, false);
  assert.equal(sent.skipped, true);
  assert.match(sent.reason || '', /setup mukammal nahi/);
  assert.match(sent.reason || '', /WHATSAPP_CLOUD_API_TOKEN/);
  assert.equal(fetchCalls, 0);
  // Notify kabhi throw nahi karta, is liye order flow nahi rukta.
  const notified = await notifyAdminOrderEvent(ORDER, 'order_created', {
    env: {},
    fetchImpl,
  });
  assert.equal(notified.sent, false);
  assert.match(notified.message, /DS-1042/);
});

test('configured ho to Admin number par message jata hai, duplicate event rukta hai', async () => {
  const calls: {url: string; body: unknown}[] = [];
  const fetchImpl: WhatsAppFetch = async (url, init) => {
    calls.push({url, body: init.body});
    return {
      ok: true,
      status: 200,
      json: async () => ({messages: [{id: 'wamid.test'}]}),
    };
  };
  const order = {...ORDER, id: 'ord_wa_dup', orderNumber: 'DS-2001'};
  const first = await notifyAdminOrderEvent(order, 'order_created', {
    env: FAKE_ENV,
    fetchImpl,
  });
  assert.equal(first.sent, true);
  assert.equal(first.messageId, 'wamid.test');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /graph\.facebook\.com\/v21\.0\/1234567890\/messages/);
  const body = JSON.parse(String(calls[0].body)) as {to: string; text: {body: string}};
  assert.equal(body.to, '923001112233');
  assert.match(body.text.body, /DS-2001/);
  const second = await notifyAdminOrderEvent(order, 'order_created', {
    env: FAKE_ENV,
    fetchImpl,
  });
  assert.equal(second.duplicate, true);
  assert.equal(calls.length, 1);
});

test('webhook: Admin report mange to PDF jata hai, Counter number ko kuch nahi milta', async () => {
  assert.equal(isAdminReportRequest('sham report bhejo'), true);
  assert.equal(isAdminReportRequest('aaj ki sale batao'), true);
  assert.equal(isAdminReportRequest('assalam o alaikum'), false);

  const payloadFor = (from: string, text: string) => ({
    entry: [
      {
        changes: [
          {value: {messages: [{from, type: 'text', text: {body: text}}]}},
        ],
      },
    ],
  });
  const loadReportData = async () => ({
    orders: [ORDER],
    inventory: [{id: 'inv1', name: 'Chicken', currentStock: 2, minThreshold: 10, unit: 'kg'}],
  });

  let fetchCalls = 0;
  const fetchImpl: WhatsAppFetch = async (url) => {
    fetchCalls += 1;
    if (url.endsWith('/media')) {
      return {ok: true, status: 200, json: async () => ({id: 'media_test'})};
    }
    return {ok: true, status: 200, json: async () => ({messages: [{id: 'wamid.pdf'}]})};
  };

  const counterResult = await handleWhatsAppAdminWebhook(
    payloadFor('923009998877', 'sham report bhejo'),
    {env: FAKE_ENV, fetchImpl, loadReportData},
  );
  assert.equal(counterResult.action, 'ignored_non_admin');
  assert.equal(counterResult.report, undefined);
  assert.equal(fetchCalls, 0);

  const adminResult = await handleWhatsAppAdminWebhook(
    payloadFor('923001112233', 'sham report bhejo'),
    {
      env: FAKE_ENV,
      fetchImpl,
      loadReportData,
      now: new Date('2026-12-27T16:00:00.000Z'),
    },
  );
  assert.equal(adminResult.action, 'report_sent');
  assert.equal(adminResult.report?.totalSalePkr, 2690);
  assert.equal(fetchCalls, 2);
});

test('webhook verify challenge aur signature jaanch', () => {
  const ok = verifyWhatsAppWebhookChallenge({
    mode: 'subscribe',
    token: 'test-verify-token',
    challenge: '12345',
    env: FAKE_ENV,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.challenge, '12345');
  const bad = verifyWhatsAppWebhookChallenge({
    mode: 'subscribe',
    token: 'ghalat',
    challenge: '12345',
    env: FAKE_ENV,
  });
  assert.equal(bad.ok, false);

  const rawBody = Buffer.from(JSON.stringify({entry: []}));
  const signature =
    'sha256=' +
    crypto.createHmac('sha256', 'test-app-secret').update(rawBody).digest('hex');
  assert.equal(
    verifyWhatsAppWebhookSignature({rawBody, signatureHeader: signature, env: FAKE_ENV}),
    true,
  );
  assert.equal(
    verifyWhatsAppWebhookSignature({
      rawBody,
      signatureHeader: 'sha256=deadbeef',
      env: FAKE_ENV,
    }),
    false,
  );
});
