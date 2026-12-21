import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {canCustomerCancelOrder, CUSTOMER_CANCEL_WINDOW_MS} from '../../src/lib/orderStateMachine';
import {quotePostgrestFilterValue} from '../../src/lib/supabaseDb';
import {RealtimeEventDeduplicator} from '../../src/lib/supabaseRealtime';

const ROOT = process.cwd();

test('Migration 005 repairs explicit Postgres GRANTs, customer RPCs, and tightened RLS', () => {
  const sql005 = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/005_checkout_grants_and_rls_repairs.sql'),
    'utf8',
  );

  assert.match(sql005, /GRANT USAGE ON SCHEMA public TO anon, authenticated;/);
  assert.match(sql005, /GRANT SELECT ON TABLE[\s\S]*public\.public_order_tracking[\s\S]*TO anon, authenticated;/);
  assert.match(sql005, /GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;/);

  // Direct anon insert on orders/order_items removed in favor of SECURITY DEFINER RPCs
  assert.match(sql005, /CREATE POLICY orders_insert_staff_or_customer ON public\.orders\s+FOR INSERT TO authenticated/);
  assert.match(sql005, /CREATE POLICY order_items_insert ON public\.order_items\s+FOR INSERT TO authenticated/);

  // Duplicate idempotency response includes total_pkr
  assert.match(sql005, /'total_pkr',\s*coalesce\(v_existing_total,\s*0\)/);

  // All customer self-service RPCs exist and are executable by anon + authenticated
  for (const fnName of [
    'rpc_create_order_atomic',
    'rpc_customer_cancel_order',
    'rpc_customer_add_order_items',
    'rpc_resubmit_payment_proof',
    'rpc_submit_review',
    'rpc_upsert_customer_profile',
  ]) {
    assert.ok(
      sql005.includes(`CREATE OR REPLACE FUNCTION public.${fnName}`),
      `Missing RPC definition: ${fnName}`,
    );
    assert.ok(
      sql005.includes(`GRANT EXECUTE ON FUNCTION public.${fnName}`),
      `Missing GRANT EXECUTE on ${fnName}`,
    );
  }
});

test('canCustomerCancelOrder enforces 5-minute window and pre-kitchen statuses', () => {
  const now = Date.parse('2026-12-20T12:05:00.000Z');
  const twoMinAgo = new Date(now - 2 * 60 * 1000).toISOString();
  const sixMinAgo = new Date(now - (CUSTOMER_CANCEL_WINDOW_MS + 60_000)).toISOString();

  const okPending = canCustomerCancelOrder('pending', twoMinAgo, now);
  assert.equal(okPending.allowed, true);
  assert.equal(okPending.remainingSeconds, 180);

  const okAccepted = canCustomerCancelOrder('accepted', twoMinAgo, now);
  assert.equal(okAccepted.allowed, true);

  const expired = canCustomerCancelOrder('pending', sixMinAgo, now);
  assert.equal(expired.allowed, false);
  assert.match(expired.reason || '', /5-minute/i);

  for (const blockedStatus of ['preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled']) {
    const res = canCustomerCancelOrder(blockedStatus, twoMinAgo, now);
    assert.equal(res.allowed, false, `Expected ${blockedStatus} cancellation to be denied`);
  }

  assert.equal(canCustomerCancelOrder('pending', undefined, now).allowed, false);
  assert.equal(canCustomerCancelOrder('pending', 'not-a-date', now).allowed, false);
});

test('quotePostgrestFilterValue safely quotes and escapes special filter characters', () => {
  assert.equal(quotePostgrestFilterValue('DS-1001'), '"DS-1001"');
  assert.equal(quotePostgrestFilterValue('  a,b.eq.(1)  '), '"a,b.eq.(1)"');
  assert.equal(quotePostgrestFilterValue('foo"bar\\baz\r\n\0'), '"foo\\"bar\\\\baz"');
});

test('RealtimeEventDeduplicator suppresses identical events and accepts newer revisions', () => {
  const dedup = new RealtimeEventDeduplicator(5000);
  assert.equal(
    dedup.shouldProcess('public_order_tracking', 'UPDATE', {id: '1', order_revision: 1, updated_at: 't1'}, 1000),
    true,
  );
  assert.equal(
    dedup.shouldProcess('public_order_tracking', 'UPDATE', {id: '1', order_revision: 1, updated_at: 't1'}, 2000),
    false,
  );
  assert.equal(
    dedup.shouldProcess('public_order_tracking', 'UPDATE', {id: '1', order_revision: 2, updated_at: 't2'}, 2500),
    true,
  );
});

test('Backend isolation: Firestore listeners and write paths check isSupabaseActive()', () => {
  const customerSrc = fs.readFileSync(path.join(ROOT, 'src/components/CustomerApp.tsx'), 'utf8');
  const ordersViewSrc = fs.readFileSync(path.join(ROOT, 'src/components/OrdersView.tsx'), 'utf8');
  const adminCtxSrc = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');

  assert.match(ordersViewSrc, /if \(!?isSupabaseActive\(\)\)/);
  assert.ok(!/collection\(db,/.test(ordersViewSrc), 'OrdersView must not query Firestore collections');
  assert.match(customerSrc, /upsertCustomerProfileSupabase/);
  assert.match(customerSrc, /submitReviewSupabase/);
  assert.match(customerSrc, /cancelCustomerOrderSupabase/);
  assert.match(customerSrc, /addCustomerOrderItemsSupabase/);
  assert.match(customerSrc, /resubmitPaymentProofSupabase/);

  // Every major Firestore watcher & sync path in AdminDataContext must guard on isSupabaseActive()
  const matches = adminCtxSrc.match(/isSupabaseActive\(\)/g) || [];
  assert.ok(matches.length >= 15, `Expected >= 15 isSupabaseActive() guards in AdminDataContext.tsx, found ${matches.length}`);
});
