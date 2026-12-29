import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {
  app,
  __resetServerAuthTestHooks,
  __setServerAuthTestHooks,
  hasRealImageMagicBytes,
} from '../../server.ts';
import {__setAuthMiddlewareTestVerifier} from '../../src/middleware/auth.ts';

// Team H security fix saboot. Ye test khali env par chalta hai: koi asal
// credential, koi live database, koi Gemini key nahi. Wahi haalat hai jis
// mein Team F ki trick se poora server gir gaya tha (NO_ADC_FOUND).
for (const key of [
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'K_SERVICE',
  'FUNCTION_TARGET',
  'GAE_SERVICE',
  'GEMINI_API_KEY',
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
  'SQL_HOST',
  'SQL_USER',
  'SQL_PASSWORD',
  'SQL_DB_NAME',
]) {
  delete process.env[key];
}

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

async function postJson(baseUrl: string, route: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...headers},
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return {status: res.status, json};
}

test('Team H: /api/health bina login sirf ok/status deta hai, pehchan leak nahi', async () => {
  await withLiveServer(async (baseUrl) => {
    for (const route of ['/api/health', '/health']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200);
      const json = (await res.json()) as Record<string, unknown>;
      assert.deepEqual(Object.keys(json).sort(), ['ok', 'status']);
      assert.equal(json.ok, true);
      assert.equal(json.status, 'ok');
      const raw = JSON.stringify(json);
      for (const leak of ['projectId', 'databaseId', 'hasGeminiKey', 'adminCredentialMode', 'fcm']) {
        assert.ok(!raw.includes(leak), `${route} mein ${leak} leak hai`);
      }
    }
  });
});

test('Team H: bina login Rs 0 / client price / QR table-99 / nakli rider phone par server nahi girta, saaf 503', async () => {
  __resetServerAuthTestHooks();
  await withLiveServer(async (baseUrl) => {
    const tricks: Array<{name: string; route: string; body: unknown}> = [
      {
        name: 'Rs 0 order',
        route: '/api/orders/create',
        body: {
          customerName: 'Trick',
          customerPhone: '03001234567',
          orderType: 'takeaway',
          items: [{itemId: 'item_karahi', name: 'Karahi', quantity: 1, unitPricePkr: 0, pricePkr: 0}],
          totalPkr: 0,
        },
      },
      {
        name: 'client price Rs 1',
        route: '/api/orders/create',
        body: {
          customerName: 'Trick',
          customerPhone: '03001234568',
          orderType: 'takeaway',
          items: [{itemId: 'item_karahi', name: 'Karahi', quantity: 1, unitPricePkr: 1, fallbackUnitPrice: 1}],
          totalPkr: 1,
        },
      },
      {
        name: 'QR table-99',
        route: '/api/orders/create',
        body: {
          orderType: 'dine_in',
          tableId: 'table-99',
          tableLabel: 'Table 99',
          qrVerifiedTable: true,
          customerPhone: 'Table-table-99',
          items: [{itemId: 'item_karahi', quantity: 1, unitPricePkr: 0}],
          totalPkr: 0,
        },
      },
      {
        name: 'nakli rider phone',
        route: '/api/rider/phone/request',
        body: {name: 'Nakli Rider', phone: '03009998877', vehicleType: 'Bike', plateNumber: 'XXX-1'},
      },
    ];

    for (const trick of tricks) {
      const {status, json} = await postJson(baseUrl, trick.route, trick.body);
      assert.equal(status, 503, `${trick.name}: 503 aana chahiye tha, ${status} aaya`);
      assert.equal(json.ok, false, trick.name);
      if (trick.route === '/api/orders/create') {
        // Client seedha Firestore likhne wala fallback kabhi na khule.
        assert.equal(json.fallbackAllowed, false, `${trick.name}: fallbackAllowed band hona chahiye`);
      }
      // Asal saboot: trick ke baad server zinda hai.
      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200, `${trick.name} ke baad health gir gaya`);
    }
  });
});

test('Team H: nakli payment screenshot Gemini se pehle rukta hai, rate limit 429 deta hai', async () => {
  await withLiveServer(async (baseUrl) => {
    // Nakli PNG: data URL PNG kehta hai lekin bytes asal PNG nahi hain.
    const nakliPng = `data:image/png;base64,${Buffer.from('ye asal tasveer nahi hai, sirf likhai hai 1234567890').toString('base64')}`;
    assert.equal(hasRealImageMagicBytes(nakliPng.split(',')[1], 'image/png'), false);

    // Route had 6/min hai: pehli 6 nakli darkhwast 400, saatvi 429.
    for (let i = 1; i <= 6; i += 1) {
      const {status} = await postJson(baseUrl, '/api/ai/verify-payment-proof', {
        imageDataUrl: nakliPng,
        expectedAmountPkr: 1000,
      });
      assert.equal(status, 400, `nakli PNG #${i} 400 par rukni chahiye thi`);
    }
    const seventh = await postJson(baseUrl, '/api/ai/verify-payment-proof', {
      imageDataUrl: nakliPng,
      expectedAmountPkr: 1000,
    });
    assert.equal(seventh.status, 429, 'saatvi darkhwast par rate limit 429 aana chahiye');

    // Server ab bhi zinda.
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
  });
});

test('Team H: asal PNG magic pass hota hai lekin key na ho to saaf 503, GIF aur bari file band', async () => {
  // Asal 1x1 PNG ke bytes.
  const realPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  assert.equal(hasRealImageMagicBytes(realPngBase64, 'image/png'), true);
  assert.equal(hasRealImageMagicBytes(realPngBase64, 'image/jpeg'), false);

  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
  // Size had aur type bandish code mein maujood hain (rate limit wali test
  // ke baad isi IP se mazeed darkhwast 429 hogi, is liye ye static saboot hai).
  assert.match(serverSource, /imageDataUrl\.length > 2_800_000/);
  assert.match(serverSource, /\['image\/png', 'image\/jpeg', 'image\/webp'\]\.includes\(parsedImg\.mimeType\)/);
  assert.match(serverSource, /verify-payment-proof', createRateLimiter\(6, 60_000\)/);
  assert.match(serverSource, /portal-transcribe', createRateLimiter\(10, 60_000\)/);
  assert.match(serverSource, /ALLOWED_AUDIO_MIME/);
});

test('Team H: customer transcribe ghalat mime aur bari audio par rukta hai', async () => {
  await withLiveServer(async (baseUrl) => {
    const badMime = await postJson(baseUrl, '/api/ai/portal-transcribe', {
      portal: 'customer',
      mimeType: 'application/octet-stream',
      audioBase64: Buffer.from('x'.repeat(200)).toString('base64'),
    });
    assert.equal(badMime.status, 400);

    const tooBig = await postJson(baseUrl, '/api/ai/portal-transcribe', {
      portal: 'customer',
      mimeType: 'audio/webm',
      audioBase64: 'A'.repeat(4_000_001),
    });
    assert.equal(tooBig.status, 413);

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
  });
});

test('Team H: /api/sql baqi route mein role check pehle, 503 baad mein (Team A tartib)', async () => {
  __resetServerAuthTestHooks();
  __setAuthMiddlewareTestVerifier(async (token: string) => {
    const users: Record<string, {uid: string; email: string; name: string}> = {
      'customer-token': {uid: 'cust_h1', email: 'customer-h@example.com', name: 'Customer'},
      'counter-token': {uid: 'counter_h1', email: 'counter-h@example.com', name: 'Counter'},
      'rider-token': {uid: 'rider_h1', email: 'rider-h@example.com', name: 'Rider'},
    };
    const user = users[token];
    return user
      ? ({...user, email_verified: true} as unknown as import('firebase-admin/auth').DecodedIdToken)
      : null;
  });
  __setServerAuthTestHooks({
    lookupDoc: async (collectionPath, docId) => {
      if (collectionPath === 'authorizedEmails' && docId === 'counter-h@example.com') {
        return {active: true, status: 'active', role: 'counter', roles: ['counter']};
      }
      if (collectionPath === 'riders' && docId === 'rider_h1') {
        return {status: 'approved'};
      }
      return null;
    },
  });

  try {
    await withLiveServer(async (baseUrl) => {
      const call = async (method: string, route: string, token: string) => {
        const res = await fetch(`${baseUrl}${route}`, {
          method,
          headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
          ...(method === 'GET' ? {} : {body: JSON.stringify({status: 'queued'})}),
        });
        await res.json().catch(() => ({}));
        return res.status;
      };

      // Ghalat role ko 403 milega, backend band honay ki khabar (503) nahi.
      assert.equal(await call('GET', '/api/sql/orders/ord_h1', 'rider-token'), 403);
      assert.equal(await call('POST', '/api/sql/orders/ord_h1/events', 'customer-token'), 403);
      assert.equal(await call('GET', '/api/sql/rider-assignments', 'customer-token'), 403);
      assert.equal(await call('PUT', '/api/sql/rider-assignments/asg_h1', 'customer-token'), 403);
      assert.equal(await call('PATCH', '/api/sql/rider-assignments/asg_h1', 'customer-token'), 403);
      assert.equal(await call('PUT', '/api/sql/print-jobs/job_h1', 'customer-token'), 403);

      // Sahi role (Counter) check pass karke 503 par rukta hai, kyunke
      // local test mein SQL/Supabase configured nahi hai.
      assert.equal(await call('GET', '/api/sql/orders/ord_h1', 'counter-token'), 503);
      assert.equal(await call('POST', '/api/sql/orders/ord_h1/events', 'counter-token'), 503);
      assert.equal(await call('GET', '/api/sql/rider-assignments', 'counter-token'), 503);
      assert.equal(await call('PUT', '/api/sql/print-jobs/job_h1', 'counter-token'), 503);

      // Bina login 401.
      const unauth = await fetch(`${baseUrl}/api/sql/orders/ord_h1`);
      assert.equal(unauth.status, 401);
    });
  } finally {
    __setAuthMiddlewareTestVerifier(null);
    __resetServerAuthTestHooks();
  }
});

test('Team H: firestore.rules.proposed active hukum par hai, waiter/counter saare order nahi parh sakte', () => {
  const proposed = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules.proposed'), 'utf-8');
  const ordersBlock = proposed.slice(
    proposed.indexOf('match /orders/{orderId}'),
    proposed.indexOf('match /publicOrderTracking/{orderId}'),
  );
  assert.match(ordersBlock, /allow get: if isAdmin\(\)\s*\|\| canReadRunningOrder\(resource\.data\)/);
  assert.match(ordersBlock, /allow list: if isAdmin\(\)\s*\|\| canReadRunningOrder\(resource\.data\)/);
  assert.doesNotMatch(ordersBlock, /allow (get|list): if isAdmin\(\)\s*\|\| isCounter\(\)\s*\|\| isWaiter\(\)/);
  // Proposed ki sakht cheez mehfooz: direct customer order create band.
  assert.match(ordersBlock, /allow create: if \(isAdmin\(\) \|\| isOperationalRole\(\) \|\| isWaiterRole\(\)\)[\s\S]*?totalPkr > 0/);
  assert.doesNotMatch(ordersBlock, /isValidNewCustomerOrder\(request\.resource\.data\)/);
  // Events, assignments, print jobs, held sales bhi active hukum par.
  assert.match(proposed, /canReadRunningOrder\(get\(\/databases\/\$\(database\)\/documents\/orders\/\$\(orderId\)\)\.data\)/);
  assert.match(proposed, /match \/heldSales\/\{saleId\} \{\s*allow get, list, create, update: if isAdmin\(\) \|\| isOperationalRole\(\);\s*allow delete: if isAdmin\(\);/);
  assert.match(proposed, /match \/orderCounters\/\{dateKey\} \{\s*allow read, write: if false;/);
});

test('Team H: InventoryView rejected status string se jaanchta hai (tsc error wala raasta band)', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/InventoryView.tsx'),
    'utf-8',
  );
  assert.match(src, /const ordStatus = String\(ord\.status \|\| ''\)\.toLowerCase\(\);/);
  assert.match(src, /ordStatus === 'cancelled' \|\| ordStatus === 'rejected'/);
  assert.doesNotMatch(src, /ord\.status === 'rejected'/);
});
