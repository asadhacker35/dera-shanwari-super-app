import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canRoleFreeTable,
  canRoleViewAccounting,
  getOperationalStateRank,
  isValidCounterTransition,
  resolveCounterBoardStage,
} from '../../src/lib/orderStateMachine.ts';
import {recomputeOrderTotals} from '../../src/lib/orderFlowHardening.ts';

// QA Developer, 27 Dec 2026. Ordering poori check:
// customer, counter, kitchen, rider/table clear, Admin record, offline band/on.

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const server = read('server.ts');
const customerApp = read('src/components/CustomerApp.tsx');
const counterApp = read('src/components/CounterApp.tsx');
const kitchen = read('src/components/KitchenDisplayView.tsx');
const riderApp = read('src/components/RiderApp.tsx');

test('ordering safar: NEW se COMPLETED tartib sahi, ulta jump band', () => {
  const safar = [
    'NEW',
    'CONFIRMED',
    'PREPARING',
    'READY',
    'ASSIGNED_TO_RIDER',
    'OUT_FOR_DELIVERY',
    'DELIVERED_PENDING_HANDOVER',
    'COMPLETED',
  ] as const;
  for (let i = 0; i < safar.length - 1; i += 1) {
    assert.equal(
      isValidCounterTransition(safar[i], safar[i + 1]),
      true,
      `${safar[i]} se ${safar[i + 1]} band hai`,
    );
    assert.equal(getOperationalStateRank(safar[i]) < getOperationalStateRank(safar[i + 1]), true);
  }
  assert.equal(isValidCounterTransition('COMPLETED', 'PREPARING'), false);
  assert.equal(isValidCounterTransition('CANCELLED', 'NEW'), false);
  assert.equal(isValidCounterTransition('NEW', 'COMPLETED'), false);
});

test('customer order: server catalog price, client Rs 0 ya farzi price nahi chalta', () => {
  const catalog = {
    menuItems: [
      {
        id: 'pizza-1',
        name: 'Chicken Pizza',
        pricePkr: 1200,
        available: true,
        categoryId: 'pizza',
        categoryName: 'Pizza',
      },
    ],
    dailyOffers: [],
  };
  const totals = recomputeOrderTotals({
    orderType: 'delivery',
    items: [{itemId: 'pizza-1', name: 'Chicken Pizza', quantity: 2, unitPricePkr: 1}],
    menuItems: catalog.menuItems,
    dailyOffers: [],
    defaultDeliveryFeePkr: 0,
  }) as unknown as Record<string, unknown>;
  const items = totals.items as Array<Record<string, unknown>>;
  assert.equal(items[0].unitPricePkr, 1200);
  assert.equal(Number(totals.subtotalPkr) >= 2400, true);
  assert.match(server, /app\.post\('\/api\/orders\/create'/);
  assert.match(customerApp, /submitCustomerOrderToServer/);
});

test('counter kitchen rider board: har stage sahi jagah, paisa sirf Admin', () => {
  const base = {
    orderType: 'delivery',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
  } as never;
  assert.equal(resolveCounterBoardStage({...(base as object), status: 'new'} as never), 'new');
  assert.equal(
    resolveCounterBoardStage({...(base as object), status: 'preparing'} as never),
    'preparing',
  );
  assert.equal(resolveCounterBoardStage({...(base as object), status: 'ready'} as never), 'ready');
  assert.match(kitchen, /preparing|ready/i);
  assert.doesNotMatch(kitchen, /Total Sale|totalSales|todayRevenue/);
  assert.doesNotMatch(riderApp, /Total Sale|Daily Sales|totalSales|todayRevenue/);
  assert.equal(canRoleViewAccounting('counter' as never), false);
  assert.equal(canRoleViewAccounting('waiter' as never), false);
});

test('table clear: sirf Counter/Admin family, waiter rider nahi, history Admin paas', () => {
  assert.equal(canRoleFreeTable('waiter' as never), false);
  assert.equal(canRoleFreeTable('rider' as never), false);
  assert.equal(canRoleFreeTable('customer' as never), false);
  assert.match(counterApp, /onSettleTable/);
  assert.match(server, /app\.get\('\/api\/sql\/orders',/);
});

test('Admin record aur offline band/on: sync history aur automatic flush maujood', () => {
  const adminContext = read('src/context/AdminDataContext.tsx');
  assert.match(adminContext, /synced_to_admin/);
  assert.match(adminContext, /addEventListener\('online'/);
  assert.match(adminContext, /flushSyncQueue/);
  assert.match(read('src/lib/offlineQueue.ts'), /idempotencyKey/);
});
