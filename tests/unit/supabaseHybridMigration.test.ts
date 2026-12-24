import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isValidCanonicalTransition,
  sanitizeRiderAssignmentRecord,
  toCanonicalOrderStatus,
} from '../../server/supabaseAdmin.ts';

test('Canonical order status transitions enforce strict forward workflow', () => {
  assert.equal(toCanonicalOrderStatus('new'), 'NEW');
  assert.equal(toCanonicalOrderStatus('preparing'), 'PREPARING');
  assert.equal(toCanonicalOrderStatus('dispatched'), 'ON_THE_WAY');
  assert.equal(toCanonicalOrderStatus('completed'), 'COMPLETED');

  assert.equal(isValidCanonicalTransition('NEW', 'ACCEPTED'), true);
  assert.equal(isValidCanonicalTransition('ACCEPTED', 'PREPARING'), true);
  assert.equal(isValidCanonicalTransition('PREPARING', 'READY'), true);
  assert.equal(isValidCanonicalTransition('READY', 'ON_THE_WAY'), true);
  assert.equal(isValidCanonicalTransition('ON_THE_WAY', 'COMPLETED'), true);
  assert.equal(isValidCanonicalTransition('NEW', 'CANCELLED'), true);
  assert.equal(isValidCanonicalTransition('NEW', 'REJECTED'), true);

  // Disallow reversing completed or cancelled orders
  assert.equal(isValidCanonicalTransition('COMPLETED', 'NEW'), false);
  assert.equal(isValidCanonicalTransition('CANCELLED', 'PREPARING'), false);
  assert.equal(isValidCanonicalTransition('REJECTED', 'READY'), false);
});

test('Rider assignment sanitizer strips all payment, total, and financial fields', () => {
  const sanitized = sanitizeRiderAssignmentRecord({
    id: 'asgn-1',
    order_id: 'ord-1',
    order_number: '1042',
    rider_firebase_uid: 'rider-uid-1',
    rider_name: 'Bilal',
    customer_name: 'Ali',
    customer_phone: '03001234567',
    delivery_address: 'Street 5, Main Boulevard',
    status: 'assigned',
    total_pkr: 4500,
    totalPkr: 4500,
    payment_method: 'Cash',
    paymentStatus: 'unpaid',
    cod_expected_pkr: 4500,
    codCollectedPkr: 0,
    amount_pkr: 4500,
  });

  assert.equal(sanitized.orderNumber, '1042');
  assert.equal(sanitized.customerName, 'Ali');
  assert.equal('totalPkr' in sanitized, false);
  assert.equal('total_pkr' in sanitized, false);
  assert.equal('paymentMethod' in sanitized, false);
  assert.equal('paymentStatus' in sanitized, false);
  assert.equal('codExpectedPkr' in sanitized, false);
  assert.equal('codCollectedPkr' in sanitized, false);
  assert.equal('amount_pkr' in sanitized, false);
});

test('RiderApp hides payment/COD totals and WaiterApp cannot free tables', () => {
  const riderSrc = fs.readFileSync(path.resolve('src/components/RiderApp.tsx'), 'utf8');
  assert.equal(riderSrc.includes('Collect Cash (COD)'), false);
  assert.equal(riderSrc.includes('COD Cash Collected:'), false);
  assert.equal(riderSrc.includes('Hand collected cash to Counter'), false);

  const waiterSrc = fs.readFileSync(path.resolve('src/components/WaiterApp.tsx'), 'utf8');
  assert.equal(waiterSrc.includes('const canReleaseOccupiedTables = Boolean(isAuthorizedAdmin);'), true);
});

test('Supabase SQL migrations cover all 14+ tables, RLS, privacy view, and safe transition history', () => {
  const m1 = fs.readFileSync(path.resolve('supabase/migrations/0001_dera_shanwari_core_schema.sql'), 'utf8');
  const m2 = fs.readFileSync(path.resolve('supabase/migrations/0002_dera_shanwari_rls_and_security.sql'), 'utf8');
  const m3 = fs.readFileSync(path.resolve('supabase/migrations/0003_dera_shanwari_transactional_functions.sql'), 'utf8');

  for (const tbl of [
    'profiles',
    'staff_roles',
    'staff_permissions',
    'restaurant_tables',
    'orders',
    'order_items',
    'order_status_history',
    'rider_assignments',
    'payments',
    'print_jobs',
    'device_tokens',
    'notifications',
    'activity_logs',
    'restaurant_settings',
  ]) {
    assert.equal(m1.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), true, `Missing table ${tbl} in 0001`);
    assert.equal(m2.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`), true, `RLS not enabled on ${tbl} in 0002`);
  }

  assert.equal(m2.includes('CREATE OR REPLACE VIEW public.rider_delivery_assignments'), true);
  assert.equal(m3.includes('v_prev_status := v_order.status;'), true);
  assert.equal(m3.includes('FORBIDDEN_TABLE_SETTLEMENT'), true);
  assert.equal(m3.includes('supabase_realtime'), true);
});

test('Environment template declares Supabase and Firebase secrets safely without hardcoded values', () => {
  const envEx = fs.readFileSync(path.resolve('.env.example'), 'utf8');
  assert.equal(envEx.includes('VITE_SUPABASE_URL=""'), true);
  assert.equal(envEx.includes('VITE_SUPABASE_PUBLISHABLE_KEY=""'), true);
  assert.equal(envEx.includes('SUPABASE_SECRET_KEY=""'), true);
  assert.equal(envEx.includes('FIREBASE_PROJECT_ID="gen-lang-client-0720723059"'), true);
  assert.equal(envEx.includes('FIREBASE_SERVICE_ACCOUNT_JSON=""'), true);

  const clientSrc = fs.readFileSync(path.resolve('src/lib/supabaseClient.ts'), 'utf8');
  assert.equal(clientSrc.includes('SUPABASE_SECRET_KEY'), false, 'Secret key must never appear in browser client');
});
