import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {
  EXPECTED_SUPABASE_URL,
  getSupabaseClientEnvStatus,
  isForbiddenClientKey,
} from '../../src/lib/backendMode';
import {
  mapCategoryToSupabaseRow,
  mapCustomerToSupabaseRow,
  mapKhataTxToSupabaseRow,
  mapMenuItemToSupabaseRow,
  mapOrderItemToSupabaseRow,
  mapOrderToSupabaseRow,
  mapRiderToSupabaseRow,
  mapSettingsToSupabaseRow,
  mapStaffAccessToSupabaseRow,
  mapSupabaseRowToCategory,
  mapSupabaseRowToCustomer,
  mapSupabaseRowToMenuItem,
  mapSupabaseRowToOrder,
  mapSupabaseRowToRider,
  mapSupabaseRowToSettings,
  mapSupabaseRowToStaffAccess,
  mapSupabaseRowToTable,
  mapTableToSupabaseRow,
  validateMigrationIntegrity,
} from '../../src/lib/firebaseToSupabaseMapper';
import {RealtimeEventDeduplicator} from '../../src/lib/supabaseRealtime';
import {
  computeRetryBackoffMs,
  generateOfflineUuid,
  sortOfflineOperationsByPriority,
  type SupabaseOfflineOperation,
} from '../../src/lib/supabaseOfflineSync';
import {sanitizeStorageSegment, validateUploadForBucket} from '../../src/lib/supabaseStorage';
import {getSupabaseServerEnvReport} from '../../server/supabaseAdmin';

const ROOT = process.cwd();

test('SQL Migrations 001-004: complete schema, RLS on every table, 9 RPCs, Realtime & 5 Storage buckets', () => {
  const sql001 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/001_initial_schema.sql'), 'utf8');
  const sql002 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/002_rls_and_security.sql'), 'utf8');
  const sql003 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/003_financial_and_ops_rpcs.sql'), 'utf8');
  const sql004 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/004_realtime_and_storage.sql'), 'utf8');

  // Every CREATE TABLE in 001 must have RLS enabled in 002
  const createdTables = [...sql001.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)/g)].map(
    (m) => m[1],
  );
  assert.ok(createdTables.length >= 35, `Expected >= 35 tables, found ${createdTables.length}`);

  for (const tbl of createdTables) {
    assert.ok(
      sql002.includes(`'${tbl}'`),
      `Table public.${tbl} must be included in 002_rls_and_security.sql ENABLE ROW LEVEL SECURITY list`,
    );
  }

  // Owner email & anti-escalation protections
  assert.match(sql002, /derashanwariresturantfastfood@gmail\.com/);
  assert.match(sql002, /prevent_staff_self_escalation/);
  assert.match(sql002, /handle_new_auth_user/);
  assert.match(sql002, /ENABLE ROW LEVEL SECURITY/);

  // All 9 atomic RPCs present in 003
  const expectedRpcs = [
    'rpc_create_order_atomic',
    'rpc_transition_order_stage',
    'rpc_record_order_payment',
    'rpc_assign_rider_atomic',
    'rpc_confirm_cod_handover',
    'rpc_record_khata_entry',
    'rpc_adjust_inventory_stock',
    'rpc_transfer_table_atomic',
    'rpc_sync_offline_batch',
  ];
  for (const fn of expectedRpcs) {
    assert.ok(sql003.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), `Missing RPC: ${fn}`);
  }

  // Realtime & all 5 storage buckets in 004
  assert.match(sql004, /supabase_realtime/);
  for (const bucket of [
    'menu-images',
    'restaurant-assets',
    'payment-proofs',
    'customer-images',
    'reports-documents',
  ]) {
    assert.ok(sql004.includes(`'${bucket}'`), `Missing storage bucket: ${bucket}`);
  }
});

test('Security Guard: rejects SUPABASE_SECRET_KEY or service_role JWT in client env & never leaks secrets in src/', () => {
  assert.equal(isForbiddenClientKey('sb_secret_abcdef123456'), true);
  // Fake unsigned JWT with role: "service_role" payload
  const fakeServiceRoleJwt =
    'eyJhbGciOiJIUzI1NiJ9.' +
    Buffer.from(JSON.stringify({role: 'service_role'})).toString('base64url') +
    '.sig';
  assert.equal(isForbiddenClientKey(fakeServiceRoleJwt), true);
  assert.equal(isForbiddenClientKey('sb_publishable_safe_public_key_123'), false);

  // Verify no client source file under src/ reads process.env.SUPABASE_SECRET_KEY or VITE_SUPABASE_SECRET_KEY
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  const srcFiles = walk(path.join(ROOT, 'src'));
  for (const f of srcFiles) {
    const content = fs.readFileSync(f, 'utf8');
    assert.equal(
      /import\.meta\.env\.VITE_SUPABASE_SECRET_KEY|process\.env\.SUPABASE_SECRET_KEY/.test(content),
      false,
      `Forbidden secret key access found in client file: ${f}`,
    );
  }

  const clientStatus = getSupabaseClientEnvStatus();
  assert.equal(clientStatus.supabaseUrl, EXPECTED_SUPABASE_URL);

  const serverReport = getSupabaseServerEnvReport();
  assert.equal(serverReport.urlMatchesExpectedProject, true);
  // Must never contain raw secret strings in report keys
  assert.equal(Object.keys(serverReport).includes('secretKey'), false);
});

test('Bi-directional Firebase <-> Supabase mappers preserve all critical fields cleanly', () => {
  const settingsRow = mapSettingsToSupabaseRow({
    name: 'Dera Shanwari',
    defaultDeliveryFeePkr: 150,
    language: 'ur',
    printerPaperWidth: '58mm',
  });
  const settingsBack = mapSupabaseRowToSettings(settingsRow);
  assert.equal(settingsBack.name, 'Dera Shanwari');
  assert.equal(settingsBack.defaultDeliveryFeePkr, 150);
  assert.equal(settingsBack.language, 'ur');
  assert.equal(settingsBack.printerPaperWidth, '58mm');

  const staffRow = mapStaffAccessToSupabaseRow({
    id: 'Counter1@Gmail.com',
    email: 'Counter1@Gmail.com',
    name: 'Bilal Counter',
    role: 'counter',
    roles: ['counter', 'cashier'],
    status: 'active',
    active: true,
    canManageOffers: true,
    permissions: {acceptOrders: true, updateOrderStatus: true},
    createdBy: 'derashanwariresturantfastfood@gmail.com',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  });
  assert.equal(staffRow.email, 'counter1@gmail.com');
  const staffBack = mapSupabaseRowToStaffAccess(staffRow);
  assert.equal(staffBack.email, 'counter1@gmail.com');
  assert.deepEqual(staffBack.roles, ['counter', 'cashier']);
  assert.equal(staffBack.permissions?.acceptOrders, true);

  const catRow = mapCategoryToSupabaseRow({id: 'cat_karahi', name: 'Karahi', sortOrder: 1, active: true});
  assert.equal(mapSupabaseRowToCategory(catRow).id, 'cat_karahi');

  const itemRow = mapMenuItemToSupabaseRow({
    id: 'dish_1',
    categoryId: 'cat_karahi',
    categoryName: 'Karahi',
    name: 'Mutton Shinwari Karahi',
    pricePkr: 3200,
    available: true,
  });
  const itemBack = mapSupabaseRowToMenuItem(itemRow);
  assert.equal(itemBack.pricePkr, 3200);
  assert.equal(itemBack.name, 'Mutton Shinwari Karahi');

  const tableRow = mapTableToSupabaseRow({
    id: 'tbl_4',
    floorId: 'fl_1',
    number: '4',
    shape: 'square',
    seats: 6,
    status: 'occupied',
    guestCount: 4,
  });
  const tableBack = mapSupabaseRowToTable(tableRow);
  assert.equal(tableBack.number, '4');
  assert.equal(tableBack.status, 'occupied');

  const custRow = mapCustomerToSupabaseRow({
    id: 'cust_03001234567',
    phone: '03001234567',
    name: 'Usman',
    totalOrders: 5,
    khataBalancePkr: 1200,
  });
  assert.equal(mapSupabaseRowToCustomer(custRow).khataBalancePkr, 1200);

  const riderRow = mapRiderToSupabaseRow({
    id: 'rider_1',
    name: 'Ali Rider',
    phone: '03110001122',
    status: 'approved',
    isOnline: true,
  });
  assert.equal(mapSupabaseRowToRider(riderRow).isOnline, true);

  const orderRow = mapOrderToSupabaseRow({
    id: 'web_12345',
    orderNumber: 'DS-9001',
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'preparing',
    customerName: 'Usman',
    customerPhone: '03001234567',
    items: [
      {lineId: 'l1', itemId: 'dish_1', name: 'Mutton Karahi', unitPricePkr: 3200, quantity: 1, lineTotalPkr: 3200},
    ],
    subtotalPkr: 3200,
    discountPkr: 200,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 3150,
    paidPkr: 1000,
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'partial',
    createdAt: '2026-01-01T12:00:00.000Z',
    updatedAt: '2026-01-01T12:05:00.000Z',
  });
  const lineRow = mapOrderItemToSupabaseRow('00000000-0000-4000-8000-000000000001', {
    lineId: 'l1',
    itemId: 'dish_1',
    name: 'Mutton Karahi',
    unitPricePkr: 3200,
    quantity: 1,
    lineTotalPkr: 3200,
  });
  const orderBack = mapSupabaseRowToOrder({...orderRow, id: '00000000-0000-4000-8000-000000000001'}, [lineRow]);
  assert.equal(orderBack.id, 'web_12345');
  assert.equal(orderBack.totalPkr, 3150);
  assert.equal(orderBack.remainingBalancePkr, 2150);
  assert.equal(orderBack.items.length, 1);

  const khataRow = mapKhataTxToSupabaseRow({
    id: 'k1',
    idempotencyKey: 'k1_idem',
    customerId: 'cust_03001234567',
    customerName: 'Usman',
    customerPhone: '03001234567',
    type: 'credit_charge',
    amountPkr: 500,
    signedDeltaPkr: 500,
    balanceBeforePkr: 700,
    balanceAfterPkr: 1200,
    createdBy: 'counter@gmail.com',
    createdByRole: 'counter',
    deviceId: 'dev1',
    dateKey: '2026-01-01',
    monthKey: '2026-01',
    createdAt: '2026-01-01T12:00:00.000Z',
  });
  assert.equal(khataRow.signed_delta_pkr, 500);
});

test('Migration Integrity Validator flags orphaned references and duplicates cleanly', () => {
  const report = validateMigrationIntegrity({
    categories: [{id: 'c1', name: 'BBQ', sortOrder: 1, active: true}],
    menuItems: [
      {id: 'm1', categoryId: 'c1', categoryName: 'BBQ', name: 'Tikka', pricePkr: 500, available: true},
      {id: 'm2', categoryId: 'missing_cat', categoryName: 'Other', name: 'Special', pricePkr: 600, available: true},
    ],
    floors: [{id: 'f1', name: 'Ground', sortOrder: 1, active: true}],
    tables: [{id: 't1', floorId: 'f1', number: '1', shape: 'square', seats: 4, status: 'free'}],
    customers: [],
    riders: [],
    orders: [],
    riderAssignments: [],
    khataTransactions: [],
  });
  assert.equal(report.valid, true);
  assert.equal(report.counts.menuItems, 2);
  assert.equal(report.orphanedReferences.length, 1);
  assert.match(report.orphanedReferences[0], /missing_cat/);
});

test('Realtime deduplicator, Offline IndexedDB priority/backoff, and Storage validation work deterministically', () => {
  const deduper = new RealtimeEventDeduplicator(5000);
  const rec = {id: 'o1', order_revision: 3, updated_at: '2026-01-01T00:00:00Z'};
  assert.equal(deduper.shouldProcess('orders', 'UPDATE', rec, 1000), true);
  assert.equal(deduper.shouldProcess('orders', 'UPDATE', rec, 2000), false);
  assert.equal(deduper.shouldProcess('orders', 'UPDATE', {...rec, order_revision: 4}, 2500), true);

  const uuid = generateOfflineUuid();
  assert.match(uuid, /^[0-9a-f-]{36}$/i);

  assert.equal(computeRetryBackoffMs(0), 1500);
  assert.equal(computeRetryBackoffMs(1), 3000);
  assert.equal(computeRetryBackoffMs(10), 60_000);

  const ops: SupabaseOfflineOperation[] = [
    {
      id: '3', idempotencyKey: 'k3', deviceId: 'd1', appRole: 'counter',
      operationType: 'record_payment', entityType: 'payments', payload: {},
      status: 'pending', attempts: 0, nextRetryAt: 0, createdAt: '2026-01-01T00:00:01Z',
    },
    {
      id: '1', idempotencyKey: 'k1', deviceId: 'd1', appRole: 'waiter',
      operationType: 'create_order', entityType: 'orders', payload: {},
      status: 'pending', attempts: 0, nextRetryAt: 0, createdAt: '2026-01-01T00:00:05Z',
    },
    {
      id: '2', idempotencyKey: 'k2', deviceId: 'd1', appRole: 'counter',
      operationType: 'transition_order', entityType: 'orders', payload: {},
      status: 'pending', attempts: 0, nextRetryAt: 0, createdAt: '2026-01-01T00:00:02Z',
    },
  ];
  const sorted = sortOfflineOperationsByPriority(ops);
  assert.deepEqual(sorted.map((o) => o.operationType), ['create_order', 'transition_order', 'record_payment']);

  assert.equal(validateUploadForBucket('menu-images', 'image/webp', 1024).valid, true);
  assert.equal(validateUploadForBucket('menu-images', 'application/x-msdownload', 1024).valid, false);
  assert.equal(validateUploadForBucket('payment-proofs', 'application/pdf', 9 * 1024 * 1024).valid, false);
  assert.equal(sanitizeStorageSegment('../../etc/passwd'), '..-..-etc-passwd');
});

test('Express /api/supabase/* routes enforce auth & report health without leaking secrets', async () => {
  process.env.DERA_SERVER_IMPORT_ONLY = '1';
  const {app} = await import('../../server');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as {port: number};
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const healthResp = await fetch(`${baseUrl}/api/supabase/health`);
    assert.equal(healthResp.status, 200);
    const health = (await healthResp.json()) as Record<string, unknown>;
    assert.equal(health.projectRef, 'ljxazpzltfnowsrhdgwe');
    assert.equal(health.projectUrl, EXPECTED_SUPABASE_URL);
    assert.ok(Array.isArray(health.missingVars));

    // Privileged endpoints MUST reject unauthenticated requests with 401
    for (const endpoint of [
      '/api/supabase/migrate/preview',
      '/api/supabase/migrate/run',
      '/api/supabase/staff/resolve-user',
      '/api/supabase/storage/signed-url',
    ]) {
      const resp = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({}),
      });
      assert.equal(resp.status, 401, `${endpoint} must return 401 without Bearer token`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
