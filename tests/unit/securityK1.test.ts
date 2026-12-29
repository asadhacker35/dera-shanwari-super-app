// K1 security test (J6 S1 rider PIN, S2 TID dobara, S3 QR table).
process.env.QR_TABLE_TOKEN_SECRET = 'k1-test-qr-secret-not-real';
process.env.RIDER_SESSION_SECRET = 'k1-test-rider-secret-not-real';

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {
  PinAttemptLimiter,
  decideQrTable,
  decideRiderPinLogin,
  hashRiderPin,
  isValidRiderPin,
  normalizeTransactionId,
  signRiderToken,
  signTableQrToken,
  verifyRiderPin,
  verifyRiderToken,
  verifyTableQrToken,
} from '../../server/securityK1.ts';
import {buildServerOrderCreatePayload} from '../../src/lib/customerOrderClient.ts';

const serverMod = await import('../../server.ts');
const {app, __setServerAuthTestHooks, __resetServerAuthTestHooks} = serverMod;

test('K1 S1: PIN hash mein hai, sahi PIN pass, ghalat aur aam PIN band', () => {
  const stored = hashRiderPin('482916');
  assert.equal(stored.includes('482916'), false);
  assert.equal(verifyRiderPin('482916', stored), true);
  assert.equal(verifyRiderPin('482917', stored), false);
  assert.equal(verifyRiderPin('', stored), false);
  assert.equal(isValidRiderPin('482916'), true);
  assert.equal(isValidRiderPin('1234'), false);
  assert.equal(isValidRiderPin('1111'), false);
  assert.equal(isValidRiderPin('12'), false);
  assert.equal(isValidRiderPin('abcd'), false);
});

test('K1 S1: rider token expiry lazmi, purana bina-exp token reject, pv mehfooz', () => {
  const secret = 'test-secret';
  const now = Date.now();
  const token = signRiderToken(secret, 'rider_0300', '03001234567', 3, now);
  const claims = verifyRiderToken(secret, token, now + 1000);
  assert.equal(claims?.riderId, 'rider_0300');
  assert.equal(claims?.pv, 3);
  // 31 din baad band
  assert.equal(verifyRiderToken(secret, token, now + 31 * 24 * 60 * 60 * 1000), null);
  // Purana token jis mein exp nahi tha
  const payload = Buffer.from(JSON.stringify({riderId: 'rider_0300', phone: '03001234567', iat: now})).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  assert.equal(verifyRiderToken(secret, `${payload}.${sig}`, now), null);
  // Tamper band
  assert.equal(verifyRiderToken(secret, `${payload}x.${sig}`, now), null);
});

test('K1 S1: approved rider PIN faisla, purana rider grace, grace baad band', () => {
  const now = Date.parse('2026-12-27T00:00:00Z');
  // PIN set, PIN nahi diya: band
  assert.equal(
    decideRiderPinLogin({status: 'approved', hasPin: true, pinProvided: false, pinCorrect: false, nowMs: now}).allowed,
    false,
  );
  // PIN set, ghalat: band
  const wrong = decideRiderPinLogin({status: 'approved', hasPin: true, pinProvided: true, pinCorrect: false, nowMs: now});
  assert.equal(wrong.allowed, false);
  if (!wrong.allowed) assert.equal(wrong.code, 'pin_invalid');
  // PIN set, sahi: pass
  assert.equal(
    decideRiderPinLogin({status: 'approved', hasPin: true, pinProvided: true, pinCorrect: true, nowMs: now}).allowed,
    true,
  );
  // Purana rider PIN nahi, grace ke andar: pass lekin pinSetupRequired
  const grace = decideRiderPinLogin({
    status: 'approved', hasPin: false, pinProvided: false, pinCorrect: false,
    nowMs: now, graceUntilMs: now + 14 * 24 * 60 * 60 * 1000,
  });
  assert.equal(grace.allowed, true);
  if (grace.allowed) assert.equal(grace.pinSetupRequired, true);
  // Grace guzar gaya: band, Admin se PIN lazmi
  const after = decideRiderPinLogin({
    status: 'approved', hasPin: false, pinProvided: false, pinCorrect: false,
    nowMs: now, graceUntilMs: now - 1000,
  });
  assert.equal(after.allowed, false);
  if (!after.allowed) assert.equal(after.code, 'pin_not_set');
  // Pending rider status dekh sakta hai
  assert.equal(
    decideRiderPinLogin({status: 'pending', hasPin: false, pinProvided: false, pinCorrect: false, nowMs: now}).allowed,
    true,
  );
});

test('K1 S1: PIN andaza had, 5 ghalat par lock', () => {
  const limiter = new PinAttemptLimiter(5, 15 * 60_000, 15 * 60_000);
  const now = Date.now();
  for (let i = 0; i < 4; i += 1) limiter.recordFailure('03001234567', now);
  assert.equal(limiter.isLocked('03001234567', now), false);
  limiter.recordFailure('03001234567', now);
  assert.equal(limiter.isLocked('03001234567', now), true);
  assert.equal(limiter.isLocked('03001234567', now + 16 * 60_000), false);
  limiter.recordSuccess('03001234567');
  assert.equal(limiter.isLocked('03001234567', now), false);
});

test('K1 S3: signed QR token sirf wahi table, badalna band', () => {
  const secret = 'qr-test-secret';
  const token = signTableQrToken(secret, 'table_5');
  assert.equal(verifyTableQrToken(secret, token), 'table_5');
  assert.equal(verifyTableQrToken('doosra-secret', token), null);
  assert.equal(verifyTableQrToken(secret, `${token.slice(0, -2)}xx`), null);
  assert.equal(verifyTableQrToken(secret, true), null);
  assert.equal(verifyTableQrToken(secret, ''), null);
});

test('K1 S3: QR faisla, farzi table band, purana card legacy unverified', () => {
  const now = Date.parse('2026-12-27T00:00:00Z');
  const verified = decideQrTable({tokenTableId: 'table_5', requestedTableId: 'table_5', tableExists: true, hasValidPhone: false, nowMs: now});
  assert.equal(verified.allowed, true);
  if (verified.allowed) {
    assert.equal(verified.verified, true);
    assert.equal(verified.phoneBypass, true);
  }
  const mismatch = decideQrTable({tokenTableId: 'table_5', requestedTableId: 'table_9', tableExists: true, hasValidPhone: false, nowMs: now});
  assert.equal(mismatch.allowed, false);
  const fake = decideQrTable({tokenTableId: null, requestedTableId: 'table_99', tableExists: false, hasValidPhone: false, nowMs: now});
  assert.equal(fake.allowed, false);
  if (!fake.allowed) assert.equal(fake.code, 'table_not_found');
  const legacy = decideQrTable({tokenTableId: null, requestedTableId: 'table_5', tableExists: true, hasValidPhone: false, nowMs: now});
  assert.equal(legacy.allowed, true);
  if (legacy.allowed) {
    assert.equal(legacy.verified, false);
    assert.equal(legacy.verification, 'legacy_unverified');
  }
  const afterGrace = decideQrTable({
    tokenTableId: null, requestedTableId: 'table_5', tableExists: true, hasValidPhone: false,
    nowMs: now, tokenRequiredFromMs: now - 1000,
  });
  assert.equal(afterGrace.allowed, false);
  const withPhone = decideQrTable({
    tokenTableId: null, requestedTableId: 'table_5', tableExists: true, hasValidPhone: true,
    nowMs: now, tokenRequiredFromMs: now - 1000,
  });
  assert.equal(withPhone.allowed, true);
  if (withPhone.allowed) assert.equal(withPhone.verified, false);
});

test('K1 S2: TID normalize, space dash chhoti bari aik hi TID', () => {
  assert.equal(normalizeTransactionId(' ep-9911 22 '), 'EP991122');
  assert.equal(normalizeTransactionId('EP991122'), 'EP991122');
  assert.equal(normalizeTransactionId(''), '');
});

test('K1: server code mein surakh band hain, static saboot', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  // Client boolean se verified nahi banta
  assert.equal(src.includes('if (body.qrVerifiedTable === true) orderDoc.qrVerifiedTable = true'), false);
  assert.match(src, /orderDoc\.qrVerifiedTable = qrDecision\.verified/);
  // Naam/plate overwrite band
  assert.equal(src.includes('if (cleanName) updates.name = cleanName'), false);
  assert.equal(src.includes('if (cleanPlate) updates.plateNumber = cleanPlate'), false);
  // PIN hash riderSecrets mein, Admin endpoint auth ke saath
  assert.match(src, /collection\('riderSecrets'\)/);
  assert.match(src, /\/api\/admin\/riders\/:riderId\/pin/);
  assert.match(src, /duplicate_transaction_id/);
  assert.match(src, /paymentTidRegistry/);
});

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

test('K1 live: TID dobara reject, QR farzi/mismatch reject, signed verified, boolean unverified', async () => {
  __resetServerAuthTestHooks();
  const orders = new Map<string, Record<string, unknown>>();
  const tidRegistry = new Map<string, string>();
  const tables = new Set(['table_5', 'table_8']);
  let seq = 0;
  __setServerAuthTestHooks({
    orderStore: {
      getCatalog: async () => ({
        menuItems: [{id: 'item_karahi', name: 'Chicken Karahi Full', pricePkr: 2400, available: true}],
        dailyOffers: [],
        settings: {defaultDeliveryFeePkr: 150, taxPercent: 0, minDeliveryOrderPkr: 0, pauseOnlineOrders: false, blockedPhones: []},
      }),
      getExistingOrder: async (orderId: string) => orders.get(orderId) || null,
      nextDailyOrderSequence: async () => { seq += 1; return seq; },
      saveOrder: async (orderId, orderDoc) => { orders.set(orderId, orderDoc); },
      tableExists: async (tableId: string) => tables.has(tableId),
      claimTransactionId: async (normalized: string, orderId: string) => {
        const owner = tidRegistry.get(normalized);
        if (owner && owner !== orderId) return {ok: false, duplicateOrderId: owner};
        tidRegistry.set(normalized, orderId);
        return {ok: true};
      },
    },
  });
  const karahi = [{lineId: 'l1', itemId: 'item_karahi', name: 'Chicken Karahi Full', unitPricePkr: 2400, quantity: 1, lineTotalPkr: 2400}];
  const post = async (baseUrl: string, payload: unknown) => {
    const res = await fetch(`${baseUrl}/api/orders/create`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    return {status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown>};
  };
  try {
    await withLiveServer(async (baseUrl) => {
      // Pehla order TID ke saath pass
      const first = await post(baseUrl, buildServerOrderCreatePayload({
        clientOrderId: 'k1_order_tid_1', orderType: 'takeaway', customerName: 'Ali',
        customerPhone: '03001110001', paymentMethod: 'JazzCash', transactionId: 'JC-778899',
        cartLines: karahi as never,
      }));
      assert.equal(first.status, 201, JSON.stringify(first.json));
      // Wahi TID doosre order par, likhai badal kar bhi reject
      const dup = await post(baseUrl, buildServerOrderCreatePayload({
        clientOrderId: 'k1_order_tid_2', orderType: 'takeaway', customerName: 'Bilal',
        customerPhone: '03001110002', paymentMethod: 'JazzCash', transactionId: 'jc 778899',
        cartLines: karahi as never,
      }));
      assert.equal(dup.status, 409, JSON.stringify(dup.json));
      assert.equal(dup.json.code, 'duplicate_transaction_id');
      assert.equal(orders.has('k1_order_tid_2'), false);
      // Farzi table, client boolean ke saath bhi reject
      const fake = await post(baseUrl, {
        clientOrderId: 'k1_order_fake_table', orderType: 'dine_in', customerName: '',
        customerPhone: 'Table-99', tableId: 'table_99', tableLabel: 'Table 99',
        qrVerifiedTable: true, paymentMethod: 'Cash',
        items: [{itemId: 'item_karahi', quantity: 1}],
      });
      assert.equal(fake.status, 400, JSON.stringify(fake.json));
      assert.equal(fake.json.code, 'table_not_found');
      // Signed token table_5 ka, order table_8 par: reject
      const token5 = signTableQrToken('k1-test-qr-secret-not-real', 'table_5');
      const mismatch = await post(baseUrl, buildServerOrderCreatePayload({
        clientOrderId: 'k1_order_qr_mismatch', orderType: 'dine_in', customerName: '',
        customerPhone: '', tableId: 'table_8', tableLabel: 'Table 8', guestCount: 2,
        qrTableToken: token5, paymentMethod: 'Cash', cartLines: karahi as never,
      }));
      assert.equal(mismatch.status, 400, JSON.stringify(mismatch.json));
      assert.equal(mismatch.json.code, 'qr_table_mismatch');
      // Signed token sahi table: verified true, phone baghair pass
      const signed = await post(baseUrl, buildServerOrderCreatePayload({
        clientOrderId: 'k1_order_qr_signed', orderType: 'dine_in', customerName: '',
        customerPhone: '', tableId: 'table_5', tableLabel: 'Table 5', guestCount: 2,
        qrTableToken: token5, paymentMethod: 'Cash', cartLines: karahi as never,
      }));
      assert.equal(signed.status, 201, JSON.stringify(signed.json));
      assert.equal(orders.get('k1_order_qr_signed')?.qrVerifiedTable, true);
      assert.equal(orders.get('k1_order_qr_signed')?.qrTableVerification, 'signed_token');
      // Client boolean akela: order chale (purana card) lekin verified nahi
      const legacy = await post(baseUrl, {
        clientOrderId: 'k1_order_qr_legacy', orderType: 'dine_in', customerName: '',
        customerPhone: 'Table-8', tableId: 'table_8', tableLabel: 'Table 8', guestCount: 2,
        qrVerifiedTable: true, paymentMethod: 'Cash',
        items: [{itemId: 'item_karahi', quantity: 1}],
      });
      assert.equal(legacy.status, 201, JSON.stringify(legacy.json));
      assert.equal(orders.get('k1_order_qr_legacy')?.qrVerifiedTable, false);
      assert.equal(orders.get('k1_order_qr_legacy')?.qrTableVerification, 'legacy_unverified');
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});
