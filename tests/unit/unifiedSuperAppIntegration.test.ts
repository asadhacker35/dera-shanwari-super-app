import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUMP_QUICK_REASONS,
  RAWBT_WIFI_WS_URL,
  canWaiterReleaseTable,
  classifyCounterPipelineStage,
  computeDailyItemCounts,
  getActiveOrdersByStage,
  getCounterNonTableActiveCount,
  getOccupiedTablesForBumpStrip,
  getTableActiveOrder,
  isTableOrderForCounter,
} from '../../src/lib/counterOperations.ts';
import type {DiningTable, OrderRecord} from '../../src/types.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeOrder(overrides: Partial<OrderRecord>): OrderRecord {
  return {
    id: 'ord_1',
    orderNumber: 'DS-101',
    channel: 'counter_app',
    orderType: 'dine_in',
    status: 'preparing',
    items: [
      {
        lineId: 'l1',
        itemId: 'm1',
        name: 'Chicken Karahi (Full)',
        quantity: 1,
        unitPricePkr: 1800,
        lineTotalPkr: 1800,
      },
    ],
    subtotalPkr: 1800,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1800,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

test('BUMP_QUICK_REASONS defines all 4 operational presets mapped to valid reasons', () => {
  assert.equal(BUMP_QUICK_REASONS.length, 4);
  const labels = BUMP_QUICK_REASONS.map((r) => r.label);
  assert.ok(labels.includes('Customer left'));
  assert.ok(labels.includes('Cancelled by guest'));
  assert.ok(labels.includes('Item out of stock'));
  assert.ok(labels.includes('Wrong / duplicate entry'));
  for (const preset of BUMP_QUICK_REASONS) {
    assert.ok(preset.reason.length > 0);
    assert.ok(preset.note.length > 0);
  }
  assert.equal(RAWBT_WIFI_WS_URL, 'ws://localhost:40213/');
});

test('getOccupiedTablesForBumpStrip returns only occupied tables with active orders sorted numerically', () => {
  const tables: DiningTable[] = [
    {id: 't10', floorId: 'hall', number: '10', shape: 'square', seats: 4, status: 'occupied', activeOrderId: 'ord_10'},
    {id: 't2', floorId: 'hall', number: '2', shape: 'square', seats: 4, status: 'occupied', activeOrderId: 'ord_2'},
    {id: 't3', floorId: 'hall', number: '3', shape: 'round', seats: 4, status: 'free'},
    {id: 't4', floorId: 'hall', number: '4', shape: 'square', seats: 4, status: 'occupied', activeOrderId: 'ord_bumped'},
    {id: 't5', floorId: 'hall', number: '5', shape: 'square', seats: 4, status: 'occupied', activeOrderId: 'ord_done'},
  ];
  const orders: OrderRecord[] = [
    makeOrder({id: 'ord_10', orderNumber: 'DS-110', tableId: 't10', totalPkr: 2400}),
    makeOrder({id: 'ord_2', orderNumber: 'DS-102', tableId: 't2', totalPkr: 1500, guestCount: 3}),
    makeOrder({
      id: 'ord_bumped',
      orderNumber: 'DS-104',
      tableId: 't4',
      operationalState: 'BUMPED_INCOMPLETE',
    }),
    makeOrder({id: 'ord_done', orderNumber: 'DS-105', tableId: 't5', status: 'completed'}),
  ];

  const entries = getOccupiedTablesForBumpStrip(tables, orders);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].tableNumber, '2');
  assert.equal(entries[0].orderNumber, 'DS-102');
  assert.equal(entries[0].guestCount, 3);
  assert.equal(entries[1].tableNumber, '10');
  assert.equal(entries[1].totalPkr, 2400);
  // Ensure no "Bump All" entry is ever generated
  assert.equal(
    entries.some((e) => /all/i.test(e.tableLabel)),
    false,
  );
});

test('computeDailyItemCounts filters by Karachi date, excludes cancelled orders, and sorts descending', () => {
  const orders: OrderRecord[] = [
    makeOrder({
      id: 'o1',
      createdAt: '2026-12-18T12:00:00.000Z',
      items: [
        {
          lineId: 'a1',
          itemId: 'm1',
          name: 'Chicken Karahi (Full)',
          modifiers: [{name: 'Extra Garlic', priceDeltaPkr: 0}],
          quantity: 2,
          unitPricePkr: 1800,
          lineTotalPkr: 3600,
        },
        {lineId: 'a2', itemId: 'm2', name: 'Naan', quantity: 6, unitPricePkr: 50, lineTotalPkr: 300},
      ],
    }),
    makeOrder({
      id: 'o2',
      createdAt: '2026-12-18T15:00:00.000Z',
      items: [
        {
          lineId: 'b1',
          itemId: 'm1',
          name: 'Chicken Karahi (Full)',
          modifiers: [{name: 'Extra Garlic', priceDeltaPkr: 0}],
          quantity: 1,
          unitPricePkr: 1800,
          lineTotalPkr: 1800,
        },
        {lineId: 'b2', itemId: 'm3', name: 'Beef Pulao', quantity: 4, unitPricePkr: 600, lineTotalPkr: 2400},
      ],
    }),
    makeOrder({
      id: 'o_cancelled',
      status: 'cancelled',
      createdAt: '2026-12-18T16:00:00.000Z',
      items: [{lineId: 'c1', itemId: 'm2', name: 'Naan', quantity: 99, unitPricePkr: 50, lineTotalPkr: 4950}],
    }),
    makeOrder({
      id: 'o_other_day',
      createdAt: '2026-12-10T12:00:00.000Z',
      items: [{lineId: 'd1', itemId: 'm2', name: 'Naan', quantity: 20, unitPricePkr: 50, lineTotalPkr: 1000}],
    }),
  ];

  const counts = computeDailyItemCounts(orders, '2026-12-18');
  assert.equal(counts.length, 3);
  assert.equal(counts[0].name, 'Naan');
  assert.equal(counts[0].qty, 6);
  assert.equal(counts[1].name, 'Beef Pulao');
  assert.equal(counts[1].qty, 4);
  assert.equal(counts[2].name, 'Chicken Karahi (Full)');
  assert.equal(counts[2].variantLabel, 'Extra Garlic');
  assert.equal(counts[2].qty, 3);
  assert.equal(counts[2].revenuePkr, 5400);
});

test('canWaiterReleaseTable strictly denies standard waiters and allows only explicit override or admin', () => {
  assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: false, canReleaseTablesFlag: false}), false);
  assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: false, canReleaseTablesFlag: undefined}), false);
  assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: false, canReleaseTablesFlag: null}), false);
  assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: false, canReleaseTablesFlag: true}), true);
  assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: true, canReleaseTablesFlag: false}), true);
});

test('CustomerSettingsPanel restores Staff portals cleanly and never leaks owner email', () => {
  const src = readProjectFile('src/components/CustomerSettingsPanel.tsx');
  assert.match(src, /Staff portals/);
  assert.doesNotMatch(src, /derashanwariresturantfastfood@gmail\.com/);
});

test('Unified portals preserve strict security invariants and avoid competing SW / native popups', () => {
  const counterSrc = readProjectFile('src/components/CounterApp.tsx');
  const waiterSrc = readProjectFile('src/components/WaiterApp.tsx');
  const riderSrc = readProjectFile('src/components/RiderApp.tsx');
  const contextSrc = readProjectFile('src/context/AdminDataContext.tsx');
  const rulesSrc = readProjectFile('firestore.rules');
  const mainSrc = readProjectFile('src/main.tsx');
  const indexHtml = readProjectFile('index.html');

  // No window.alert / window.confirm in operational portals
  for (const [name, src] of [
    ['CounterApp', counterSrc],
    ['WaiterApp', waiterSrc],
    ['RiderApp', riderSrc],
  ] as const) {
    assert.doesNotMatch(src, /\bwindow\.(alert|confirm)\s*\(/, `${name} must not call window.alert/confirm`);
  }

  // Confirmed sole Master Super Admin Gmail in rules
  assert.doesNotMatch(rulesSrc, /derashanwarirestaurantfastfood@gmail\.com/);
  assert.match(rulesSrc, /derashanwariresturantfastfood@gmail\.com/);

  // No competing sw_0402a328 registration
  assert.doesNotMatch(mainSrc, /sw_0402a328/);
  assert.doesNotMatch(indexHtml, /sw_0402a328/);

  // Waiter never has a hardcoded "Paid & Free Table" bypass
  assert.doesNotMatch(waiterSrc, /Paid & Free Table/);
  assert.match(waiterSrc, /Only Counter\/Admin can release/);

  // Rider never renders an Admin Portal button or link
  assert.doesNotMatch(riderSrc, /Admin Portal/);

  // Counter hourly + focus + visibilitychange + online auto-sync
  assert.match(contextSrc, /window\.addEventListener\('focus'/);
  assert.match(contextSrc, /60 \* 60 \* 1000/);

  // Counter top table bump strip removed per user request; no rendered "Bump All" button; tables live in bottom navigation
  assert.doesNotMatch(counterSrc, />\s*Bump All\s*</i);
  assert.doesNotMatch(counterSrc, /Active table bump strip/);
  // Team E, 27 Dec: purana test Counter par "Today's Item Counts" maangta tha.
  // Naya hukum total sale sirf Admin hai, item-count report bhi sale hisaab hai,
  // is liye Counter se hata diya gaya. Test ab ulta pin karta hai: Counter par
  // item-count/total-sale report bilkul nahi, sirf chal raha order.
  assert.doesNotMatch(counterSrc, /Today(?:&apos;|')s Item Counts/);
  assert.doesNotMatch(counterSrc, /computeDailyItemCounts/);

  // Counter POS Command Desk theme & Busy Table actions (unified in CounterTablesPanel)
  const tablesPanelSrc = readProjectFile('src/components/CounterTablesPanel.tsx');
  const counterCombined = `${counterSrc}\n${tablesPanelSrc}`;
  assert.match(counterSrc, /Dark(?: Glass)?/);
  assert.match(counterSrc, /Light(?: Glass)?/);
  assert.match(counterCombined, /\+ Add Items|Add Items|ADD ITEM/);
  assert.match(counterCombined, /Kitchen Print|Kitchen KOT/);
  assert.match(counterCombined, /Print Bill/);
  // Team E, 27 Dec: purana 'Paid & Clear' label Counter 3-button hukum
  // (ADD ITEM, CLEAR TABLE, PRINT BILL) se badal gaya hai. Test ab teeno
  // asal button pin karta hai.
  assert.match(tablesPanelSrc, /<span>ADD ITEM<\/span>/);
  assert.match(tablesPanelSrc, /CLEAR TABLE/);
  assert.match(tablesPanelSrc, /PRINT BILL/);
  assert.match(counterCombined, /Bump Table|Bump/);
  assert.match(counterSrc, /classifyCounterPipelineStage|getActiveOrdersByStage/);
  assert.doesNotMatch(counterSrc, /\bwindow\.open\s*\(/);
});

test('isTableOrderForCounter and classifyCounterPipelineStage strictly keep table orders out of Orders pipeline', () => {
  assert.equal(isTableOrderForCounter({orderType: 'dine_in'}), true);
  assert.equal(isTableOrderForCounter({orderType: 'takeaway', tableId: 'table_3'}), true);
  assert.equal(isTableOrderForCounter({orderType: 'takeaway'}), false);
  assert.equal(isTableOrderForCounter({orderType: 'delivery'}), false);

  // Every dine_in status must return null (NEVER enter Orders pipeline)
  for (const status of ['pending', 'accepted', 'preparing', 'ready', 'dispatched', 'delivered'] as const) {
    assert.equal(
      classifyCounterPipelineStage(makeOrder({orderType: 'dine_in', tableId: 't1', status})),
      null,
      `dine_in order with status=${status} must not appear in Orders pipeline`,
    );
  }

  // Non-table orders classify into exact pipeline stages
  const orders: OrderRecord[] = [
    makeOrder({id: 't_ord', orderType: 'dine_in', tableId: 't1', status: 'preparing'}),
    makeOrder({id: 't_ord2', orderType: 'takeaway', tableId: 't2', status: 'ready'}),
    makeOrder({id: 'n1', orderType: 'delivery', status: 'pending'}),
    makeOrder({id: 'p1', orderType: 'takeaway', status: 'preparing'}),
    makeOrder({id: 'p2', orderType: 'delivery', status: 'accepted'}),
    makeOrder({id: 'r1', orderType: 'delivery', status: 'ready'}),
    makeOrder({id: 'w1', orderType: 'delivery', status: 'dispatched'}),
    makeOrder({id: 'c1', orderType: 'delivery', status: 'delivered', paymentStatus: 'unpaid'}),
    makeOrder({id: 'done1', orderType: 'delivery', status: 'delivered', paymentStatus: 'paid'}),
    makeOrder({id: 'done2', orderType: 'takeaway', status: 'completed'}),
    makeOrder({id: 'bumped1', orderType: 'takeaway', status: 'preparing', operationalState: 'BUMPED_INCOMPLETE'}),
  ];

  const buckets = getActiveOrdersByStage(orders);
  assert.deepEqual(buckets.new.map((o) => o.id), ['n1', 'p2']);
  assert.deepEqual(buckets.preparing.map((o) => o.id), ['p1']);
  assert.deepEqual(buckets.ready.map((o) => o.id), ['r1']);
  assert.deepEqual(buckets.on_way.map((o) => o.id), ['w1']);
  assert.deepEqual(buckets.cod_unpaid.map((o) => o.id), ['c1']);
  assert.equal(getCounterNonTableActiveCount(orders), 6);
});

test('getTableActiveOrder matches occupied table via activeOrderId, tableId, or tableLabel and ignores terminal orders', () => {
  const table1: DiningTable = {id: 'table_1', floorId: 'hall', number: '1', shape: 'square', seats: 4, status: 'occupied', activeOrderId: 'ord_live_1'};
  const table2: DiningTable = {id: 'table_2', floorId: 'hall', number: '2', shape: 'square', seats: 4, status: 'occupied'};
  const table3: DiningTable = {id: 'table_3', floorId: 'hall', number: '3', shape: 'square', seats: 4, status: 'occupied'};
  const orders: OrderRecord[] = [
    makeOrder({id: 'ord_live_1', orderType: 'dine_in', status: 'preparing', tableId: 'table_1'}),
    makeOrder({id: 'ord_lbl_2', orderType: 'dine_in', status: 'ready', tableLabel: 'Table 2'}),
    makeOrder({id: 'ord_done_3', orderType: 'dine_in', status: 'completed', tableId: 'table_3'}),
    makeOrder({id: 'ord_bmp_3', orderType: 'dine_in', status: 'preparing', operationalState: 'BUMPED_INCOMPLETE', tableId: 'table_3'}),
  ];

  assert.equal(getTableActiveOrder(table1, orders)?.id, 'ord_live_1');
  assert.equal(getTableActiveOrder(table2, orders)?.id, 'ord_lbl_2');
  assert.equal(getTableActiveOrder(table3, orders), null);
});

