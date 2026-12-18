import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computeDepartmentSalesBreakdown,
  computeStationLiveQueues,
  computeTandoorMetrics,
} from '../src/lib/reports';
import {
  FOOD_DEPARTMENTS,
  getSelectableDishOptions,
  type OrderRecord,
} from '../src/types';

test('Half vs Full normalization exposes Full alongside Half even when only Half is stored', () => {
  const karahi = {
    pricePkr: 2400,
    variants: [{id: 'v_half', name: 'Half', priceDeltaPkr: -1100, pricePkr: 1300}],
  };
  const options = getSelectableDishOptions(karahi);
  assert.equal(options.length, 2);
  assert.equal(options[0].label, 'Full');
  assert.equal(options[0].pricePkr, 2400);
  assert.ok(options[0].variant && options[0].variant.name === 'Full');
  assert.equal(options[1].label, 'Half');
  assert.equal(options[1].pricePkr, 1300);
});

test('Half vs Full normalization never suppresses Full when Half has 0 delta', () => {
  const karahiSamePrice = {
    pricePkr: 1800,
    variants: [{id: 'v_half', name: 'Half', priceDeltaPkr: 0}],
  };
  const options = getSelectableDishOptions(karahiSamePrice);
  assert.equal(options.length, 2);
  assert.equal(options[0].label, 'Full');
  assert.equal(options[1].label, 'Half');
});

test('Single partial variant (e.g. Kheer Special Medium) preserves Regular base option', () => {
  const kheer = {
    pricePkr: 300,
    variants: [{id: 'v_med', name: 'Medium', priceDeltaPkr: 300, pricePkr: 600}],
  };
  const options = getSelectableDishOptions(kheer);
  assert.equal(options.length, 2);
  assert.equal(options[0].label, 'Regular');
  assert.equal(options[0].pricePkr, 300);
  assert.equal(options[1].label, 'Medium');
  assert.equal(options[1].pricePkr, 600);
});

test('Explicit Half + Full variants order Full first so Half is never silently pre-forced', () => {
  const dish = {
    pricePkr: 2200,
    variants: [
      {id: 'half', name: 'Half', priceDeltaPkr: -1000, pricePkr: 1200},
      {id: 'full', name: 'Full', priceDeltaPkr: 0, pricePkr: 2200},
    ],
  };
  const options = getSelectableDishOptions(dish);
  assert.equal(options.length, 2);
  assert.equal(options[0].label, 'Full');
  assert.equal(options[0].pricePkr, 2200);
  assert.equal(options[1].label, 'Half');
  assert.equal(options[1].pricePkr, 1200);
});

test('Four mandatory food sections use Bar Food (not Barbecue) and route Website/Counter/Waiter orders automatically', () => {
  assert.ok(FOOD_DEPARTMENTS.includes('Pakistani Food'));
  assert.ok(FOOD_DEPARTMENTS.includes('Fast Food'));
  assert.ok(FOOD_DEPARTMENTS.includes('Bar Food'));
  assert.ok(FOOD_DEPARTMENTS.includes('Tandoor'));
  assert.ok(!(FOOD_DEPARTMENTS as readonly string[]).includes('Barbecue'));

  const orders: OrderRecord[] = [
    {
      id: 'ord_web_1',
      orderNumber: 'DS-101',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'pending',
      items: [
        {lineId: '1', itemId: 'i1', name: 'Chicken Karahi (Full)', unitPricePkr: 2200, quantity: 1, lineTotalPkr: 2200},
        {lineId: '2', itemId: 'i2', name: 'Garlic Naan', unitPricePkr: 80, quantity: 4, lineTotalPkr: 320},
      ],
      subtotalPkr: 2520,
      discountPkr: 0,
      taxPkr: 0,
      extraChargesPkr: 0,
      deliveryFeePkr: 150,
      totalPkr: 2670,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      createdAt: '2026-12-16T10:00:00.000Z',
      updatedAt: '2026-12-16T10:00:00.000Z',
    },
    {
      id: 'ord_cnt_2',
      orderNumber: 'DS-102',
      channel: 'counter_app',
      orderType: 'takeaway',
      status: 'preparing',
      items: [
        {lineId: '3', itemId: 'i3', name: 'Zinger Burger', unitPricePkr: 450, quantity: 2, lineTotalPkr: 900},
        {lineId: '4', itemId: 'i4', name: 'Cold Drink (1.5 Liter)', unitPricePkr: 220, quantity: 1, lineTotalPkr: 220},
      ],
      subtotalPkr: 1120,
      discountPkr: 0,
      taxPkr: 0,
      extraChargesPkr: 0,
      deliveryFeePkr: 0,
      totalPkr: 1120,
      paidPkr: 1120,
      paymentMethod: 'Cash',
      paymentStatus: 'paid',
      createdAt: '2026-12-16T10:15:00.000Z',
      updatedAt: '2026-12-16T10:15:00.000Z',
    },
    {
      id: 'ord_wtr_3',
      orderNumber: 'DS-103',
      channel: 'waiter_app',
      orderType: 'dine_in',
      tableLabel: 'Table 3',
      status: 'accepted',
      items: [
        {lineId: '5', itemId: 'i5', name: 'Sada Roti', unitPricePkr: 30, quantity: 6, lineTotalPkr: 180},
      ],
      subtotalPkr: 180,
      discountPkr: 0,
      taxPkr: 0,
      extraChargesPkr: 0,
      deliveryFeePkr: 0,
      totalPkr: 180,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      createdAt: '2026-12-16T10:20:00.000Z',
      updatedAt: '2026-12-16T10:20:00.000Z',
    },
  ];

  const breakdown = computeDepartmentSalesBreakdown(orders);
  const byDept = new Map(breakdown.map((d) => [d.department, d]));
  assert.equal(byDept.get('Pakistani Food')?.totalSalesPkr, 2200);
  assert.equal(byDept.get('Fast Food')?.totalSalesPkr, 900);
  assert.equal(byDept.get('Bar Food')?.totalSalesPkr, 220);
  assert.equal(byDept.get('Tandoor')?.totalSalesPkr, 500);

  const queues = computeStationLiveQueues(orders);
  assert.equal(queues['Pakistani Food'].length, 1);
  assert.equal(queues['Pakistani Food'][0].source, 'Customer Website');
  assert.equal(queues['Fast Food'].length, 1);
  assert.equal(queues['Fast Food'][0].source, 'Counter POS');
  assert.equal(queues['Bar Food'].length, 1);
  assert.equal(queues['Tandoor'].length, 2);

  const tandoor = computeTandoorMetrics(orders, [], 110);
  assert.equal(tandoor.totalPieces, 10);
  assert.equal(tandoor.naanCount, 4);
  assert.equal(tandoor.rotiCount, 6);
  assert.equal(tandoor.totalSalesPkr, 500);
  assert.equal(tandoor.avgRatePkr, 50);
  assert.equal(tandoor.estimatedFlourKg, 1.1);
  assert.equal(tandoor.activeQueue.length, 2);
});

test('Delete Account exists in Customer, Counter, Waiter, Rider apps and is strictly absent from Admin', () => {
  const root = process.cwd();
  const customerSrc = fs.readFileSync(path.join(root, 'src/components/CustomerApp.tsx'), 'utf8');
  const counterSrc = fs.readFileSync(path.join(root, 'src/components/CounterApp.tsx'), 'utf8');
  const waiterSrc = fs.readFileSync(path.join(root, 'src/components/WaiterApp.tsx'), 'utf8');
  const riderSrc = fs.readFileSync(path.join(root, 'src/components/RiderApp.tsx'), 'utf8');
  const adminLayoutSrc = fs.readFileSync(path.join(root, 'src/components/AdminLayout.tsx'), 'utf8');
  const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');

  assert.match(customerSrc, /Delete Account &amp; Saved Data/);
  assert.match(customerSrc, /deleteDoc\(doc\(db,\s*'customers',\s*custDocId\)\)/);
  assert.match(customerSrc, /Turn Off &amp; Clear GPS/);

  assert.match(counterSrc, /Delete Counter Account/);
  assert.match(counterSrc, /Admin \/ Owner accounts are protected and cannot be deleted/);

  assert.match(waiterSrc, /Delete Waiter Account/);
  assert.match(waiterSrc, /Admin \/ Owner accounts are protected and cannot be deleted/);

  assert.match(riderSrc, /Delete My Profile/);
  assert.match(riderSrc, /deleteDoc\(doc\(db,\s*'riders',\s*user\.uid\)\)/);

  assert.doesNotMatch(adminLayoutSrc, /Delete Account|Delete Admin/i);
  assert.match(rulesSrc, /existing\(\)\.(?:role|get\('role',\s*''\)) == 'counter'/);
  assert.match(rulesSrc, /!existing\(\)\.roles\.hasAny\(\['owner', 'manager', 'accountant'\]\)/);
});
