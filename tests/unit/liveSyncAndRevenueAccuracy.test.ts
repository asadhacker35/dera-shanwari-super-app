import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {computeAccurateDailyRevenue} from '../../src/lib/revenueAccuracy';
import type {OrderRecord, PaymentLedgerEntry} from '../../src/types';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: overrides.id ?? `ord_${Math.random().toString(36).slice(2, 8)}`,
    orderNumber: overrides.orderNumber ?? 'DS-1001',
    channel: overrides.channel ?? 'customer_app',
    orderType: overrides.orderType ?? 'delivery',
    status: overrides.status ?? 'new',
    items: overrides.items ?? [{itemId: 'i1', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1200, lineTotalPkr: 1200}],
    subtotalPkr: overrides.subtotalPkr ?? 1200,
    deliveryFeePkr: overrides.deliveryFeePkr ?? 0,
    totalPkr: overrides.totalPkr ?? 1200,
    paymentMethod: overrides.paymentMethod ?? 'Cash',
    paymentStatus: overrides.paymentStatus ?? 'unpaid',
    createdAt: overrides.createdAt ?? '2026-12-20T06:00:00.000Z',
    updatedAt: overrides.updatedAt ?? overrides.createdAt ?? '2026-12-20T06:00:00.000Z',
    ...overrides,
  } as OrderRecord;
}

describe('computeAccurateDailyRevenue (Asia/Karachi strict accounting)', () => {
  const refNow = new Date('2026-12-20T10:00:00.000Z'); // 2026-12-20 15:00 PKT
  const cycleStartIso = '2026-12-19T19:00:00.000Z'; // 2026-12-20 00:00:00 PKT

  it('uses strict Asia/Karachi PKT day boundaries with zero UTC double counting', () => {
    // 2026-12-19T20:00:00Z is 2026-12-20 01:00 PKT -> belongs to 2026-12-20 PKT day.
    const lateNightPktOrder = makeOrder({
      id: 'ord_pkt_early',
      orderNumber: 'DS-PKT-1',
      status: 'completed',
      paymentStatus: 'paid',
      paymentMethod: 'Cash',
      totalPkr: 1500,
      paidPkr: 1500,
      createdAt: '2026-12-19T20:00:00.000Z',
      completedAt: '2026-12-19T20:30:00.000Z',
    });

    // 2026-12-19T18:30:00Z is 2026-12-19 23:30 PKT -> belongs to yesterday, NOT today.
    const yesterdayPktOrder = makeOrder({
      id: 'ord_pkt_prev',
      orderNumber: 'DS-PKT-PREV',
      status: 'completed',
      paymentStatus: 'paid',
      paymentMethod: 'Cash',
      totalPkr: 2200,
      paidPkr: 2200,
      createdAt: '2026-12-19T18:30:00.000Z',
      completedAt: '2026-12-19T18:45:00.000Z',
      updatedAt: '2026-12-19T18:45:00.000Z',
    });

    const summary = computeAccurateDailyRevenue([lateNightPktOrder, yesterdayPktOrder], cycleStartIso, refNow);

    assert.equal(summary.todayPktKey, '2026-12-20');
    assert.equal(summary.validOrdersCount, 1);
    assert.equal(summary.verifiedRevenuePkr, 1500);
    assert.equal(summary.cashCollectedPkr, 1500);
    assert.equal(summary.onlineCollectedPkr, 0);
  });

  it('excludes cancelled, unpaid, and reversed/refunded ledger entries from revenue', () => {
    const cancelledPaid = makeOrder({
      id: 'ord_cancel',
      status: 'cancelled',
      paymentStatus: 'paid',
      totalPkr: 3000,
      paidPkr: 3000,
    });

    const unpaidNew = makeOrder({
      id: 'ord_unpaid',
      status: 'new',
      paymentStatus: 'unpaid',
      totalPkr: 850,
    });

    const reversedLedgerOrder = makeOrder({
      id: 'ord_reversed',
      status: 'preparing',
      paymentStatus: 'unpaid',
      totalPkr: 1000,
      paymentLedger: [
        {
          id: 'pay_rev_1',
          amountPkr: 1000,
          method: 'JazzCash',
          status: 'reversed',
          action: 'payment',
          createdAt: '2026-12-20T07:00:00.000Z',
        } as unknown as PaymentLedgerEntry,
        {
          id: 'pay_ref_1',
          amountPkr: 400,
          method: 'Cash',
          status: 'verified',
          action: 'refund',
          createdAt: '2026-12-20T07:10:00.000Z',
        } as unknown as PaymentLedgerEntry,
      ],
    });

    const summary = computeAccurateDailyRevenue(
      [cancelledPaid, unpaidNew, reversedLedgerOrder],
      cycleStartIso,
      refNow,
    );

    assert.equal(summary.cancelledOrdersCount, 1);
    assert.equal(summary.validOrdersCount, 2);
    assert.equal(summary.verifiedRevenuePkr, 0);
    assert.equal(summary.pendingUnpaidPkr, 1850);
    assert.equal(summary.pendingUnpaidCount, 2);
  });

  it('deduplicates duplicate order rows and duplicate paymentLedger entry IDs', () => {
    const sharedLedgerEntry = {
      id: 'pay_dup_001',
      amountPkr: 900,
      method: 'COD',
      status: 'verified',
      action: 'payment',
      createdAt: '2026-12-20T08:00:00.000Z',
    } as unknown as PaymentLedgerEntry;

    const olderCopy = makeOrder({
      id: 'ord_dup',
      orderNumber: 'DS-DUP-1',
      status: 'preparing',
      paymentStatus: 'unpaid',
      totalPkr: 900,
      updatedAt: '2026-12-20T07:00:00.000Z',
    });

    const newerCopy = makeOrder({
      id: 'ord_dup',
      orderNumber: 'DS-DUP-1',
      status: 'completed',
      paymentStatus: 'paid',
      totalPkr: 900,
      updatedAt: '2026-12-20T08:05:00.000Z',
      completedAt: '2026-12-20T08:05:00.000Z',
      paymentLedger: [sharedLedgerEntry, sharedLedgerEntry],
    });

    const summary = computeAccurateDailyRevenue([olderCopy, newerCopy], cycleStartIso, refNow);

    assert.equal(summary.validOrdersCount, 1);
    assert.equal(summary.verifiedRevenuePkr, 900);
    assert.equal(summary.cashCollectedPkr, 900);
    assert.equal(summary.onlineCollectedPkr, 0);
    assert.equal(summary.pendingUnpaidPkr, 0);
  });

  it('accurately splits Cash/COD vs Online payments and counts settled table_settle orders', () => {
    const splitPaymentOrder = makeOrder({
      id: 'ord_split',
      status: 'completed',
      paymentStatus: 'paid',
      totalPkr: 2500,
      paymentLedger: [
        {
          id: 'pay_split_cash',
          amountPkr: 1000,
          method: 'Cash',
          status: 'verified',
          action: 'payment',
          createdAt: '2026-12-20T08:15:00.000Z',
        } as unknown as PaymentLedgerEntry,
        {
          id: 'pay_split_online',
          amountPkr: 1500,
          method: 'EasyPaisa',
          status: 'verified',
          action: 'payment',
          createdAt: '2026-12-20T08:16:00.000Z',
        } as unknown as PaymentLedgerEntry,
      ],
    });

    const settledTableOrder = makeOrder({
      id: 'ord_table_settled',
      orderType: 'dine_in',
      status: 'completed',
      paymentStatus: 'paid',
      paymentMethod: 'Card',
      totalPkr: 3200,
      paidPkr: 3200,
      refundedPkr: 200,
      completedAt: '2026-12-20T09:00:00.000Z',
    });

    const summary = computeAccurateDailyRevenue([splitPaymentOrder, settledTableOrder], cycleStartIso, refNow);

    assert.equal(summary.validOrdersCount, 2);
    assert.equal(summary.cashCollectedPkr, 1000);
    assert.equal(summary.onlineCollectedPkr, 4500); // 1500 + (3200 - 200)
    assert.equal(summary.verifiedRevenuePkr, 5500);
    assert.equal(summary.pendingUnpaidPkr, 0);
  });
});

describe('Live sync diagnostics, pagination, soft-delete, and security contracts', () => {
  const root = process.cwd();
  const read = (relPath: string) => readFileSync(resolve(root, relPath), 'utf8');

  it('supabaseDb.ts provides paginated fetching, sync logs, and failedTables tracking', () => {
    const src = read('src/lib/supabaseDb.ts');
    assert.match(src, /export async function fetchSupabaseOrdersPage\(/);
    assert.match(src, /\[OrdersSync\]/);
    assert.match(src, /\[TablesSync\]/);
    assert.match(src, /failedTables:\s*string\[\]/);
    assert.match(src, /heldSales:\s*HeldSale\[\]/);
  });

  it('supabaseClient.ts logs host-only diagnostics and never prints keys', () => {
    const src = read('src/lib/supabaseClient.ts');
    assert.match(src, /\[SupabaseClient\]/);
    assert.doesNotMatch(src, /console\.(info|log|warn|error)\([^)]*anonKey/i);
    assert.doesNotMatch(src, /SUPABASE_SECRET_KEY|service_role/);
  });

  it('supabaseRealtime.ts emits safe event/status logs without row payloads and supports onReconnect', () => {
    const src = read('src/lib/supabaseRealtime.ts');
    assert.match(src, /\[RealtimeSync\] Event/);
    assert.match(src, /\[RealtimeSync\] Channel/);
    assert.match(src, /onReconnect\?: \(\) => void/);
    assert.doesNotMatch(src, /console\.info\([^)]*payload\.new/);
  });

  it('AdminDataContext.tsx exposes pagination, reconnect recovery, and soft-delete protection', () => {
    const src = read('src/context/AdminDataContext.tsx');
    assert.match(src, /loadMoreOrders:\s*\(\) => Promise<number>/);
    assert.match(src, /onReconnect:\s*\(\) =>/);
    assert.match(src, /window\.addEventListener\('online'/);
    assert.match(src, /document\.addEventListener\('visibilitychange'/);
    assert.match(src, /SOFT_DELETED/);
    assert.match(src, /auditLogs/);
  });

  it('OrdersView.tsx includes PKT date filter and Load More Historical Orders pagination button', () => {
    const src = read('src/components/OrdersView.tsx');
    assert.match(src, /dateFilter/);
    assert.match(src, /getKarachiDateKey/);
    assert.match(src, /Load More Historical Orders/);
  });

  it('hardened Firebase Auth RLS migration exists with is_active_staff_email and rpc_soft_delete_order', () => {
    const sql = read('supabase/migrations/007_firebase_auth_hardened_rls.sql');
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.is_active_staff_email\(\)/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_soft_delete_order\(/);
    assert.match(sql, /deleted_at/);
  });

  it('42501 fallback uses paginated /api/ops/orders proxy across initial load, refreshOrdersNow, and loadMoreOrders', () => {
    const serverSrc = read('server.ts');
    assert.match(serverSrc, /req\.query\.offset/);
    assert.match(serverSrc, /totalCount/);
    assert.match(serverSrc, /authorizedEmails/);

    const dbSrc = read('src/lib/supabaseDb.ts');
    assert.match(dbSrc, /errorCode\?: string/);
    assert.match(dbSrc, /\/api\/ops\/orders\?limit=\$\{safeLimit\}&offset=\$\{safeOffset\}/);

    const ctxSrc = read('src/context/AdminDataContext.tsx');
    const proxyCalls = ctxSrc.match(/fetchSupabaseOrdersViaServerProxy\(/g) ?? [];
    assert.ok(proxyCalls.length >= 3, 'Expected proxy fallback in initial load, loadMoreOrders, and refreshOrdersNow');

    const m008 = read('supabase/migrations/008_fix_orders_anon_select_grant.sql');
    assert.match(m008, /GRANT SELECT ON TABLE public\.orders TO anon, authenticated;/);
  });

  it('DashboardView shows Sync Failed honestly, CustomerApp syncs Supabase order history, and RiderApp mirrors status to public.orders', () => {
    const dashSrc = read('src/components/DashboardView.tsx');
    assert.match(dashSrc, /Sync Failed · Action Needed/);
    assert.match(dashSrc, /ordersSyncFailedEmpty/);
    assert.match(dashSrc, /tablesSyncFailedEmpty/);
    assert.match(dashSrc, /Retry Sync/);

    const custSrc = read('src/components/CustomerApp.tsx');
    assert.match(custSrc, /fetchCustomerOrdersViaServerProxy/);
    assert.match(custSrc, /trackCustomerOrdersBatchViaProxy/);
    assert.match(custSrc, /dera_customer_history_sync/);

    const riderSrc = read('src/components/RiderApp.tsx');
    assert.match(riderSrc, /fetchRiderStateViaServerProxy/);
    assert.match(riderSrc, /updateRiderStatusViaServerProxy/);
    assert.match(riderSrc, /\[RiderSync\] Direct rider_assignments query error/);
    assert.match(riderSrc, /onReconnect/);

    const dbSrc = read('src/lib/supabaseDb.ts');
    assert.match(dbSrc, /\[RiderSync\] Order status mirror update failed/);
    assert.match(dbSrc, /fetchSupabaseTablesViaServerProxy/);
    assert.match(dbSrc, /assignRiderViaServerProxy/);

    const serverSrc = read('server.ts');
    assert.match(serverSrc, /'\/api\/customer\/orders'/);
    assert.match(serverSrc, /'\/api\/customer\/track-batch'/);
    assert.match(serverSrc, /'\/api\/ops\/tables'/);
    assert.match(serverSrc, /'\/api\/ops\/rider-assignments'/);
    assert.match(serverSrc, /'\/api\/ops\/rider-assign'/);
    assert.match(serverSrc, /'\/api\/ops\/rider-status'/);
    assert.match(serverSrc, /ALREADY_ASSIGNED/);
  });

  it('detectSecretKeyKind catches wrong publishable/anon keys inside SUPABASE_SECRET_KEY and migration 009 grants service_role', async () => {
    const {detectSecretKeyKind} = await import('../../server/supabaseAdmin.ts');
    assert.equal(detectSecretKeyKind(''), 'missing');
    assert.equal(detectSecretKeyKind('sb_secret_test123'), 'sb_secret');
    assert.equal(detectSecretKeyKind('sb_publishable_test123'), 'publishable_wrong_key');
    const fakeAnonJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({role: 'anon'})).toString('base64url')}.sig`;
    const fakeSvcJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({role: 'service_role'})).toString('base64url')}.sig`;
    assert.equal(detectSecretKeyKind(fakeAnonJwt), 'anon_jwt_wrong_key');
    assert.equal(detectSecretKeyKind(fakeSvcJwt), 'service_role_jwt');

    const m009 = read('supabase/migrations/009_master_grants_and_central_schema.sql');
    assert.match(m009, /GRANT ALL PRIVILEGES ON TABLE public\.%I TO service_role/);
    assert.doesNotMatch(m009, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE[\s\S]*?TO authenticated/i);
    assert.match(m009, /DROP POLICY IF EXISTS "Allow all live operations on orders" ON public\.orders/);
    assert.match(m009, /DROP POLICY IF EXISTS "Allow all live operations on print_jobs" ON public\.print_jobs/);
    assert.match(m009, /DROP POLICY IF EXISTS "Allow all live operations on restaurant_tables" ON public\.restaurant_tables/);
    assert.match(m009, /ENABLE ROW LEVEL SECURITY/);
    assert.match(m009, /GRANT EXECUTE ON FUNCTION %s TO service_role/);
    assert.match(m009, /supabase_realtime/);
    assert.match(m009, /payment-proofs/);
    assert.doesNotMatch(m009, /\bDROP TABLE\b|\bTRUNCATE\b/i);
  });
});
