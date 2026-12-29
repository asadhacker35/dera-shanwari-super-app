import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {canViewOwnerSales, computeOwnerDashboard} from '../../src/lib/ownerDashboard.ts';
import {
  canPrintBillRevision,
  pushCartHistory,
  readCounterRushMode,
  undoCart,
} from '../../src/lib/counterRushMode.ts';
import type {OrderRecord} from '../../src/types.ts';

const now = new Date('2026-12-27T10:00:00.000Z'); // 15:00 PKT
function order(partial: Record<string, unknown>): OrderRecord {
  return {
    id: 'o1',
    orderNumber: '1',
    channel: 'pos_walkin',
    orderType: 'dine_in',
    status: 'completed',
    items: [],
    subtotalPkr: 0,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 0,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'paid',
    createdAt: '2026-12-27T09:00:00.000Z',
    updatedAt: '2026-12-27T09:00:00.000Z',
    ...partial,
  } as OrderRecord;
}

describe('Team O Owner Dashboard asal data', () => {
  const orders = [
    order({
      id: 'today',
      orderNumber: '10',
      totalPkr: 1000,
      paidPkr: 1000,
      customerPhone: '03001234567',
      items: [{lineId: 'a', itemId: 'karahi', name: 'Chicken Karahi', quantity: 2, unitPricePkr: 500, lineTotalPkr: 1000}],
      paymentLedger: [{id: 'p1', amountPkr: 1000, method: 'Cash', createdAt: '2026-12-27T09:00:00.000Z'}],
    }),
    order({
      id: 'yesterday',
      orderNumber: '9',
      totalPkr: 500,
      paidPkr: 500,
      customerPhone: '03001234567',
      createdAt: '2026-12-26T09:00:00.000Z',
      updatedAt: '2026-12-26T09:00:00.000Z',
      paymentLedger: [{id: 'p0', amountPkr: 500, method: 'Cash', createdAt: '2026-12-26T09:00:00.000Z'}],
    }),
    order({
      id: 'late',
      orderNumber: '11',
      status: 'preparing',
      paymentStatus: 'unpaid',
      totalPkr: 300,
      preparationTargetMinutes: 10,
      createdAt: '2026-12-27T09:20:00.000Z',
      updatedAt: '2026-12-27T09:20:00.000Z',
    }),
    order({id: 'cancelled', orderNumber: '12', status: 'cancelled', totalPkr: 9999, paidPkr: 9999}),
  ];
  const summary = computeOwnerDashboard({
    orders,
    expenses: [{id: 'e1', category: 'x', title: 'Gas', amountPkr: 200, paymentSource: 'cash', dateKey: '2026-12-27', createdAt: '2026-12-27T08:00:00.000Z'}],
    inventoryItems: [
      {id: 'i1', name: 'Chicken', category: 'meat', unit: 'kg', currentStock: 2, minThreshold: 5, costPerUnitPkr: 0, updatedAt: ''},
      {id: 'i2', name: 'Rice', category: 'dry', unit: 'kg', currentStock: 50, minThreshold: 5, costPerUnitPkr: 0, updatedAt: ''},
    ],
    attendance: [
      {id: 'a1', staffId: 's1', staffName: 'A', dateKey: '2026-12-27', status: 'present'},
      {id: 'a2', staffId: 's2', staffName: 'B', dateKey: '2026-12-27', status: 'late'},
    ],
    riderAssignments: [
      {
        id: 'r1', orderId: 'today', orderNumber: '10', riderId: 'rd1', riderName: 'Rider One',
        riderPhone: '0300', customerPhone: '0301', deliveryAddress: 'Seeray', totalPkr: 1000,
        status: 'delivered', assignedAt: '2026-12-27T08:00:00.000Z',
        deliveredAt: '2026-12-27T09:30:00.000Z', cashHandoverStatus: 'with_rider', collectedCashPkr: 1000,
      },
    ] as never,
    now,
  });

  it('aaj sale, kal muqabla, kharcha, cancelled bahir', () => {
    assert.equal(summary.todaySalePkr, 1000);
    assert.equal(summary.yesterdaySalePkr, 500);
    assert.equal(summary.changeVsYesterdayPct, 100);
    assert.equal(summary.todayExpensesPkr, 200);
    assert.equal(summary.saleMinusExpensesPkr, 800);
  });

  it('ghanta war sale PKT, top dish, late, repeat customer', () => {
    assert.deepEqual(summary.hourly, [{hourPkt: 14, collectedPkr: 1000, orders: 1}]);
    assert.equal(summary.topDishes[0].name, 'Chicken Karahi');
    assert.equal(summary.topDishes[0].quantity, 2);
    assert.equal(summary.lateOrders.length, 1);
    assert.equal(summary.lateOrders[0].lateByMinutes, 30);
    assert.equal(summary.repeatCustomersToday, 1);
  });

  it('rider kaam, kam inventory, hazri', () => {
    assert.equal(summary.riderWork[0].deliveredToday, 1);
    assert.equal(summary.riderWork[0].codHeldPkr, 1000);
    assert.deepEqual(summary.lowInventory.map((i) => i.name), ['Chicken']);
    assert.equal(summary.attendanceToday.present, 1);
    assert.equal(summary.attendanceToday.late, 1);
  });

  it('data na ho to farzi number nahi, hasData band', () => {
    const empty = computeOwnerDashboard({orders: [], now});
    assert.equal(empty.changeVsYesterdayPct, null);
    assert.equal(empty.inventoryHasData, false);
    assert.equal(empty.attendanceHasData, false);
    assert.equal(empty.lateHasTargetData, false);
    assert.deepEqual(empty.hourly, []);
  });

  it('sari sale sirf Owner/Admin ko, Counter Waiter ko nahi', () => {
    assert.equal(canViewOwnerSales({isOwner: true}), true);
    assert.equal(canViewOwnerSales({role: 'admin'}), true);
    assert.equal(canViewOwnerSales({role: 'counter'}), false);
    assert.equal(canViewOwnerSales({role: 'waiter'}), false);
    assert.equal(canViewOwnerSales({role: 'rider'}), false);
    assert.equal(canViewOwnerSales({}), false);
  });

  it('Dashboard par Owner section, PDF aik tap, No data likha hai', () => {
    const dash = readFileSync(new URL('../../src/components/DashboardView.tsx', import.meta.url), 'utf8');
    assert.match(dash, /data-testid="owner-dashboard"/);
    assert.match(dash, /showOwnerSales &&/);
    assert.match(dash, /data-testid="owner-pdf-report"/);
    assert.match(dash, /No data \/ ڈیٹا نہیں ہے/);
    assert.match(dash, /generateOperationsPdfReport\(\{/);
  });
});

describe('Team O Counter rush, undo, revised bill', () => {
  it('rush choice yaad rehti hai', () => {
    assert.equal(readCounterRushMode({getItem: () => '1'}), true);
    assert.equal(readCounterRushMode({getItem: () => '0'}), false);
    assert.equal(readCounterRushMode(null), false);
  });

  it('ghalti wapas purana cart deta hai, khaali par null', () => {
    const line = {lineId: 'a', itemId: 'a', name: 'Karahi', quantity: 1, unitPricePkr: 500, lineTotalPkr: 500} as never;
    const history = pushCartHistory([], []);
    const history2 = pushCartHistory(history, [line]);
    assert.equal(undoCart(history2)?.cart.length, 1);
    assert.equal(undoCart([]), null);
    // dohra snapshot nahi banta
    assert.equal(pushCartHistory(history2, [line]).length, history2.length);
  });

  it('bill dobara sirf revised, wahi revision band', () => {
    assert.equal(canPrintBillRevision({orderRevision: 1}).allowed, true);
    assert.deepEqual(canPrintBillRevision({orderRevision: 2, customerPrintedRevision: 1}), {
      allowed: true, revised: true, reason: 'revised',
    });
    assert.equal(canPrintBillRevision({orderRevision: 1, customerPrintedRevision: 1}).allowed, false);
  });

  it('Counter par rush toggle aur Undo bare button hain', () => {
    const counter = readFileSync(new URL('../../src/components/CounterApp.tsx', import.meta.url), 'utf8');
    assert.match(counter, /data-testid="counter-rush-toggle"/);
    assert.match(counter, /data-testid="counter-undo-cart"/);
    assert.match(counter, /min-h-\[52px\]/);
    assert.match(counter, /Rush Mode \/ رش موڈ/);
  });
});
