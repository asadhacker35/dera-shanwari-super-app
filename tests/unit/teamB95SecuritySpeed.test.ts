import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {
  __resetServerAuthTestHooks,
  __setServerAuthTestHooks,
  app,
  SUPER_ADMIN_EMAIL,
} from '../../server';

// Team B 9.5 round, security + speed. Sirf local test, live kuch nahi.
// 1. Waiter create naam wala khula nukta (Fix Team H ka baqi nukta) band.
// 2. Counter/manager/cashier completed order cancel karke total sale
//    nahi ghata sakta, sirf Admin/Owner.
// 3. Static brotli + ETag 304 pin, gzip fallback salamat.

const ROOT = path.resolve(import.meta.dirname, '../..');
const ACTIVE_RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const PROPOSED_RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules.proposed'), 'utf8');
const SERVER = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');

async function withTestServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

afterEach(() => {
  __resetServerAuthTestHooks();
});

describe('Team B 9.5: waiter create naam bandish', () => {
  it('dono rules file mein approved aur role-wala pending sirf authorized naam par', () => {
    for (const [label, rules] of [
      ['firestore.rules', ACTIVE_RULES],
      ['firestore.rules.proposed', PROPOSED_RULES],
    ] as const) {
      // Purani khuli line gayab hai.
      assert.equal(
        rules.includes(
          "request.resource.data.status == 'pending' || staffHasRole('waiter')",
        ),
        false,
        `${label}: purani khuli waiter create line nahi honi chahiye`,
      );
      assert.match(rules, /function staffAuthName\(\)/, label);
      assert.match(rules, /function isValidWaiterSelfCreate\(data\)/, label);
      // Approved sirf tab jab naam authorizedEmails walay naam se mile.
      assert.match(
        rules,
        /data\.status == 'approved'\s+&& staffHasRole\('waiter'\)\s+&& staffAuthName\(\) != ''\s+&& data\.name == staffAuthName\(\)/,
        `${label}: approved create authorized naam se bandha ho`,
      );
      // Waiter role wala pending bhi authorized naam par hi, warna
      // pending doc ka farzi naam serverName se order access de deta.
      assert.match(
        rules,
        /data\.status == 'pending'\s+&& \(\s+!staffHasRole\('waiter'\)\s+\|\| \(staffAuthName\(\) != '' && data\.name == staffAuthName\(\)\)\s+\)/,
        `${label}: role wala pending bhi authorized naam se bandha ho`,
      );
      // Pehchan bandhi hai: uid apna, email apna, field had band list.
      assert.match(rules, /data\.uid == request\.auth\.uid/, label);
      assert.match(rules, /data\.email\.lower\(\) == callerEmail\(\)/, label);
      assert.match(
        rules,
        /data\.keys\(\)\.hasOnly\(\['id', 'uid', 'email', 'name', 'phone',/,
        `${label}: self-create field had ho`,
      );
      // approvedBy khud nahi likh sakta, hasOnly mein hai hi nahi.
      const helperStart = rules.indexOf('function isValidWaiterSelfCreate(data)');
      const helper = rules.slice(helperStart, helperStart + 1600);
      assert.equal(helper.includes('approvedBy'), false, label);
      assert.equal(helper.includes('currentTableId'), false, label);
      // Create raasta helper se guzarta hai, Admin khud bana sakta hai.
      assert.match(
        rules,
        /isOwner\(\) \|\| isValidWaiterSelfCreate\(request\.resource\.data\)/,
        label,
      );
      // Update par naam bandish Fix Team H wali salamat hai.
      assert.match(
        rules,
        /resource\.data\.status == 'pending'\s+&& !staffHasRole\('waiter'\)/,
        `${label}: update naam guard salamat ho`,
      );
    }
  });
});

describe('Team B 9.5: completed order cancel sirf Admin', () => {
  it('Counter/manager completed nahi, chal raha haan, Admin/Owner haan', async () => {
    const nowIso = new Date().toISOString();
    const orders = new Map<string, Record<string, unknown>>([
      ['ord_done_1', {id: 'ord_done_1', customerUid: 'uid_cust', status: 'completed', createdAt: nowIso}],
      ['ord_deliv_2', {id: 'ord_deliv_2', customerUid: 'uid_cust', status: 'delivered', createdAt: nowIso}],
      ['ord_prep_3', {id: 'ord_prep_3', customerUid: 'uid_cust', status: 'preparing', createdAt: nowIso}],
      ['ord_done_4', {id: 'ord_done_4', customerUid: 'uid_cust', status: 'completed', createdAt: nowIso}],
      ['ord_deliv_5', {id: 'ord_deliv_5', customerUid: 'uid_cust', status: 'delivered', createdAt: nowIso}],
      ['ord_canc_6', {id: 'ord_canc_6', customerUid: 'uid_cust', status: 'cancelled', createdAt: nowIso}],
      ['ord_new_7', {id: 'ord_new_7', customerUid: 'uid_cust', status: 'new', createdAt: nowIso}],
    ]);
    const staffByEmail: Record<string, Record<string, unknown>> = {
      'counter@example.com': {active: true, status: 'active', role: 'counter', roles: ['counter']},
      'manager@example.com': {active: true, status: 'active', role: 'manager', roles: ['manager']},
      'admin@example.com': {active: true, status: 'active', role: 'admin', roles: ['admin']},
      'waiter@example.com': {active: true, status: 'active', role: 'waiter', roles: ['waiter']},
      'pending@example.com': {active: false, status: 'pending', role: 'counter', roles: ['counter']},
    };
    __setServerAuthTestHooks({
      verifyToken: async (tok) => {
        const map: Record<string, {uid: string; email: string; email_verified: boolean}> = {
          'counter-tok': {uid: 'uid_counter', email: 'counter@example.com', email_verified: true},
          'manager-tok': {uid: 'uid_manager', email: 'manager@example.com', email_verified: true},
          'admin-tok': {uid: 'uid_admin', email: 'admin@example.com', email_verified: true},
          'waiter-tok': {uid: 'uid_waiter', email: 'waiter@example.com', email_verified: true},
          'pending-tok': {uid: 'uid_pending', email: 'pending@example.com', email_verified: true},
          'owner-tok': {uid: 'uid_owner', email: SUPER_ADMIN_EMAIL, email_verified: true},
        };
        return map[tok] ?? null;
      },
      lookupDoc: async (collection, docId) => {
        if (collection !== 'authorizedEmails') return null;
        return staffByEmail[docId] ?? null;
      },
      orderStore: {
        getCatalog: async () => ({menuItems: [], dailyOffers: [], settings: {defaultDeliveryFeePkr: 150}}),
        getExistingOrder: async (id) => orders.get(id) ?? null,
        nextDailyOrderSequence: async () => 1,
        saveOrder: async () => {},
        cancelOrder: async (id, patch) => {
          const cur = orders.get(id);
          if (cur) orders.set(id, {...cur, ...patch});
        },
      },
    });

    await withTestServer(async (baseUrl) => {
      const cancel = async (token: string, orderId: string) => {
        const resp = await fetch(`${baseUrl}/api/orders/cancel`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
          body: JSON.stringify({orderId, reason: 'team b test'}),
        });
        return resp.status;
      };

      // Counter completed/delivered cancel nahi kar sakta, order salamat.
      assert.equal(await cancel('counter-tok', 'ord_done_1'), 409);
      assert.equal(orders.get('ord_done_1')?.status, 'completed');
      assert.equal(await cancel('counter-tok', 'ord_deliv_2'), 409);
      assert.equal(orders.get('ord_deliv_2')?.status, 'delivered');
      // Manager bhi completed nahi.
      assert.equal(await cancel('manager-tok', 'ord_done_1'), 409);
      // Counter chal raha order cancel kar sakta hai.
      assert.equal(await cancel('counter-tok', 'ord_prep_3'), 200);
      assert.equal(orders.get('ord_prep_3')?.status, 'cancelled');
      // Admin completed, Owner delivered cancel kar sakta hai.
      assert.equal(await cancel('admin-tok', 'ord_done_4'), 200);
      assert.equal(await cancel('owner-tok', 'ord_deliv_5'), 200);
      // Pehle se cancelled dobara cancel nahi, Owner bhi nahi.
      assert.equal(await cancel('owner-tok', 'ord_canc_6'), 409);
      // Waiter aur pending staff cancel hi nahi kar sakte.
      assert.equal(await cancel('waiter-tok', 'ord_new_7'), 403);
      assert.equal(await cancel('pending-tok', 'ord_new_7'), 403);
      assert.equal(orders.get('ord_new_7')?.status, 'new');
    });
  });
});

describe('Team B 9.5: static brotli + ETag speed pin', () => {
  it('brotli quality 9 pehle, gzip fallback, ETag 304, immutable salamat', () => {
    assert.match(SERVER, /zlib\.brotliCompress\(/);
    assert.match(SERVER, /BROTLI_PARAM_QUALITY\]: 9/);
    assert.ok(SERVER.includes("res.setHeader('Content-Encoding', 'br')"));
    assert.ok(SERVER.includes("res.setHeader('Content-Encoding', 'gzip')"));
    assert.match(SERVER, /if-none-match/);
    assert.match(SERVER, /res\.status\(304\)\.end\(\)/);
    assert.ok(SERVER.includes("'public, max-age=31536000, immutable'"));
    // q=0 wala encoding istemal nahi hoga.
    assert.match(SERVER, /match\[1\] !== '0'/);
  });
});
