import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {buildSafeRiderAssignmentPushPayload} from '../../src/lib/orderStateMachine.ts';
import {buildRiderAssignmentNotification} from '../../src/lib/lifecycleNotifications.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const RULE_FILES = ['firestore.rules', 'firestore.rules.proposed'];

function block(rules: string, start: string, end: string): string {
  const a = rules.indexOf(start);
  const b = rules.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `block ${start}`);
  return rules.slice(a, b);
}

for (const file of RULE_FILES) {
  test(`K3 ${file}: inventory/stock sirf Admin, Counter band`, () => {
    const rules = read(file);
    const inv = block(rules, 'match /inventoryItems/', 'match /suppliers/');
    assert.match(inv, /match \/inventoryItems\/\{itemId\} \{\s+allow get, list: if isAdmin\(\);/);
    assert.match(inv, /match \/stockMovements\/\{movId\} \{\s+allow get, list: if isAdmin\(\);/);
    assert.equal(inv.includes('isCounter()'), false);
  });

  test(`K3 ${file}: menuRecipes sirf Admin, Counter/Waiter baqi settings`, () => {
    const rules = read(file);
    const rs = block(rules, 'match /restaurantSettings/', 'match /menuCategories/');
    assert.match(rs, /docId != 'menuRecipes'/);
    assert.match(rs, /allow list: if isAdmin\(\);/);
  });

  test(`K3 ${file}: Waiter apni table, table/total tamper band`, () => {
    const rules = read(file);
    assert.match(rules, /function isOwnWaiterTableOrder\(data\)/);
    assert.match(rules, /data\.serverName == waiterOwnName\(\)/);
    assert.match(rules, /function waiterOrderUpdateSane\(\)/);
    // total kam nahi, izafa subtotal izafe ke barabar, items sirf barhenge
    assert.match(rules, /request\.resource\.data\.totalPkr >= resource\.data\.totalPkr/);
    assert.match(
      rules,
      /request\.resource\.data\.totalPkr - resource\.data\.totalPkr\s+== request\.resource\.data\.subtotalPkr - resource\.data\.subtotalPkr/,
    );
    const waiterBranch = block(rules, 'isOwnWaiterTableOrder(resource.data)', 'isRider()');
    for (const banned of ['tableId', 'tableLabel', 'serverName', 'paymentStatus', 'paidPkr', 'discountPkr']) {
      assert.equal(waiterBranch.includes(`'${banned}'`), false, `waiter ${banned} band`);
    }
  });

  test(`K3 ${file}: Counter update field had, pehchan/history band, Kitchen tang`, () => {
    const rules = read(file);
    const upd = block(rules, 'allow update: if isAdmin()', 'allow delete: if isOwner();');
    assert.match(upd, /isOperationalRole\(\)\s+&& isActiveOrderData\(resource\.data\)/);
    assert.match(upd, /orderMoneyFieldsSane\(request\.resource\.data\)/);
    const counterBranch = block(upd, 'isOperationalRole()', 'isKitchenRole()');
    for (const banned of ['orderNumber', 'customerUid', 'createdAt', 'createdByUid', 'qrVerifiedTable', 'deletedAt', 'channel', 'orderType']) {
      assert.equal(counterBranch.includes(`'${banned}'`), false, `counter ${banned} band`);
    }
    assert.match(upd, /isKitchenRole\(\)\s+&& isKitchenTicketData\(resource\.data\)/);
    assert.equal(upd.includes('allow update: if isCounter()'), false);
  });
}

test('K3 rider push: partial paid par baqi paisa, total nahi', () => {
  const push = buildSafeRiderAssignmentPushPayload({
    order: {
      id: 'o1',
      orderNumber: 'DS-1',
      totalPkr: 3200,
      paidPkr: 1200,
      remainingBalancePkr: 2000,
      orderType: 'delivery',
      paymentMethod: 'Cash on Delivery',
      paymentStatus: 'partial',
      customerName: 'Ali',
      deliveryAddress: 'Model Town',
      items: [{name: 'Karahi', quantity: 1}],
    },
    assignmentId: 'a1',
    riderId: 'r1',
    eventId: 'e1',
  });
  assert.ok(push.body.includes('COD Rs 2,000'), push.body);
  assert.equal(push.body.includes('3,200'), false);
});

test('K3 rider push: remaining na ho to total minus paid, paid par cash band', () => {
  const base = {
    id: 'o2',
    orderNumber: 'DS-2',
    totalPkr: 3200,
    paidPkr: 3200,
    orderType: 'delivery' as const,
    paymentMethod: 'Cash on Delivery',
    customerName: 'Ali',
    deliveryAddress: 'Model Town',
    items: [{name: 'Karahi', quantity: 1}],
  };
  const due = buildSafeRiderAssignmentPushPayload({
    order: {...base, paidPkr: 700, paymentStatus: 'partial'},
    assignmentId: 'a2',
    riderId: 'r1',
    eventId: 'e2',
  });
  assert.ok(due.body.includes('COD Rs 2,500'), due.body);
  const paid = buildSafeRiderAssignmentPushPayload({
    order: {...base, paymentStatus: 'paid'},
    assignmentId: 'a3',
    riderId: 'r1',
    eventId: 'e3',
  });
  assert.ok(paid.body.includes('do not collect cash'), paid.body);
  assert.equal(paid.body.includes('COD Rs'), false);
});

test('K3 lifecycle rider notification: codDue baqi paisa', () => {
  const alert = buildRiderAssignmentNotification({
    id: 'a4',
    orderId: 'o4',
    orderNumber: 'DS-4',
    customerName: 'Ali',
    deliveryAddress: 'Model Town',
    itemsSummary: '1x Karahi',
    paymentStatus: 'partial',
    totalPkr: 3200,
    codDuePkr: 900,
    remainingBalancePkr: 900,
    paidPkr: 2300,
  });
  assert.ok(alert.body.includes('COD Rs 900'), alert.body);
  assert.equal(alert.body.includes('3,200'), false);
});

test('K3 AdminDataContext paymentLine codDue se, Rider AI history Roman nahi', () => {
  const adc = read('src/context/AdminDataContext.tsx');
  assert.match(adc, /COD Rs \$\{Math\.max\(0, Math\.round\(Number\(assignmentPayload\.codDuePkr\)/);
  const rider = read('src/components/RiderApp.tsx');
  assert.equal(rider.includes('Delivery history sirf Admin mein hai'), false);
  assert.ok(rider.includes('Delivery history is only in Admin, Active Deliveries opened'));
  assert.ok(rider.includes('ڈیلیوری کی تاریخ صرف ایڈمن میں ہے'));
});
