import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeMoneyDrawerBreakdown,
  filterCustomSalesByDate,
  resolveEffectiveOpeningCashPkr,
  sumCustomSales,
  validateCustomSaleInput,
  validateOpeningCashInput,
} from '../../src/lib/cashDrawerCalculations';
import type {CashSession, CustomSaleRecord, ExpenseRecord, OrderRecord} from '../../src/types';

function makeOrder(partial: Partial<OrderRecord>): OrderRecord {
  return {
    id: partial.id || `ord_${Math.random()}`,
    orderNumber: partial.orderNumber || 'DS-1',
    channel: partial.channel || 'pos_walkin',
    orderType: partial.orderType || 'dine_in',
    status: partial.status || 'completed',
    items: [],
    subtotalPkr: partial.totalPkr ?? 1000,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: partial.totalPkr ?? 1000,
    paidPkr: partial.paidPkr ?? partial.totalPkr ?? 1000,
    paymentMethod: partial.paymentMethod || 'Cash',
    paymentStatus: partial.paymentStatus || 'paid',
    createdAt: partial.createdAt || '2026-12-24T08:00:00.000Z',
    updatedAt: partial.updatedAt || '2026-12-24T08:05:00.000Z',
    ...partial,
  };
}

function makeCustomSale(partial: Partial<CustomSaleRecord>): CustomSaleRecord {
  return {
    id: partial.id || `csale_${Math.random()}`,
    title: partial.title || 'Manual Sale',
    amountPkr: partial.amountPkr ?? 1000,
    paymentMethod: partial.paymentMethod || 'Cash',
    category: partial.category || 'Manual Sale',
    dateKey: partial.dateKey || '2026-12-24',
    createdAt: partial.createdAt || '2026-12-24T07:00:00.000Z',
    ...partial,
  };
}

function makeExpense(partial: Partial<ExpenseRecord>): ExpenseRecord {
  return {
    id: partial.id || `exp_${Math.random()}`,
    category: partial.category || 'Ingredients / Bazaar',
    title: partial.title || 'Gas',
    amountPkr: partial.amountPkr ?? 500,
    paymentSource: partial.paymentSource || 'Cash Drawer',
    dateKey: partial.dateKey || '2026-12-24',
    createdAt: partial.createdAt || '2026-12-24T09:00:00.000Z',
    ...partial,
  };
}

test('validateCustomSaleInput accepts valid custom sales and rejects empty/zero/negative values', () => {
  assert.equal(
    validateCustomSaleInput({title: '  ', amount: 500, paymentMethod: 'Cash', category: 'Manual Sale'}).ok,
    false,
  );
  assert.equal(
    validateCustomSaleInput({title: 'Opening Sale', amount: 0, paymentMethod: 'Cash', category: 'Manual Sale'}).ok,
    false,
  );
  assert.equal(
    validateCustomSaleInput({title: 'Opening Sale', amount: -250, paymentMethod: 'Cash', category: 'Manual Sale'}).ok,
    false,
  );
  const okRes = validateCustomSaleInput(
    {
      title: 'Morning Walk-in Bulk Sale',
      amount: '4500.6',
      paymentMethod: 'EasyPaisa',
      category: 'Opening Balance / Day Start',
      dateKey: '2026-12-24',
      notes: '  Paid at opening  ',
    },
    '2026-12-24',
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.sanitized?.amountPkr, 4501);
  assert.equal(okRes.sanitized?.paymentMethod, 'EasyPaisa');
  assert.equal(okRes.sanitized?.notes, 'Paid at opening');
});

test('validateOpeningCashInput allows 0 and positive numbers, rejects blank/negative', () => {
  assert.equal(validateOpeningCashInput('').ok, false);
  assert.equal(validateOpeningCashInput(-10).ok, false);
  assert.deepEqual(validateOpeningCashInput('0'), {ok: true, amountPkr: 0});
  assert.deepEqual(validateOpeningCashInput('15000.4'), {ok: true, amountPkr: 15000});
});

test('resolveEffectiveOpeningCashPkr prefers open cash session over settings fallback', () => {
  const closedSession: CashSession = {
    id: 'c1',
    openedBy: 'owner@test.com',
    openingBalancePkr: 3000,
    cashInPkr: 0,
    cashOutPkr: 0,
    status: 'closed',
    openedAt: '2026-12-23T06:00:00.000Z',
  };
  const openSession: CashSession = {
    id: 'c2',
    openedBy: 'owner@test.com',
    openingBalancePkr: 12000,
    cashInPkr: 0,
    cashOutPkr: 0,
    status: 'open',
    openedAt: '2026-12-24T06:00:00.000Z',
  };

  assert.equal(resolveEffectiveOpeningCashPkr({openingCashPkr: 5000}, [closedSession]), 5000);
  assert.equal(resolveEffectiveOpeningCashPkr({openingCashPkr: 5000}, [closedSession, openSession]), 12000);
});

test('computeMoneyDrawerBreakdown accurately combines opening cash, orders, custom sales, and expenses', () => {
  const dateKey = '2026-12-24';
  const orders: OrderRecord[] = [
    makeOrder({id: 'o1', totalPkr: 3000, paidPkr: 3000, paymentMethod: 'Cash', paymentStatus: 'paid'}),
    makeOrder({id: 'o2', totalPkr: 2000, paidPkr: 2000, paymentMethod: 'JazzCash', paymentStatus: 'paid'}),
    // Cancelled order must be excluded
    makeOrder({id: 'o3', totalPkr: 9999, paidPkr: 9999, status: 'cancelled', paymentMethod: 'Cash'}),
    // Unpaid order must not inflate drawer cash
    makeOrder({id: 'o4', totalPkr: 1500, paidPkr: 0, paymentMethod: 'Cash', paymentStatus: 'unpaid'}),
    // Different PKT day order must be excluded (2026-12-23 18:00Z = 2026-12-23 23:00 PKT)
    makeOrder({id: 'o5', totalPkr: 4000, paidPkr: 4000, createdAt: '2026-12-23T18:00:00.000Z'}),
  ];

  const customSales: CustomSaleRecord[] = [
    makeCustomSale({id: 'cs1', amountPkr: 5000, paymentMethod: 'Cash', dateKey}),
    makeCustomSale({id: 'cs2', amountPkr: 1500, paymentMethod: 'EasyPaisa', dateKey}),
    makeCustomSale({id: 'cs3', amountPkr: 7000, paymentMethod: 'Cash', dateKey: '2026-12-23'}),
  ];

  const expenses: ExpenseRecord[] = [
    makeExpense({id: 'e1', amountPkr: 1200, paymentSource: 'Cash Drawer', dateKey}),
    // Owner wallet expense must NOT deduct from Cash Drawer
    makeExpense({id: 'e2', amountPkr: 800, paymentSource: 'Owner Wallet', dateKey}),
    makeExpense({id: 'e3', amountPkr: 500, paymentSource: 'Cash Drawer', dateKey: '2026-12-23'}),
  ];

  const res = computeMoneyDrawerBreakdown({
    dateKey,
    orders,
    customSales,
    expenses,
    openingCashPkr: 10000,
  });

  assert.equal(res.openingCashPkr, 10000);
  assert.equal(res.orderCashSalesPkr, 3000);
  assert.equal(res.orderDigitalSalesPkr, 2000);
  assert.equal(res.orderTotalSalesPkr, 5000);
  assert.equal(res.customCashSalesPkr, 5000);
  assert.equal(res.customDigitalSalesPkr, 1500);
  assert.equal(res.customTotalSalesPkr, 6500);
  assert.equal(res.customSalesCount, 2);
  assert.equal(res.totalSalesPkr, 11500);
  assert.equal(res.drawerExpensesPkr, 1200);
  assert.equal(res.totalExpensesPkr, 2000);
  // Opening (10000) + Cash Orders (3000) + Cash Custom (5000) - Drawer Exp (1200) = 16800
  assert.equal(res.cashInDrawerPkr, 16800);
  // Total Money (Drawer 16800 + Digital Orders 2000 + Digital Custom 1500 = 20300)
  assert.equal(res.totalMoneyAllPkr, 20300);
});

test('filterCustomSalesByDate and sumCustomSales split cash vs digital cleanly', () => {
  const list: CustomSaleRecord[] = [
    makeCustomSale({id: 'a', amountPkr: 1000, paymentMethod: 'Cash', dateKey: '2026-12-24', createdAt: '2026-12-24T05:00:00Z'}),
    makeCustomSale({id: 'b', amountPkr: 2500, paymentMethod: 'Card / Bank', dateKey: '2026-12-24', createdAt: '2026-12-24T08:00:00Z'}),
    makeCustomSale({id: 'c', amountPkr: 900, paymentMethod: 'Cash', dateKey: '2026-12-22', createdAt: '2026-12-22T08:00:00Z'}),
  ];
  const filtered = filterCustomSalesByDate(list, '2026-12-24');
  assert.deepEqual(filtered.map((s) => s.id), ['b', 'a']);
  assert.deepEqual(sumCustomSales(filtered), {
    cashPkr: 1000,
    digitalPkr: 2500,
    totalPkr: 3500,
    count: 2,
  });
});

test('firestore.rules restricts /customSales strictly to isAdmin() reads/writes and isOwner() deletes', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(
    rules,
    /match \/customSales\/\{saleId\}\s*\{\s*allow get, list: if isAdmin\(\);\s*allow create, update: if isAdmin\(\);\s*allow delete: if isOwner\(\);\s*\}/,
  );
});
