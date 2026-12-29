// Bare Cyber Security attack test, 29 Dec 2026. Sirf local copy, live nahi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {
  riderOwnsAssignment,
  validatePrintJobWrite,
  validateStaffOrderWrite,
} from '../../server/cyberSecurityGuards.ts';
import {resolveSupabaseStaffAccess} from '../../server/supabaseAdmin.ts';
import {signTableQrToken, verifyTableQrToken} from '../../server/securityK1.ts';

const serverMod = await import('../../server.ts');
const {app, __resetServerAuthTestHooks} = serverMod;
const root = path.resolve(import.meta.dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

test('Attack 1/2: unverified owner email Super Admin nahi, verified hai', async () => {
  const owner = 'derashanwariresturantfastfood@gmail.com';
  const fake = await resolveSupabaseStaffAccess('uid_fake', owner, false);
  assert.equal(fake.isSuperAdmin, false);
  assert.equal(fake.permissions.canViewFinancialReports, false);
  const real = await resolveSupabaseStaffAccess('uid_owner', owner, true);
  assert.equal(real.isSuperAdmin, true);
  assert.equal(real.permissions.canViewFinancialReports, true);
});

test('Attack 3: Rs 0 item, farzi total, poora discount, paid baghair paisa band', () => {
  const base = {existing: null, isAdmin: false, isManager: false, isKitchenOnly: false};
  const zero = validateStaffOrderWrite({
    ...base,
    payload: {items: [{quantity: 1, unitPricePkr: 0, lineTotalPkr: 0}], subtotalPkr: 0, totalPkr: 0},
  });
  assert.equal(zero.ok, false);
  const fakeTotal = validateStaffOrderWrite({
    ...base,
    payload: {
      items: [{quantity: 1, unitPricePkr: 2400, lineTotalPkr: 2400}],
      subtotalPkr: 2400,
      totalPkr: 1,
    },
  });
  assert.equal(fakeTotal.ok, false);
  const discount = validateStaffOrderWrite({
    ...base,
    payload: {subtotalPkr: 2400, discountPkr: 2400, totalPkr: 0},
  });
  assert.equal(discount.ok, false);
  const paid = validateStaffOrderWrite({
    ...base,
    existing: {status: 'ready', totalPkr: 2400, paidPkr: 0},
    payload: {status: 'completed', paymentStatus: 'paid', paidPkr: 0, totalPkr: 2400},
  });
  assert.equal(paid.ok, false);
  const okOrder = validateStaffOrderWrite({
    ...base,
    payload: {
      items: [{quantity: 2, unitPricePkr: 1200, lineTotalPkr: 2400}],
      subtotalPkr: 2400,
      discountPkr: 0,
      totalPkr: 2400,
      paidPkr: 0,
      remainingBalancePkr: 2400,
    },
  });
  assert.equal(okOrder.ok, true);
});

test('Attack 2/3: band order history aur kitchen paisa band', () => {
  const history = validateStaffOrderWrite({
    existing: {status: 'completed', totalPkr: 5000, paidPkr: 5000},
    payload: {totalPkr: 0, paidPkr: 0},
    isAdmin: false,
    isManager: true,
    isKitchenOnly: false,
  });
  assert.equal(history.ok, false);
  const kitchen = validateStaffOrderWrite({
    existing: {status: 'preparing', totalPkr: 2400, paidPkr: 0},
    payload: {status: 'ready', totalPkr: 0, items: [], paymentStatus: 'paid'},
    isAdmin: false,
    isManager: false,
    isKitchenOnly: true,
  });
  assert.equal(kitchen.ok, true);
  if (kitchen.ok) {
    assert.equal(kitchen.clean.status, 'ready');
    assert.equal('totalPkr' in kitchen.clean, false);
    assert.equal('paymentStatus' in kitchen.clean, false);
  }
});

test('Attack 4: doosre rider ka assignment body email se nahi milta', () => {
  const existing = {id: 'asg_1', riderId: 'uid_rider_a', riderEmail: 'a@example.com', orderId: 'ord_1'};
  assert.equal(riderOwnsAssignment({existing, uid: 'uid_rider_b', email: 'b@example.com'}), false);
  assert.equal(riderOwnsAssignment({existing, uid: 'uid_rider_a', email: 'a@example.com'}), true);
  assert.equal(riderOwnsAssignment({existing: null, uid: 'uid_rider_b', email: 'b@example.com'}), false);
  const src = read('server.ts');
  assert.doesNotMatch(src, /String\(body\.riderEmail \|\| ''\)\.trim\(\)\.toLowerCase\(\) === access\.email/);
});

test('Attack 5: jali QR token band, asal token sirf wahi table', () => {
  const token = signTableQrToken('cyber-test-secret', 'table_5');
  assert.equal(verifyTableQrToken('cyber-test-secret', token), 'table_5');
  assert.equal(verifyTableQrToken('cyber-test-secret', `${token.slice(0, -2)}xx`), null);
  assert.equal(verifyTableQrToken('ghalat-secret', token), null);
  const src = read('server.ts');
  assert.match(src, /qr_token_invalid/);
  assert.match(src, /MERGE_AUTH_REQUIRED/);
});

test('Attack 6: bill print record aam PUT se printed nahi banta', () => {
  const bill = validatePrintJobWrite({
    jobId: 'random_1',
    payload: {jobType: 'customer_bill', status: 'printed'},
    isAdmin: false,
    isWaiterOrKitchenOnly: false,
  });
  assert.equal(bill.ok, false);
  const kot = validatePrintJobWrite({
    jobId: 'kot_1',
    payload: {jobType: 'kitchen_ticket', status: 'queued'},
    isAdmin: false,
    isWaiterOrKitchenOnly: true,
  });
  assert.equal(kot.ok, true);
  const rules = read('firestore.rules');
  assert.match(rules, /billprint_\.\*/);
  assert.match(rules, /jobType in \['kitchen_ticket', 'kitchen_addon'\]/);
});

test('Attack 7/9: AI portal role bandha, ghalat image type band, static saboot', () => {
  const src = read('server.ts');
  assert.match(src, /portal === 'admin'\s*\?\s*Boolean\(verifiedUser\?\.isOwner\)/);
  assert.match(src, /hasRealImageMagicBytes\(parsedImage\.base64, parsedImage\.mimeType\)/);
  assert.match(src, /SUPER_ADMIN_ONLY_ACTIONS/);
  assert.match(src, /ownerInstructions/);
  const storage = read('storage.rules');
  assert.match(storage, /image\/\(png\|jpeg\|webp\)/);
  assert.doesNotMatch(storage, /image\/\.\*/);
  const offers = read('src/lib/offers.ts');
  assert.match(offers, /\['image\/png', 'image\/jpeg', 'image\/webp'\]/);
});

test('Attack 3/10: menu offer Rs 0 band, secret leak scan saaf', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /data\.pricePkr > 0/);
  assert.match(rules, /data\.discountedPricePkr > 0/);
  const files = ['server.ts', 'server/supabaseAdmin.ts', 'server/supabaseOrdersRouter.ts', 'server/cyberSecurityGuards.ts'];
  for (const f of files) {
    const src = read(f);
    assert.doesNotMatch(src, /-----BEGIN (RSA |EC )?PRIVATE KEY-----/, f);
    assert.doesNotMatch(src, /AKIA[0-9A-Z]{16}/, f);
    assert.doesNotMatch(src, /ghp_[A-Za-z0-9]{30,}/, f);
    assert.doesNotMatch(src, /service_role.{0,40}eyJ/, f);
  }
});

test('Attack 1/8: bina login Admin band, health tafseel band, rate limit header code mein', async () => {
  __resetServerAuthTestHooks();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const {port} = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    for (const p of ['/api/sql/orders', '/api/supabase/orders', '/api/supabase/reports/summary', '/api/sql/print-jobs']) {
      const res = await fetch(`${base}${p}`);
      assert.equal(res.status, 401, p);
      await res.text();
    }
    const health = await fetch(`${base}/api/supabase/health?verify=1`);
    const healthJson = (await health.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal('schema' in healthJson, false);
    assert.equal('firebaseProjectId' in healthJson, false);
    assert.equal('supabaseProject' in healthJson, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    __resetServerAuthTestHooks();
  }
  const src = read('server.ts');
  assert.match(src, /Retry-After/);
  assert.match(src, /rateWindowMap\.size > 20000/);
});
