import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';
import {getBusinessCycleBounds} from '../../src/lib/businessDay';
import {classifyCounterPipelineStage, getActiveOrdersByStage} from '../../src/lib/counterOperations';
import {
  mapSupabaseRowToOrder,
  mapSupabaseRowToTable,
  safeIso,
  supabaseRowToOrder,
} from '../../src/lib/firebaseToSupabaseMapper';
import {toSafeDate} from '../../src/lib/format';
import {validateOrderStatusTransition} from '../../src/lib/orderDocumentRef';
import {resolveTableState} from '../../src/lib/tableOperations';
import {
  isIncomingNewOrderStatus,
  resolveCounterBoardStage,
  resolveOperationalState,
} from '../../src/lib/orderStateMachine';
import type {OrderRecord} from '../../src/types';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_test_1',
    orderNumber: 'DS-9853-211',
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'new',
    items: [{lineId: 'l1', itemId: 'm1', name: 'Chicken Tikka', unitPricePkr: 110, quantity: 1, lineTotalPkr: 110}],
    subtotalPkr: 110,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 110,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    createdAt: '2026-12-20T00:15:00Z',
    updatedAt: '2026-12-20T00:15:00Z',
    ...overrides,
  };
}

describe('Order visibility, status="new"/"pending", mapper aliases & PKT dates', () => {
  it('treats both "new" and "pending" as incoming NEW orders everywhere', () => {
    assert.equal(isIncomingNewOrderStatus('new'), true);
    assert.equal(isIncomingNewOrderStatus('NEW'), true);
    assert.equal(isIncomingNewOrderStatus('pending'), true);
    assert.equal(isIncomingNewOrderStatus('accepted'), false);
    assert.equal(isIncomingNewOrderStatus('cancelled'), false);

    const newOrder = makeOrder({status: 'new'});
    const pendingOrder = makeOrder({id: 'ord_test_2', status: 'pending'});
    const acceptedOrder = makeOrder({id: 'ord_test_3', status: 'accepted'});

    assert.equal(resolveOperationalState(newOrder), 'NEW');
    assert.equal(resolveOperationalState(pendingOrder), 'NEW');
    assert.equal(resolveCounterBoardStage(newOrder), 'new');
    assert.equal(resolveCounterBoardStage(pendingOrder), 'new');
    assert.equal(classifyCounterPipelineStage(newOrder), 'new');
    assert.equal(classifyCounterPipelineStage(pendingOrder), 'new');
    assert.equal(classifyCounterPipelineStage(acceptedOrder), 'new');

    const buckets = getActiveOrdersByStage([newOrder, pendingOrder, acceptedOrder]);
    assert.equal(buckets.new.length, 3);

    assert.equal(validateOrderStatusTransition(newOrder, 'CONFIRMED').allowed, true);
    assert.equal(validateOrderStatusTransition(newOrder, 'PREPARING').allowed, true);
  });

  it('maps canonical Supabase rows and alternate snake_case aliases without dropping null optional fields', () => {
    const canonical = mapSupabaseRowToOrder({
      id: '11111111-1111-4111-8111-111111111111',
      order_number: 'DS-9853-211',
      channel: 'customer_web',
      order_type: 'takeaway',
      status: 'new',
      total_pkr: 110,
      delivery_address: null,
      table_label: null,
      customer_name: null,
      customer_phone: null,
      order_items: [
        {
          id: 'line-1',
          name: 'Roti',
          unit_price_pkr: 55,
          quantity: 2,
          line_total_pkr: 110,
        },
      ],
      created_at: '2026-12-20 00:15:00',
    });

    assert.equal(canonical.orderNumber, 'DS-9853-211');
    assert.equal(canonical.status, 'new');
    assert.equal(canonical.totalPkr, 110);
    assert.equal(canonical.deliveryAddress, undefined);
    assert.equal(canonical.tableLabel, undefined);
    assert.equal(canonical.items.length, 1);
    assert.equal(canonical.items[0].lineTotalPkr, 110);
    assert.equal(canonical.createdAt, '2026-12-20T00:15:00.000Z');

    const aliasRow = mapSupabaseRowToOrder({
      id: 'ord_alias_1',
      order_number: 'DS-7777-001',
      order_type: 'dine_in',
      status: 'NEW',
      total_amount: 950,
      customer_address: 'Model Town Block B',
      table_no: 'T-4',
      items: [{name: 'Karahi', price: 950, qty: 1}],
      created_at: '2026-12-20T01:00:00Z',
    });

    assert.equal(aliasRow.status, 'new');
    assert.equal(aliasRow.totalPkr, 950);
    assert.equal(aliasRow.subtotalPkr, 950);
    assert.equal(aliasRow.deliveryAddress, 'Model Town Block B');
    assert.equal(aliasRow.tableLabel, 'T-4');
    assert.equal(aliasRow.items.length, 1);
    assert.equal(aliasRow.items[0].unitPricePkr, 950);
    assert.equal(aliasRow.items[0].quantity, 1);
    assert.equal(aliasRow.items[0].lineTotalPkr, 950);
  });

  it('parses naive Postgres timestamps as UTC consistently in toSafeDate', () => {
    const naiveSpace = toSafeDate('2026-12-20 05:00:00');
    const naiveT = toSafeDate('2026-12-20T05:00:00');
    const explicitZ = toSafeDate('2026-12-20T05:00:00Z');

    assert.ok(naiveSpace && naiveT && explicitZ);
    assert.equal(naiveSpace.toISOString(), '2026-12-20T05:00:00.000Z');
    assert.equal(naiveT.toISOString(), '2026-12-20T05:00:00.000Z');
    assert.equal(naiveSpace.getTime(), explicitZ.getTime());
  });

  it('computes PKT business cycle bounds correctly around 5:00 AM PKT rollover', () => {
    // 05:00 AM PKT on 2026-12-20 = 00:00 UTC on 2026-12-20
    const bounds = getBusinessCycleBounds('12:00', undefined, new Date('2026-12-20T00:00:00Z'));
    // Current PKT time is 05:00 AM (< 12:00 noon closing boundary), so cycle started prev day 12:00 PKT = 2026-12-19T07:00:00.000Z
    assert.equal(bounds.effectiveStartIso, '2026-12-19T07:00:00.000Z');
    const orderAt5amPkt = new Date('2026-12-20T00:00:00Z').getTime();
    assert.ok(orderAt5amPkt >= new Date(bounds.effectiveStartIso).getTime());
  });

  it('keeps /api/ops/orders authenticated and src/ free of Supabase signInWithOAuth', () => {
    const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert.ok(serverSource.includes("'/api/ops/orders'"));
    assert.ok(serverSource.includes('verifyStaffForSupabaseOrders'));
    assert.ok(serverSource.includes(".from('staff_access')"));

    const authSource = fs.readFileSync(path.resolve('src/lib/supabaseAuth.ts'), 'utf8');
    assert.equal(authSource.includes('signInWithOAuth'), false);
    assert.equal(authSource.includes('signInWithGoogleSupabase'), false);
  });

  it('never leaves Table 1 stuck as orphan when activeOrderId is null or empty and maps table_id alias', () => {
    const emptyActiveTable = mapSupabaseRowToTable({
      table_id: 'tbl-1',
      table_no: '1',
      status: 'occupied',
      active_order_id: null,
      seats: 4,
    });
    assert.equal(emptyActiveTable.id, 'tbl-1');
    assert.equal(emptyActiveTable.number, '1');
    assert.equal(emptyActiveTable.activeOrderId, undefined);
    assert.equal(resolveTableState(emptyActiveTable, []).visualStatus, 'free');
    assert.equal(resolveTableState(emptyActiveTable, []).isOrphan, false);

    const blankActiveTable = {...emptyActiveTable, activeOrderId: '   '};
    assert.equal(resolveTableState(blankActiveTable, []).visualStatus, 'free');
    assert.equal(resolveTableState(blankActiveTable, []).isOrphan, false);

    const staleRefTable = {...emptyActiveTable, activeOrderId: 'missing_order_uuid'};
    assert.equal(resolveTableState(staleRefTable, []).visualStatus, 'orphan');
    assert.equal(resolveTableState(staleRefTable, []).isOrphan, true);
  });

  it('handles null/missing external_id, order_items, accepted_at, channel, and invalid dates in supabaseRowToOrder', () => {
    assert.equal(supabaseRowToOrder, mapSupabaseRowToOrder);

    const mapped = supabaseRowToOrder({
      id: 'ord-sparse-7378',
      order_number: 'DS-7378-848',
      status: 'new',
      total_pkr: 450,
      external_id: null,
      order_items: null,
      accepted_at: null,
      channel: null,
      cancel_reason: null,
      print_count: null,
      created_at: '2026-12-20 06:30:00',
      updated_at: {toDate: () => new Date('not-a-valid-date')},
    });

    assert.equal(mapped.id, 'ord-sparse-7378');
    assert.equal(mapped.orderNumber, 'DS-7378-848');
    assert.equal(mapped.channel, 'counter_app');
    assert.equal(mapped.items.length, 0);
    assert.equal(mapped.acceptedAt, undefined);
    assert.equal(mapped.cancelReason, undefined);
    assert.equal(mapped.printCount, 0);
    assert.equal(mapped.createdAt, '2026-12-20T06:30:00.000Z');
    assert.ok(!Number.isNaN(Date.parse(mapped.updatedAt)));

    assert.equal(safeIso('not-a-date', '2026-12-20T00:00:00.000Z'), '2026-12-20T00:00:00.000Z');
    assert.equal(
      safeIso(
        {
          toDate: () => {
            throw new Error('broken timestamp');
          },
        },
        '2026-12-20T00:00:00.000Z',
      ),
      '2026-12-20T00:00:00.000Z',
    );
  });

  it('exposes Kitchen Print, Ready, and Assign Rider in Counter New Orders and counts settled tables in DashboardView', () => {
    const counterSrc = fs.readFileSync(path.resolve('src/components/CounterApp.tsx'), 'utf8');
    const newStageIdx = counterSrc.indexOf("stage === 'new'");
    const preparingStageIdx = counterSrc.indexOf("stage === 'preparing'");
    assert.ok(newStageIdx > 0 && preparingStageIdx > newStageIdx);
    const newStageBlock = counterSrc.slice(newStageIdx, preparingStageIdx);
    assert.ok(newStageBlock.includes('Kitchen Print'));
    assert.ok(newStageBlock.includes('Ready'));
    assert.ok(newStageBlock.includes('Assign Rider'));

    const dashboardSrc = fs.readFileSync(path.resolve('src/components/DashboardView.tsx'), 'utf8');
    const revenueSrc = fs.readFileSync(path.resolve('src/lib/revenueAccuracy.ts'), 'utf8');
    assert.ok(dashboardSrc.includes('computeAccurateDailyRevenue'));
    assert.ok(revenueSrc.includes('o.completedAt'));
    assert.ok(revenueSrc.includes('o.paymentVerifiedAt'));
    assert.ok(revenueSrc.includes('o.updatedAt'));

    const supabaseDbSrc = fs.readFileSync(path.resolve('src/lib/supabaseDb.ts'), 'utf8');
    assert.ok(supabaseDbSrc.includes('extractRawSupabaseError'));
    assert.ok(supabaseDbSrc.includes('mapOrderRowsSafely'));
    assert.ok(supabaseDbSrc.includes('direct_plain_unordered'));
    assert.ok(supabaseDbSrc.includes('[OrdersSync] Loaded'));
    assert.equal(supabaseDbSrc.includes("select('*, order_items(*), payments(*)')"), false);
    assert.ok(supabaseDbSrc.indexOf("from('restaurant_tables')") < supabaseDbSrc.indexOf("from('dining_tables')"));
  });

  it('maps live public.orders and public.restaurant_tables columns and matches table tokens cleanly', () => {
    const liveTable = mapSupabaseRowToTable({
      table_id: 'table_1',
      status: 'occupied',
      current_guests: 5,
      active_order_id: 'ord_live_99',
      updated_at: '2026-12-20T16:50:00Z',
    });
    assert.equal(liveTable.id, 'table_1');
    assert.equal(liveTable.guestCount, 5);
    assert.equal(liveTable.activeOrderId, 'ord_live_99');

    const liveOrder = supabaseRowToOrder({
      id: 'ord_live_99',
      order_number: 'DS-1201-ABC',
      customer_name: 'Ali',
      customer_phone: '03001234567',
      customer_address: 'Phase 2',
      order_type: 'dine_in',
      table_no: 'T1',
      items: JSON.stringify([{name: 'Shinwari Karahi', price: 2200, qty: 1}]),
      total_amount: 2200,
      payment_status: 'unpaid',
      payment_method: 'Cash',
      status: 'new',
      note: 'Less spicy',
      created_by_email: 'waiter@dera.pk',
      accepted_by_email: 'counter@dera.pk',
      preparing_at: '2026-12-20T16:51:00Z',
      printed_at: '2026-12-20T16:51:10Z',
      bump_reason: 'Check stock',
      created_at: '2026-12-20T16:50:00Z',
      updated_at: '2026-12-20T16:51:10Z',
    });
    assert.equal(liveOrder.notes, 'Less spicy');
    assert.equal(liveOrder.createdBy, 'waiter@dera.pk');
    assert.equal(liveOrder.acceptedBy, 'counter@dera.pk');
    assert.equal(liveOrder.preparationStartedAt, '2026-12-20T16:51:00Z');
    assert.equal(liveOrder.lastPrintedAt, '2026-12-20T16:51:10Z');
    assert.equal(liveOrder.incompleteNote, 'Check stock');
    assert.equal(liveOrder.items.length, 1);
    assert.equal(liveOrder.items[0].lineTotalPkr, 2200);
    assert.equal(resolveTableState(liveTable, [liveOrder]).visualStatus, 'occupied');
    assert.equal(resolveTableState(liveTable, [liveOrder]).activeOrder?.id, 'ord_live_99');

    const unlinkedTable = {...liveTable, activeOrderId: undefined};
    assert.equal(resolveTableState(unlinkedTable, [liveOrder]).activeOrder?.id, 'ord_live_99');
  });
});
