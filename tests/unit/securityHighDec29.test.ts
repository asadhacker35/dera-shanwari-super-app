// Security High 29 Dec 2026 trick test. Khali env, asal credential nahi,
// live database nahi. Har test Zahid ke trick list se bandha hai.
process.env.QR_TABLE_TOKEN_SECRET = 'security-high-test-qr-secret';
process.env.RIDER_SESSION_SECRET = 'security-high-test-rider-secret';
for (const key of [
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SQL_HOST',
  'SQL_USER',
  'SQL_PASSWORD',
  'SQL_DB_NAME',
]) {
  delete process.env[key];
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {decideRiderPinLogin} from '../../server/securityK1.ts';

const serverMod = await import('../../server.ts');
const {
  app,
  __setServerAuthTestHooks,
  __resetServerAuthTestHooks,
  isAllowedCorsOrigin,
  hasSalesHistoryAccess,
} = serverMod;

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

function installOrderStore() {
  const orders = new Map<string, Record<string, unknown>>();
  const tracking = new Map<string, Record<string, unknown>>();
  let seq = 0;
  __setServerAuthTestHooks({
    verifyToken: async (token: string) => {
      if (token === 'customer-a') {
        return {uid: 'cust_a', email: 'a@example.com', email_verified: true} as never;
      }
      if (token === 'customer-b') {
        return {uid: 'cust_b', email: 'b@example.com', email_verified: true} as never;
      }
      return null;
    },
    orderStore: {
      getCatalog: async () => ({
        menuItems: [{id: 'item_karahi', name: 'Chicken Karahi Full', pricePkr: 2400, available: true}],
        dailyOffers: [],
        settings: {
          defaultDeliveryFeePkr: 150,
          taxPercent: 0,
          minDeliveryOrderPkr: 0,
          pauseOnlineOrders: false,
          pauseOnlineOrdersMessage: '',
          blockedPhones: [],
        },
      }),
      getExistingOrder: async (orderId: string) => orders.get(orderId) || null,
      nextDailyOrderSequence: async () => {
        seq += 1;
        return seq;
      },
      saveOrder: async (orderId, orderDoc, trackingDoc) => {
        orders.set(orderId, orderDoc);
        tracking.set(orderId, trackingDoc);
      },
      tableExists: async () => true,
      claimTransactionId: async () => ({ok: true}),
    },
  });
  return {orders, tracking};
}

const karahi = [{itemId: 'item_karahi', quantity: 1, unitPricePkr: 1}];

test('Security High: Rs 0 aur client price Rs 1, server catalog Rs 2400 lagata hai', async () => {
  __resetServerAuthTestHooks();
  const {orders} = installOrderStore();
  try {
    await withLiveServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          clientOrderId: 'sechigh_rs0_order',
          orderType: 'takeaway',
          customerName: 'Trick',
          customerPhone: '03001234567',
          paymentMethod: 'Cash',
          totalPkr: 0,
          items: karahi,
        }),
      });
      const json = (await res.json()) as Record<string, unknown>;
      assert.equal(res.status, 201, JSON.stringify(json));
      assert.equal(json.totalPkr, 2400);
      assert.equal(orders.get('sechigh_rs0_order')?.totalPkr, 2400);
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('Security High: offline duplicate wahi malik pass, doosra banda wahi clientOrderId par total nahi le sakta', async () => {
  __resetServerAuthTestHooks();
  installOrderStore();
  try {
    await withLiveServer(async (baseUrl) => {
      const payload = {
        clientOrderId: 'sechigh_dup_order',
        orderType: 'takeaway',
        customerName: 'Ali',
        customerPhone: '03001112223',
        paymentMethod: 'Cash',
        items: karahi,
      };
      const first = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      assert.equal(first.status, 201);
      const retry = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      const retryJson = (await retry.json()) as Record<string, unknown>;
      assert.equal(retry.status, 200);
      assert.equal(retryJson.duplicate, true);
      assert.equal(retryJson.totalPkr, 2400);
      const thief = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...payload, customerPhone: '03009998887', customerName: 'Chor'}),
      });
      const thiefJson = (await thief.json()) as Record<string, unknown>;
      assert.equal(thief.status, 409, JSON.stringify(thiefJson));
      assert.equal(thiefJson.code, 'idempotency_key_conflict');
      assert.equal('totalPkr' in thiefJson, false);
      assert.equal('items' in thiefJson, false);
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('Security High: public tracking mein paisa, payment, GPS, phone nahi', async () => {
  __resetServerAuthTestHooks();
  const {tracking} = installOrderStore();
  try {
    await withLiveServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          clientOrderId: 'sechigh_tracking_order',
          orderType: 'delivery',
          customerName: 'Ali',
          customerPhone: '03001112224',
          deliveryAddress: 'Main Bazaar Gujranwala',
          deliveryLat: 32.16,
          deliveryLng: 74.18,
          paymentMethod: 'JazzCash',
          transactionId: 'JC123456',
          items: karahi,
        }),
      });
      assert.equal(res.status, 201);
      const doc = tracking.get('sechigh_tracking_order') || {};
      for (const leak of ['totalPkr', 'paidPkr', 'paymentMethod', 'paymentStatus', 'deliveryLat', 'deliveryLng', 'customerPhone', 'customerUid', 'transactionId']) {
        assert.equal(leak in doc, false, `tracking mein ${leak} leak hai`);
      }
      assert.equal(doc.status, 'new');
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('Security High: jali new-order push, farzi order aur doosre ka order dono band', async () => {
  __resetServerAuthTestHooks();
  const {orders} = installOrderStore();
  orders.set('sechigh_real_order', {
    id: 'sechigh_real_order',
    orderNumber: '#0001',
    status: 'new',
    orderType: 'delivery',
    customerUid: 'cust_a',
    customerName: 'Ali',
    totalPkr: 2400,
    items: [{itemId: 'item_karahi', quantity: 1}],
  });
  try {
    await withLiveServer(async (baseUrl) => {
      const fake = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer customer-b'},
        body: JSON.stringify({orderId: 'farzi_order_999', totalPkr: 99999, customerName: 'Farzi'}),
      });
      assert.equal(fake.status, 404);
      const other = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer customer-b'},
        body: JSON.stringify({orderId: 'sechigh_real_order', totalPkr: 99999}),
      });
      assert.equal(other.status, 403);
      const noLogin = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'sechigh_real_order'}),
      });
      assert.equal(noLogin.status, 403);
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('Security High: fake rider login, PIN na ho aur grace tareekh na likhi ho to band', () => {
  const now = Date.parse('2026-12-29T00:00:00Z');
  const noGrace = decideRiderPinLogin({
    status: 'approved',
    hasPin: false,
    pinProvided: false,
    pinCorrect: false,
    nowMs: now,
    graceUntilMs: null,
  });
  assert.equal(noGrace.allowed, false);
  if (!noGrace.allowed) assert.equal(noGrace.code, 'pin_not_set');
  const withGrace = decideRiderPinLogin({
    status: 'approved',
    hasPin: false,
    pinProvided: false,
    pinCorrect: false,
    nowMs: now,
    graceUntilMs: now + 86400000,
  });
  assert.equal(withGrace.allowed, true);
});

test('Security High: total sale sirf owner, admin role wala doosra banda bhi nahi', () => {
  const base = {
    uid: 'u1',
    email: 'x@example.com',
    isAdminOrManager: true,
    isOperationalStaff: true,
    isWaiterOnly: false,
    isRiderOnly: false,
    isCustomerOnly: false,
    waiterName: '',
  };
  assert.equal(hasSalesHistoryAccess({...base, isSuperAdmin: false, roles: ['admin']} as never), false);
  assert.equal(hasSalesHistoryAccess({...base, isSuperAdmin: false, roles: ['manager']} as never), false);
  assert.equal(hasSalesHistoryAccess({...base, isSuperAdmin: false, roles: ['counter']} as never), false);
  assert.equal(hasSalesHistoryAccess({...base, isSuperAdmin: true, roles: ['super_admin']} as never), true);
});

test('Security High: CORS har run.app khula nahi, asal domain pass', () => {
  assert.equal(isAllowedCorsOrigin('https://evil-xyz.run.app'), false);
  assert.equal(isAllowedCorsOrigin('https://dera-shanwari-super-app.web.app'), true);
  assert.equal(isAllowedCorsOrigin('https://evil.example.com'), false);
});

test('Security High: health saaf, security headers maujood, Admin baghair login band', async () => {
  __resetServerAuthTestHooks();
  await withLiveServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/api/sql/health`);
    const healthJson = (await health.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(healthJson).sort(), ['ok', 'status']);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(health.headers.get('content-security-policy') || '', /frame-ancestors/);
    const admin = await fetch(`${baseUrl}/api/sql/orders`);
    assert.ok([401, 403].includes(admin.status), `Admin baghair login status ${admin.status}`);
  });
});

test('Security High: rate limit, had se zyada request par 429', async () => {
  __resetServerAuthTestHooks();
  await withLiveServer(async (baseUrl) => {
    let saw429 = false;
    for (let i = 0; i < 35; i += 1) {
      const res = await fetch(`${baseUrl}/api/push/notify-new-order`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'rate_limit_probe'}),
      });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true);
  });
});

test('Security High: rules cascade, waiter name spoof, audit jali, draft offer band, static saboot', () => {
  for (const file of ['firestore.rules', 'firestore.rules.proposed']) {
    const rules = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.equal(rules.includes("|| staffHasRole('kitchen');\n    }\n\n    function isWaiter"), false, file);
    assert.match(rules, /request\.resource\.data\.serverName == waiterOwnName\(\)/);
    assert.match(rules, /trackingHasNoSensitiveFields/);
    assert.match(rules, /request\.resource\.data\.actorUid == request\.auth\.uid/);
    assert.match(rules, /'published' in resource\.data && resource\.data\.published == true/);
    // Waiter self-update ki asal field had poori pin hai. Team F ne
    // pending waiter ko naam, phone, photo badalne diya, lekin email,
    // status, approvedBy, role, active hasOnly mein hain hi nahi, woh
    // badalna band hai. Naam bhi sirf pending darkhwast mein badlega:
    // approve ke baad naam band hai, warna waiter naam badal kar doosre
    // waiter ke serverName walay order parh aur badal sakta tha.
    // Mutant soch: hasOnly mein status ya email jod do, naam wali
    // pending shart hata do, pending ko approved kar do, staff role
    // wali shart hata do, har aik par ye pin fail hoga.
    const waiterStart = rules.indexOf('match /waiters/{waiterId} {');
    assert.ok(waiterStart > 0, `${file}: waiters block missing`);
    let waiterDepth = 0;
    let waiterEnd = -1;
    // Pehla { waiterId wala hai, block wala { us ke baad aata hai.
    const waiterOpen = waiterStart + 'match /waiters/{waiterId} {'.length - 1;
    for (let i = waiterOpen; i < rules.length; i += 1) {
      if (rules[i] === '{') waiterDepth += 1;
      else if (rules[i] === '}') {
        waiterDepth -= 1;
        if (waiterDepth === 0) {
          waiterEnd = i;
          break;
        }
      }
    }
    assert.ok(waiterEnd > waiterStart, `${file}: waiters block band nahi mila`);
    const waiterBlock = rules.slice(waiterStart, waiterEnd + 1);
    const waiterAllowLines = waiterBlock
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('allow '));
    assert.equal(waiterAllowLines.length, 5, `${file}: waiters allow lines ${waiterAllowLines.join(' | ')}`);
    assert.equal(waiterBlock.includes('allow write'), false, `${file}: waiters allow write band hai`);
    assert.match(waiterBlock, /allow delete: if isOwner\(\);/);
    assert.match(waiterBlock, /request\.auth\.uid == waiterId/);
    const hasOnlyMatch = waiterBlock.match(/\.hasOnly\(\[([^\]]*)\]\)/);
    assert.ok(hasOnlyMatch, `${file}: waiter self-update hasOnly missing`);
    const selfUpdateFields = [...hasOnlyMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(
      selfUpdateFields,
      ['uid', 'name', 'phone', 'photoUrl', 'isOnline', 'lastSeenAt', 'currentTableId', 'fcmToken', 'updatedAt'],
      `${file}: waiter self-update field had badal gayi hai`,
    );
    for (const bandField of ['email', 'status', 'approvedBy', 'approvedAt', 'role', 'roles', 'active', 'permissions', 'id', 'createdAt']) {
      assert.equal(selfUpdateFields.includes(bandField), false, `${file}: waiter ${bandField} nahi badal sakta`);
    }
    assert.match(
      waiterBlock,
      /!\('uid' in request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\)\s*\|\| request\.resource\.data\.uid == request\.auth\.uid/,
    );
    assert.match(
      waiterBlock,
      /!\('name' in request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\)\s*\|\| \(\s*'status' in resource\.data\s*&& resource\.data\.status == 'pending'\s*&& !staffHasRole\('waiter'\)\s*\)\)/,
      `${file}: approved waiter ka naam band hona chahiye`,
    );
    assert.equal(rules.includes('allow create: if isSignedIn();'), false, file);
  }
  const server = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(server, /REPRINT_ADMIN_ONLY/);
  assert.match(server, /function isBillPrintAdmin[\s\S]{0,200}return access\.isSuperAdmin;/);
  assert.match(server, /tid_check_unavailable/);
  assert.match(server, /table_occupied/);
  assert.equal(server.includes("run\\.app"), false);
});
