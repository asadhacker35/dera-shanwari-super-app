import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  getOccupiedTablesForBumpStrip,
  getTableActiveOrder,
} from '../../src/lib/counterOperations';
import {
  getActiveBackendProvider,
  getClientSupabaseCredentials,
  getOperationalBackendConfigError,
  isSupabaseActive,
  validateAndNormalizeSupabaseUrl,
} from '../../src/lib/backendMode';
import {
  clearOpsErrors,
  getRecentOpsErrors,
  recordOpsError,
} from '../../src/lib/opsErrorLog';
import {buildDefaultPermissionsForRoles} from '../../src/lib/staffRoles';
import {
  buildOrphanRepairPlan,
  canPerformTableAction,
  computeMergedBillTotals,
  computeSplitBillByItems,
  computeSplitBillEqual,
  detectTableOrphans,
  resolveTableState,
} from '../../src/lib/tableOperations';
import type {AuthorizedStaffEmail, DiningTable, OrderLineItem, OrderRecord} from '../../src/types';

function makeTable(overrides: Partial<DiningTable> = {}): DiningTable {
  return {
    id: 'tbl_1',
    floorId: 'hall',
    floorName: 'Main Hall',
    number: '1',
    shape: 'square',
    seats: 4,
    status: 'free',
    guestCount: 0,
    activeOrderId: '',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_1',
    orderNumber: 'DS-1001',
    channel: 'counter_app',
    orderType: 'dine_in',
    status: 'preparing',
    items: [],
    subtotalPkr: 1000,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1000,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    tableId: 'tbl_1',
    tableLabel: 'Table 1',
    guestCount: 4,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeStaff(role: 'waiter' | 'counter' | 'cashier' | 'manager' | 'owner'): AuthorizedStaffEmail {
  return {
    id: `${role}@example.com`,
    email: `${role}@example.com`,
    name: role.toUpperCase(),
    role,
    roles: [role],
    permissions: buildDefaultPermissionsForRoles([role]),
    status: 'active',
    active: true,
    createdBy: 'owner@example.com',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

test('computeSplitBillEqual preserves exact integer PKR sum invariant', () => {
  for (const [total, ways] of [
    [1000, 3],
    [1255, 4],
    [99, 7],
    [5000, 2],
    [1, 3],
  ] as const) {
    const shares = computeSplitBillEqual(total, ways);
    assert.equal(shares.length, ways);
    const sum = shares.reduce((a, b) => a + b, 0);
    assert.equal(sum, total, `Expected split of ${total} by ${ways} to sum exactly to ${total}`);
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
  }
});

test('computeSplitBillByItems preserves subtotal sum invariant', () => {
  const items: OrderLineItem[] = [
    {lineId: 'l1', itemId: 'm1', name: 'Karahi', quantity: 1, unitPricePkr: 2400, lineTotalPkr: 2400},
    {lineId: 'l2', itemId: 'm2', name: 'Naan', quantity: 4, unitPricePkr: 50, lineTotalPkr: 200},
    {lineId: 'l3', itemId: 'm3', name: 'Lassi', quantity: 2, unitPricePkr: 250, lineTotalPkr: 500},
  ];
  const split = computeSplitBillByItems(items, ['l2', 'l3']);
  assert.equal(split.remainingItems.length, 1);
  assert.equal(split.splitItems.length, 2);
  assert.equal(split.remainingSubtotalPkr, 2400);
  assert.equal(split.splitSubtotalPkr, 700);
  assert.equal(split.remainingSubtotalPkr + split.splitSubtotalPkr, 3100);
});

test('computeMergedBillTotals sums bills and guest counts accurately', () => {
  const merged = computeMergedBillTotals(
    {subtotalPkr: 1500, discountPkr: 100, taxPkr: 150, deliveryFeePkr: 0, extraChargesPkr: 50, paidPkr: 400, guestCount: 3},
    {subtotalPkr: 2000, discountPkr: 0, taxPkr: 200, deliveryFeePkr: 0, extraChargesPkr: 0, paidPkr: 100, guestCount: 5},
  );
  assert.equal(merged.subtotalPkr, 3500);
  assert.equal(merged.discountPkr, 100);
  assert.equal(merged.taxPkr, 350);
  assert.equal(merged.extraChargesPkr, 50);
  assert.equal(merged.totalPkr, 3800);
  assert.equal(merged.paidPkr, 500);
  assert.equal(merged.remainingBalancePkr, 3300);
  assert.equal(merged.guestCount, 8);
});

test('detectTableOrphans and buildOrphanRepairPlan identify all four inconsistency kinds', () => {
  const tables: DiningTable[] = [
    makeTable({id: 't1', number: '1', status: 'occupied', activeOrderId: 'gone_ord', guestCount: 2}),
    makeTable({id: 't2', number: '2', status: 'free', activeOrderId: '', guestCount: 0}),
    makeTable({id: 't3', number: '3', status: 'occupied', activeOrderId: 'stale_id', guestCount: 6}),
  ];
  const orders: OrderRecord[] = [
    makeOrder({id: 'ord_t2', orderNumber: 'DS-200', tableId: 't2', tableLabel: 'Table 2', guestCount: 4}),
    makeOrder({id: 'ord_t3', orderNumber: 'DS-300', tableId: 't3', tableLabel: 'Table 3', guestCount: 3}),
  ];
  const issues = detectTableOrphans(tables, orders);
  const kinds = new Set(issues.map((i) => i.kind));
  assert.ok(kinds.has('occupied_without_order'));
  assert.ok(kinds.has('order_without_occupied_table'));
  assert.ok(kinds.has('wrong_active_order_id'));
  assert.ok(kinds.has('wrong_guest_count'));

  const plan = buildOrphanRepairPlan(tables, orders);
  assert.equal(plan.tablesToFree.length, 1);
  assert.equal(plan.tablesToFree[0].id, 't1');
  assert.equal(plan.tablesToRelink.length, 2);
  assert.equal(plan.tablesToSyncGuests.length, 2);

  assert.equal(resolveTableState(tables[0], orders).visualStatus, 'orphan');
});

test('getOccupiedTablesForBumpStrip matches getTableActiveOrder parity (C13)', () => {
  const tables: DiningTable[] = [
    makeTable({id: 't1', number: '1', label: 'VIP 1', status: 'occupied', activeOrderId: 'ord_live'}),
    makeTable({id: 't2', number: '2', status: 'occupied', activeOrderId: 'ord_done'}),
  ];
  const orders: OrderRecord[] = [
    makeOrder({id: 'ord_live', orderNumber: 'DS-10', tableId: 't1', status: 'preparing'}),
    makeOrder({id: 'ord_done', orderNumber: 'DS-11', tableId: 't2', status: 'completed'}),
  ];
  assert.ok(getTableActiveOrder(tables[0], orders));
  assert.equal(getTableActiveOrder(tables[1], orders), null);

  const strip = getOccupiedTablesForBumpStrip(tables, orders);
  assert.equal(strip.length, 1);
  assert.equal(strip[0].tableLabel, 'VIP 1');
  assert.equal(strip[0].order.id, 'ord_live');
});

test('canPerformTableAction enforces role matrix strictly', () => {
  const waiter = makeStaff('waiter');
  const counter = makeStaff('counter');

  assert.equal(canPerformTableAction(waiter, 'open_order', false), true);
  assert.equal(canPerformTableAction(waiter, 'transfer', false), true);
  assert.equal(canPerformTableAction(waiter, 'force_free', false), false);
  assert.equal(canPerformTableAction(waiter, 'discount', false), false);
  assert.equal(canPerformTableAction(waiter, 'merge', false), false);

  assert.equal(canPerformTableAction(counter, 'force_free', false), true);
  assert.equal(canPerformTableAction(counter, 'discount', false), true);
  assert.equal(canPerformTableAction(counter, 'merge', false), true);
  assert.equal(canPerformTableAction(counter, 'split_bill', false), true);
  assert.equal(canPerformTableAction(counter, 'free_orphan', false), true);

  assert.equal(canPerformTableAction(null, 'force_free', true), true);
  assert.equal(canPerformTableAction(null, 'force_free', false), false);
});

test('migration 006 defines table columns, cleaning status, all 14 RPCs, and least-privilege grants', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/006_advanced_tables_and_identity.sql'),
    'utf8',
  );
  for (const col of ['label', 'occupied_since', 'reserved_for', 'updated_by', 'version', "'cleaning'"]) {
    assert.ok(sql.includes(col), `Missing ${col} in migration 006`);
  }
  const rpcs = [
    'table_open_order',
    'table_add_items',
    'table_update_guests',
    'table_transfer',
    'table_merge',
    'table_split_bill',
    'table_move_item',
    'table_free',
    'table_reserve',
    'table_settle',
    'table_set_cleaning',
    'table_update_meta',
    'rpc_find_table_orphans',
    'table_repair_orphans',
    'rpc_get_public_order_tracking',
  ];
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.rpc_get_public_order_tracking(text) FROM PUBLIC;'));
  const revokeIdx = sql.indexOf('REVOKE ALL ON FUNCTION\n');
  const revokeBlock = revokeIdx >= 0 ? sql.slice(revokeIdx, revokeIdx + 1200) : sql;
  for (const fn of rpcs) {
    assert.ok(sql.includes(`public.${fn}(`), `Missing RPC public.${fn}`);
    if (fn !== 'rpc_get_public_order_tracking') {
      assert.ok(revokeBlock.includes(`public.${fn}(`), `Missing REVOKE for ${fn}`);
    }
  }
});

test('firestore.rules and database/firestore.rules are byte-identical and deny operational collections', () => {
  const rootRules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  const dbRules = fs.readFileSync(path.resolve('database/firestore.rules'), 'utf8');
  assert.equal(rootRules, dbRules, 'firestore.rules and database/firestore.rules must stay byte-identical');
  for (const forbidden of ['match /orders/', 'match /tables/', 'match /customers/', 'match /riders/', 'match /authorizedEmails/']) {
    assert.ok(!rootRules.includes(forbidden), `Operational rule ${forbidden} must not exist in Firestore rules`);
  }
  for (const kept of ['match /menuCategories/', 'match /menuItems/', 'match /dailyOffers/', 'match /publicSettings/']) {
    assert.ok(rootRules.includes(kept), `Menu/public rule ${kept} must remain in Firestore rules`);
  }
  assert.ok(rootRules.includes('allow read, write: if false;'));
});

test('backendMode defaults strictly to supabase without silent firebase fallback', () => {
  const origUrl = process.env.VITE_SUPABASE_URL;
  const origKey = process.env.VITE_SUPABASE_ANON_KEY;
  const origProv = process.env.VITE_BACKEND_PROVIDER;
  try {
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
    delete process.env.VITE_BACKEND_PROVIDER;

    assert.equal(getActiveBackendProvider(), 'supabase');
    assert.equal(isSupabaseActive(), false);
    assert.match(getOperationalBackendConfigError() || '', /VITE_SUPABASE_URL/);
  } finally {
    if (origUrl !== undefined) process.env.VITE_SUPABASE_URL = origUrl;
    if (origKey !== undefined) process.env.VITE_SUPABASE_ANON_KEY = origKey;
    if (origProv !== undefined) process.env.VITE_BACKEND_PROVIDER = origProv;
  }
});

test('opsErrorLog caps at 5 entries and redacts secrets/tokens/SQL', () => {
  clearOpsErrors();
  for (let i = 0; i < 8; i++) {
    recordOpsError(`op_${i}`, new Error(`Fail ${i} sb_secret_abc123 eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig SELECT * FROM orders`));
  }
  const recent = getRecentOpsErrors();
  assert.equal(recent.length, 5);
  assert.equal(recent[0].operation, 'op_7');
  assert.ok(!recent[0].message.includes('sb_secret_abc123'));
  assert.ok(!recent[0].message.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!/SELECT \* FROM/i.test(recent[0].message));
  clearOpsErrors();
});

test('portal components have zero direct Firestore runTransaction or deleteDoc calls', () => {
  const files = [
    'src/components/CustomerApp.tsx',
    'src/components/CustomerSettingsPanel.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
    'src/components/OrdersView.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/\brunTransaction\s*\(/.test(content), `${rel} must not call Firestore runTransaction`);
    assert.ok(!/\bdeleteDoc\s*\(/.test(content), `${rel} must not call Firestore deleteDoc`);
    assert.ok(!/collection\(db,\s*'(orders|tables|customers|riders|riderAssignments|authorizedEmails)'/.test(content), `${rel} must not query operational Firestore collections`);
  }
});

test('validateAndNormalizeSupabaseUrl trims whitespace, strips trailing slashes, and rejects invalid URLs', () => {
  assert.equal(
    validateAndNormalizeSupabaseUrl('  https://ljxazpzltfnowsrhdgwe.supabase.co///  '),
    'https://ljxazpzltfnowsrhdgwe.supabase.co',
  );
  assert.equal(validateAndNormalizeSupabaseUrl('ftp://ljxazpzltfnowsrhdgwe.supabase.co'), null);
  assert.equal(validateAndNormalizeSupabaseUrl('not-a-url'), null);
  assert.equal(validateAndNormalizeSupabaseUrl('   '), null);
});

test('backendMode supports safe fallback public env names and blocks secret keys', () => {
  const keys = [
    'VITE_SUPABASE_URL',
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
  ];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = '  https://ljxazpzltfnowsrhdgwe.supabase.co/ ';
    process.env.SUPABASE_PUBLISHABLE_KEY = '  sb_publishable_test_key_123  ';
    const creds = getClientSupabaseCredentials();
    assert.deepEqual(creds, {
      url: 'https://ljxazpzltfnowsrhdgwe.supabase.co',
      publishableKey: 'sb_publishable_test_key_123',
    });
    assert.equal(isSupabaseActive(), true);
    assert.equal(getOperationalBackendConfigError(), null);

    // Malformed URL must fail cleanly without falling back to Firestore
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'invalid-url';
    assert.equal(isSupabaseActive(), false);
    assert.match(getOperationalBackendConfigError() || '', /invalid/i);

    // Secret key via fallback name must be rejected
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ljxazpzltfnowsrhdgwe.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_secret_forbidden_example';
    assert.equal(isSupabaseActive(), false);
    assert.match(getOperationalBackendConfigError() || '', /Security block/i);
  } finally {
    for (const k of keys) {
      if (saved[k] !== undefined) process.env[k] = saved[k];
      else delete process.env[k];
    }
  }
});

test('vite.config.ts uses loadEnv(mode) and defines only public Supabase vars with secret-key guard', () => {
  const viteConfig = fs.readFileSync(path.resolve('vite.config.ts'), 'utf8');
  assert.ok(viteConfig.includes("loadEnv(mode, process.cwd(), '')"));
  assert.ok(viteConfig.includes("'import.meta.env.VITE_SUPABASE_URL'"));
  assert.ok(viteConfig.includes("'import.meta.env.VITE_SUPABASE_ANON_KEY'"));
  assert.ok(viteConfig.includes('NEXT_PUBLIC_SUPABASE_URL'));
  assert.ok(viteConfig.includes('SUPABASE_PUBLISHABLE_KEY'));
  assert.ok(!/define\s*:\s*\{[^}]*SUPABASE_SECRET_KEY/s.test(viteConfig));
  assert.ok(!/define\s*:\s*\{[^}]*service_role/i.test(viteConfig));
});

test('all portals use Firebase Auth Google Sign-In with redirect fallback and zero Supabase signInWithOAuth calls', () => {
  const srcFiles = [
    'src/lib/supabaseAuth.ts',
    'src/context/AdminDataContext.tsx',
    'src/components/RiderApp.tsx',
    'src/components/CustomerSettingsPanel.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/LoginScreen.tsx',
  ];
  for (const rel of srcFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/signInWithOAuth/.test(content), `${rel} must not call Supabase signInWithOAuth`);
    assert.ok(!/signInWithGoogleSupabase/.test(content), `${rel} must not reference signInWithGoogleSupabase`);
  }
  for (const rel of [
    'src/context/AdminDataContext.tsx',
    'src/components/RiderApp.tsx',
    'src/components/CustomerSettingsPanel.tsx',
  ]) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(/signInWithPopup\s*\(\s*auth\s*,\s*googleProvider\s*\)/.test(content), `${rel} must use Firebase signInWithPopup`);
    assert.ok(/signInWithRedirect\s*\(\s*auth\s*,\s*googleProvider\s*\)/.test(content), `${rel} must have Firebase signInWithRedirect fallback`);
  }
});
