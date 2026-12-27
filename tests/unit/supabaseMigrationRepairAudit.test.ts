import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildSupabaseOrderItemsPayload,
  buildSupabaseOrderUpsertPayload,
  mapSupabaseRowToUiOrder,
  toCanonicalOrderStatus,
} from '../../src/lib/supabaseOrderMapper.ts';
import {
  isValidCanonicalTransition,
  toCanonicalOrderStatus as serverToCanonicalOrderStatus,
} from '../../server/supabaseAdmin.ts';

function stripSqlCommentsAndStrings(sql: string): string {
  const withoutBlockComments = sql.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutLineComments = withoutBlockComments.replace(/--[^\n]*/g, '');
  return withoutLineComments.replace(/'(?:''|[^'])*'/g, "''");
}

function assertBalancedSql(filePath: string, sql: string): void {
  const dollarMatches = sql.match(/\$\$/g) || [];
  assert.equal(
    dollarMatches.length % 2,
    0,
    `${filePath} has unbalanced $$ dollar-quoting (${dollarMatches.length} markers)`,
  );

  const stripped = stripSqlCommentsAndStrings(sql);
  let depth = 0;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    assert.ok(depth >= 0, `${filePath} has unmatched closing parenthesis at offset ${i}`);
  }
  assert.equal(depth, 0, `${filePath} has unbalanced parentheses (remaining depth=${depth})`);
}

const ALL_MIGRATIONS = [
  'supabase/migrations/0001_dera_shanwari_core_schema.sql',
  'supabase/migrations/0002_dera_shanwari_rls_and_security.sql',
  'supabase/migrations/0003_dera_shanwari_transactional_functions.sql',
  'supabase/migrations/0004_verification_and_rollback.sql',
  'supabase/migrations/0005_master_ai_automation_ecosystem.sql',
  'supabase/migrations/0006_order_flow_single_source_of_truth.sql',
  'supabase/migrations/0007_ai_order_automation_upgrade.sql',
  'supabase/migrations/0008_production_schema_and_security_repair.sql',
];

test('All migrations 0001–0008 have unique ordered prefixes, balanced SQL, zero destructive DDL, and zero unrestricted RLS policies', () => {
  const versions = new Set<string>();
  for (const rel of ALL_MIGRATIONS) {
    assert.equal(fs.existsSync(path.resolve(rel)), true, `Missing migration file: ${rel}`);
    const base = path.basename(rel);
    const version = base.slice(0, 4);
    assert.equal(versions.has(version), false, `Duplicate migration version ${version}`);
    versions.add(version);

    const sql = fs.readFileSync(path.resolve(rel), 'utf8');
    assertBalancedSql(rel, sql);

    const active = stripSqlCommentsAndStrings(sql);
    assert.equal(/\bDROP\s+TABLE\b/i.test(active), false, `${rel} must never DROP TABLE`);
    assert.equal(/\bTRUNCATE\b/i.test(active), false, `${rel} must never TRUNCATE`);
    assert.equal(/\bREFERENCES\s+auth\.users\b/i.test(active), false, `${rel} must never reference auth.users`);
    assert.equal(/DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(active), false, `${rel} must never disable RLS`);
    assert.equal(/USING\s*\(\s*true\s*\)/i.test(active), false, `${rel} must not define USING (true) policy`);
    assert.equal(/WITH\s+CHECK\s*\(\s*true\s*\)/i.test(active), false, `${rel} must not define WITH CHECK (true) policy`);
  }
});

test('Migration 0004 is strictly read-only (zero DDL or DML mutations)', () => {
  const m4 = fs.readFileSync(path.resolve('supabase/migrations/0004_verification_and_rollback.sql'), 'utf8');
  const active = stripSqlCommentsAndStrings(m4);
  assert.equal(/\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/i.test(active), false);
  assert.equal(m4.includes('supabase_migrations.schema_migrations'), true);
  assert.equal(m4.includes('pg_policies'), true);
  assert.equal(m4.includes('public_storefront_settings'), true);
  assert.equal(m4.includes('rider_delivery_assignments'), true);
});

test('Migrations 0007 & 0008 harden all SECURITY DEFINER RPCs with search_path, verified caller auth, lowercase statuses, and service_role-only grants', () => {
  const m7 = fs.readFileSync(path.resolve('supabase/migrations/0007_ai_order_automation_upgrade.sql'), 'utf8');
  const m8 = fs.readFileSync(path.resolve('supabase/migrations/0008_production_schema_and_security_repair.sql'), 'utf8');

  for (const fnName of ['accept_order_atomic', 'assign_rider_atomic', 'create_order_atomic']) {
    assert.equal(m7.includes(`CREATE OR REPLACE FUNCTION public.${fnName}`), true, `0007 missing ${fnName}`);
    assert.equal(m7.includes(`REVOKE ALL ON FUNCTION public.${fnName}`), true, `0007 must REVOKE on ${fnName}`);
    assert.equal(m7.includes(`GRANT EXECUTE ON FUNCTION public.${fnName}`), true, `0007 must GRANT service_role on ${fnName}`);
  }
  assert.equal(m7.includes('SET search_path = public'), true);
  assert.equal(m7.includes('pg_advisory_xact_lock'), true);
  assert.equal(m7.includes("status = 'pending'"), true);
  assert.equal(m7.includes("status = 'preparing'"), true);
  assert.equal(m7.includes("status = 'accepted'"), true);
  assert.equal(m7.includes('FORBIDDEN_ACCEPT_ORDER'), true);
  assert.equal(m7.includes('FORBIDDEN_RIDER_ASSIGNMENT'), true);
  assert.equal(m7.includes('RIDER_NOT_ELIGIBLE'), true);
  assert.equal(m7.includes('ORDER_ALREADY_PICKED_UP_OR_DELIVERED'), true);

  for (const fnName of [
    'is_valid_order_transition',
    'transition_order_status',
    'settle_table_bill_atomic',
    'record_delivery_milestone',
    'record_print_job_idempotent',
  ]) {
    assert.equal(m8.includes(`CREATE OR REPLACE FUNCTION public.${fnName}`), true, `0008 missing ${fnName}`);
  }
  for (const fnName of [
    'transition_order_status',
    'settle_table_bill_atomic',
    'record_delivery_milestone',
    'record_print_job_idempotent',
  ]) {
    assert.equal(m8.includes(`REVOKE ALL ON FUNCTION public.${fnName}`), true);
    assert.equal(m8.includes(`GRANT EXECUTE ON FUNCTION public.${fnName}`), true);
  }
});

test('Migration 0007 & 0008 preserve Rider privacy view (zero financial columns) and close live anon data leaks', () => {
  const m7 = fs.readFileSync(path.resolve('supabase/migrations/0007_ai_order_automation_upgrade.sql'), 'utf8');
  const m8 = fs.readFileSync(path.resolve('supabase/migrations/0008_production_schema_and_security_repair.sql'), 'utf8');

  const riderViewStart = m7.indexOf('CREATE OR REPLACE VIEW public.rider_delivery_assignments');
  const riderViewEnd = m7.indexOf('REVOKE ALL ON public.rider_delivery_assignments', riderViewStart);
  assert.ok(riderViewStart > 0 && riderViewEnd > riderViewStart);
  const riderViewSql = m7.slice(riderViewStart, riderViewEnd);

  assert.equal(riderViewSql.includes('WITH (security_invoker = true)'), true);
  for (const forbidden of [
    'total_pkr',
    'subtotal_pkr',
    'paid_pkr',
    'payment_method',
    'payment_status',
    'collected_cash_pkr',
    'amount_pkr',
    'discount_pkr',
  ]) {
    assert.equal(riderViewSql.includes(forbidden), false, `rider_delivery_assignments must exclude ${forbidden}`);
  }

  assert.equal(m8.includes('REVOKE ALL ON public.restaurant_settings FROM anon;'), true);
  assert.equal(m8.includes('CREATE OR REPLACE VIEW public.public_storefront_settings'), true);
  const storefrontStart = m8.indexOf('CREATE OR REPLACE VIEW public.public_storefront_settings');
  const storefrontEnd = m8.indexOf('GRANT SELECT ON public.public_storefront_settings TO anon', storefrontStart);
  assert.ok(storefrontStart > 0 && storefrontEnd > storefrontStart);
  const storefrontSql = m8.slice(storefrontStart, storefrontEnd);
  for (const secretCol of ['delete_pin_hash', 'opening_cash_pkr', 'local_bridge_url', 'settings_json', 'updated_by_uid']) {
    assert.equal(storefrontSql.includes(secretCol), false, `public_storefront_settings must exclude ${secretCol}`);
  }

  assert.equal(m8.includes('REVOKE ALL ON public.public_order_tracking FROM anon;'), true);
  assert.equal(m8.includes('ALTER TABLE public.rider_assignments ALTER COLUMN rider_id DROP NOT NULL'), true);
  assert.equal(m8.includes('ALTER COLUMN line_id SET DEFAULT gen_random_uuid()::text'), true);
  assert.equal(m8.includes("ALTER COLUMN payload_text SET DEFAULT ''"), true);
  assert.equal(m8.includes("ALTER COLUMN type SET DEFAULT 'system'"), true);
});

test('Frontend and server order mappers emit canonical lowercase statuses and live-schema compatible order_items payloads', () => {
  const cases: Array<[string, string]> = [
    ['new', 'pending'],
    ['NEW', 'pending'],
    ['pending', 'pending'],
    ['ACCEPTED', 'accepted'],
    ['PREPARING', 'preparing'],
    ['READY', 'ready'],
    ['ON_THE_WAY', 'dispatched'],
    ['dispatched', 'dispatched'],
    ['DELIVERED', 'delivered'],
    ['COMPLETED', 'completed'],
    ['CANCELLED', 'cancelled'],
    ['REJECTED', 'cancelled'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(toCanonicalOrderStatus(input), expected);
    assert.equal(serverToCanonicalOrderStatus(input), expected);
  }

  assert.equal(isValidCanonicalTransition('pending', 'accepted'), true);
  assert.equal(isValidCanonicalTransition('accepted', 'preparing'), true);
  assert.equal(isValidCanonicalTransition('preparing', 'ready'), true);
  assert.equal(isValidCanonicalTransition('ready', 'dispatched'), true);
  assert.equal(isValidCanonicalTransition('dispatched', 'delivered'), true);
  assert.equal(isValidCanonicalTransition('delivered', 'completed'), true);
  assert.equal(isValidCanonicalTransition('completed', 'preparing'), false);
  assert.equal(isValidCanonicalTransition('cancelled', 'accepted'), false);

  const itemsPayload = buildSupabaseOrderItemsPayload('550e8400-e29b-41d4-a716-446655440000', [
    {
      itemId: 'firebase_dish_001',
      name: 'Chicken Karahi Full',
      variantLabel: 'Full',
      unitPricePkr: 2400,
      quantity: 2,
      lineTotalPkr: 4800,
    },
    {
      lineId: 'custom_line_2',
      itemId: '11111111-1111-4111-8111-111111111111',
      name: 'Roghni Naan',
      unitPricePkr: 60,
      quantity: 4,
      lineTotalPkr: 240,
    },
  ]);

  assert.equal(itemsPayload.length, 2);
  assert.equal(typeof itemsPayload[0].line_id, 'string');
  assert.equal(itemsPayload[0].item_external_id, 'firebase_dish_001');
  assert.equal(itemsPayload[0].menu_item_id, null);
  assert.equal(itemsPayload[1].line_id, 'custom_line_2');
  assert.equal(itemsPayload[1].menu_item_id, '11111111-1111-4111-8111-111111111111');

  const {rowPayload} = buildSupabaseOrderUpsertPayload('ord_live_check_1', {
    id: 'ord_live_check_1',
    orderNumber: 'DS-0999',
    orderType: 'delivery',
    status: 'accepted',
    totalPkr: 4800,
    subtotalPkr: 4800,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    items: [],
    createdAt: '2026-12-26T10:00:00.000Z',
    updatedAt: '2026-12-26T10:00:00.000Z',
  });
  assert.equal(rowPayload.status, 'accepted');
  const roundTrip = mapSupabaseRowToUiOrder({
    ...rowPayload,
    id: '550e8400-e29b-41d4-a716-446655440000',
    created_at: '2026-12-26T10:00:00.000Z',
    updated_at: '2026-12-26T10:00:00.000Z',
  });
  assert.equal(roundTrip.status, 'accepted');
  assert.equal(roundTrip.canonicalStatus, 'accepted');
});
