import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  filterOrdersForRole,
  hasSalesHistoryAccess,
  mergePaymentLedgerIdempotent,
  sanitizeOrderForRole,
} from '../../server.ts';

// Backend Permission Developer, 27 Dec 2026. Zahid sakht hukum asal code test:
// Counter/Waiter/Kitchen/Manager ko completed order aur payment record nahi,
// Admin ko poora record. Ye server.ts ke asal filter function chalata hai.

type Access = Parameters<typeof filterOrdersForRole>[0];

function access(partial: Partial<Access>): Access {
  return {
    uid: 'uid_test',
    email: 'staff@example.com',
    isSuperAdmin: false,
    isAdminOrManager: false,
    isOperationalStaff: false,
    isWaiterOnly: false,
    isRiderOnly: false,
    isCustomerOnly: false,
    roles: [],
    waiterName: '',
    ...partial,
  };
}

const completedOrder = {
  id: 'ord_completed',
  orderType: 'dine_in',
  status: 'completed',
  serverName: 'Ali Waiter',
  totalPkr: 5000,
  paidPkr: 5000,
  paymentLedger: [{amountPkr: 5000, method: 'Cash'}],
  transactionId: 'TXN123',
};
const runningTableOrder = {
  id: 'ord_running',
  orderType: 'dine_in',
  status: 'preparing',
  serverName: 'Ali Waiter',
  totalPkr: 2400,
  paidPkr: 0,
  paymentLedger: [{amountPkr: 1000, method: 'Cash'}],
  transactionId: 'TXN999',
};
const otherWaiterOrder = {
  id: 'ord_other_waiter',
  orderType: 'dine_in',
  status: 'preparing',
  serverName: 'Bilal Waiter',
  totalPkr: 1800,
  paidPkr: 0,
};
const dispatchedOrder = {
  id: 'ord_dispatched',
  orderType: 'delivery',
  status: 'dispatched',
  totalPkr: 1500,
  paidPkr: 0,
  customerPhone: '03001234567',
};
const allOrders = [completedOrder, runningTableOrder, otherWaiterOrder, dispatchedOrder];

test('Admin ko completed order aur payment record poora milta hai', () => {
  const admin = access({isSuperAdmin: true, roles: ['super_admin']});
  assert.equal(hasSalesHistoryAccess(admin), true);
  const rows = filterOrdersForRole(admin, allOrders);
  assert.equal(rows.length, 4);
  assert.equal((rows[0].paymentLedger as unknown[])?.length, 1);
  assert.equal(sanitizeOrderForRole(admin, completedOrder)?.transactionId, 'TXN123');
});

test('Counter ko completed nahi, chal raha order payment history ke baghair', () => {
  const counter = access({isOperationalStaff: true, roles: ['counter']});
  assert.equal(hasSalesHistoryAccess(counter), false);
  const rows = filterOrdersForRole(counter, allOrders);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['ord_running', 'ord_other_waiter', 'ord_dispatched'],
  );
  const running = rows.find((r) => r.id === 'ord_running');
  assert.equal(running?.totalPkr, 2400);
  assert.equal('paymentLedger' in (running || {}), false);
  assert.equal('transactionId' in (running || {}), false);
  assert.equal(sanitizeOrderForRole(counter, completedOrder), null);
});

test('Manager aur Accountant bhi Admin nahi, history band', () => {
  for (const role of ['manager', 'cashier', 'accountant']) {
    const staff = access({isOperationalStaff: role !== 'accountant', roles: [role]});
    assert.equal(hasSalesHistoryAccess(staff), false, role);
    assert.equal(sanitizeOrderForRole(staff, completedOrder), null, role);
  }
});

test('Waiter sirf apni table ka chal raha order, completed aur doosri table band', () => {
  const waiter = access({isWaiterOnly: true, roles: ['waiter'], waiterName: 'Ali Waiter'});
  const rows = filterOrdersForRole(waiter, allOrders);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['ord_running'],
  );
  assert.equal(sanitizeOrderForRole(waiter, completedOrder), null);
  assert.equal(sanitizeOrderForRole(waiter, otherWaiterOrder), null);
});

test('Kitchen sirf chal raha ticket, paisa aur customer phone nahi', () => {
  const kitchen = access({isOperationalStaff: true, roles: ['kitchen']});
  const rows = filterOrdersForRole(kitchen, allOrders);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['ord_running', 'ord_other_waiter'],
  );
  assert.equal('totalPkr' in rows[0], false);
  assert.equal(sanitizeOrderForRole(kitchen, completedOrder), null);
  assert.equal(sanitizeOrderForRole(kitchen, dispatchedOrder), null);
});

test('Rider ko orders endpoint se kuch nahi', () => {
  const rider = access({isRiderOnly: true, roles: ['rider']});
  assert.deepEqual(filterOrdersForRole(rider, allOrders), []);
});

test('Firestore rules aur migration 0010 mein bandish likhi hai', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.match(rules, /canReadRunningOrder\(resource\.data\)/);
  assert.match(rules, /match \/khataTransactions\/\{txId\} \{\s+allow get, list: if isAdmin\(\);/);
  assert.match(rules, /match \/cashSessions\/\{sessionId\} \{\s+allow get, list: if isAdmin\(\);/);
  const sql = fs.readFileSync(
    path.join(root, 'supabase', 'migrations', '0010_sales_history_admin_only.sql'),
    'utf8',
  );
  assert.match(sql, /payments_financial_select[\s\S]*is_admin_history/);
  assert.match(sql, /completed, cancelled, delivered/);
  assert.doesNotMatch(sql, /DROP TABLE|DELETE FROM|TRUNCATE/i);
});

test('Offline sync duplicate: wahi payment entry dobara sync ho to paisa do dafa nahi', () => {
  const entry = {id: 'pay_offline_1', idempotencyKey: 'pay_offline_1', amountPkr: 2400, method: 'Cash'};
  const first = mergePaymentLedgerIdempotent([], [entry]);
  assert.equal(first.added.length, 1);
  assert.equal(first.merged.length, 1);
  const retry = mergePaymentLedgerIdempotent(first.merged, [entry]);
  assert.equal(retry.added.length, 0);
  assert.equal(retry.merged.length, 1);
  const second = mergePaymentLedgerIdempotent(retry.merged, [
    {id: 'pay_offline_2', amountPkr: 500, method: 'Cash'},
  ]);
  assert.equal(second.added.length, 1);
  assert.equal(second.merged.length, 2);
});

test('Delivered COD baqi Counter ko chal raha hisaab, paid delivered sirf Admin', () => {
  const counter = access({isOperationalStaff: true, roles: ['counter']});
  const codDue = {
    id: 'ord_cod_due',
    orderType: 'delivery',
    status: 'delivered',
    totalPkr: 1500,
    paidPkr: 0,
    remainingBalancePkr: 1500,
    paymentStatus: 'unpaid',
  };
  assert.equal(sanitizeOrderForRole(counter, codDue)?.id, 'ord_cod_due');
  assert.equal(
    sanitizeOrderForRole(counter, {...codDue, paidPkr: 1500, remainingBalancePkr: 0, paymentStatus: 'paid'}),
    null,
  );
  const waiter = access({isWaiterOnly: true, roles: ['waiter'], waiterName: 'Ali Waiter'});
  assert.equal(sanitizeOrderForRole(waiter, codDue), null);
});
