import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// QA Developer, 27 Dec 2026. Zahid sakht hukum:
// Counter, Waiter, Kitchen, Rider se total sale, purana payment record aur
// complete/clear order backend permission se band, sirf Admin ko mile.
// Rider sirf apni delivery ka baqi COD dekhe.
// Ye code saboot test hain. Jo bandish abhi nahi lagi, test sach mein fail hoga.

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(root, rel));

const server = read('server.ts');
const rules = read('firestore.rules');
const counterApp = read('src/components/CounterApp.tsx');
const waiterApp = read('src/components/WaiterApp.tsx');
const riderApp = read('src/components/RiderApp.tsx');
const adminContext = read('src/context/AdminDataContext.tsx');

function sliceBetween(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.notEqual(a, -1, `start marker nahi mila: ${start}`);
  const b = src.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `end marker nahi mila: ${end}`);
  return src.slice(a, b);
}

const TERMINAL = /completed|cancelled|delivered/;

test('server order list: Counter Waiter Kitchen ko complete/clear order nahi, Admin ko sab', () => {
  const list = sliceBetween(server, "app.get('/api/sql/orders',", "app.get('/api/sql/orders/:id',");
  // Admin pehchan par filter nahi, baqi staff par terminal status filter lazmi
  assert.match(list, /isAdminOrManager|isSuperAdmin/);
  assert.match(
    list,
    TERMINAL,
    'GET /api/sql/orders mein completed/cancelled filter nahi, Counter Waiter Kitchen purana hisaab le sakte hain',
  );
  assert.match(list, /filter|exclude|status/i);
});

test('server aik order: complete/clear order ghair-Admin ko 403, Admin ko mile', () => {
  const one = sliceBetween(server, "app.get('/api/sql/orders/:id',", "app.put('/api/sql/orders/:id',");
  assert.match(one, /isRiderOnly/);
  assert.match(
    one,
    TERMINAL,
    'GET /api/sql/orders/:id completed order Counter Waiter ko de deta hai, 403 bandish nahi',
  );
  assert.match(one, /403/);
});

test('firestore rules: orders get/list mein Counter Waiter Kitchen sirf chal raha order, history Admin', () => {
  const orders = sliceBetween(rules, 'match /orders/{orderId}', 'match /publicOrderTracking');
  const getList = orders.slice(0, orders.indexOf('allow create'));
  assert.match(getList, /isAdmin\(\)/);
  assert.match(
    getList,
    /resource\.data\.status/,
    'firestore orders get/list par status bandish nahi, Counter Waiter complete order parh sakte hain',
  );
  assert.match(getList, TERMINAL);
});

test('firestore rules: paisa record collections sirf Admin', () => {
  for (const coll of ['khataTransactions', 'expenses', 'cashSessions', 'customSales', 'auditLogs']) {
    const block = sliceBetween(rules, `match /${coll}/`, 'match /');
    assert.match(block, /allow get, list: if isAdmin\(\);/, `${coll} Admin-only nahi`);
    assert.doesNotMatch(block, /allow get, list: if isAdmin\(\) \|\| isCounter/);
  }
});

test('supabase migration 0010: completed/payment history Admin-only policy file maujood', () => {
  const dir = path.join(root, 'supabase', 'migrations');
  const file = fs.readdirSync(dir).find((f) => f.startsWith('0010'));
  assert.notEqual(file, undefined, 'supabase/migrations/0010_*.sql abhi nahi bani');
  const sql = fs.readFileSync(path.join(dir, file as string), 'utf8');
  assert.match(sql, /policy|row level security/i);
  assert.match(sql, TERMINAL);
  assert.match(sql, /admin/i);
});

test('AdminDataContext: ghair-Admin role ko terminal order data nahi milta', () => {
  assert.match(
    adminContext,
    /isAdmin|adminOnly|salesHistory|historyAccess/i,
    'AdminDataContext mein role hisaab filter nazar nahi aaya',
  );
  // Filter asal mein terminal status rokta ho, sirf naam na ho
  const hasTerminalFilter =
    /filter\([^)]*(completed|cancelled)/s.test(adminContext) ||
    /(completed|cancelled)[^;]{0,120}isAdmin/s.test(adminContext) ||
    /isAdmin[^;]{0,160}(completed|cancelled)/s.test(adminContext);
  assert.equal(
    hasTerminalFilter,
    true,
    'AdminDataContext terminal order ghair-Admin se nahi rokta',
  );
});

test('Rider: orders endpoint band, sirf apni assignment aur baqi COD', () => {
  const list = sliceBetween(server, "app.get('/api/sql/orders',", "app.get('/api/sql/orders/:id',");
  assert.match(list, /isRiderOnly/);
  assert.match(list, /403/);
  const assignments = sliceBetween(
    server,
    "app.get('/api/sql/rider-assignments',",
    "app.put('/api/sql/rider-assignments/:id',",
  );
  assert.match(assignments, /effectiveRiderId = canSeeAllAssignments \? requestedRiderId : access\.uid/);
  // Rider screen par total sale nahi, COD baqi wala hisaab hai
  assert.doesNotMatch(riderApp, /Total Sale|Daily Sales|totalSales|todayRevenue/);
  assert.match(riderApp, /codAmountPkr|codCollectedPkr/);
});

test('Counter Waiter Kitchen screen: total sale function nahi, Admin report maujood', () => {
  for (const [name, src] of [
    ['Counter', counterApp],
    ['Waiter', waiterApp],
  ] as const) {
    assert.doesNotMatch(src, /Total Sale|Daily Sales|totalSales|todayRevenue/, `${name} par total sale hai`);
  }
  const kitchen = exists('src/components/KitchenDisplayView.tsx')
    ? read('src/components/KitchenDisplayView.tsx')
    : '';
  assert.doesNotMatch(kitchen, /Total Sale|Daily Sales|totalSales|todayRevenue/);
  // Admin taraf asal report maujood hai, hisaab gum nahi hua
  assert.equal(exists('src/components/DailyReportsView.tsx'), true);
  assert.equal(exists('src/components/FinanceView.tsx'), true);
});
