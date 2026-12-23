import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyStockConsumptionReport,
  buildDailyStockPdfHtml,
  buildOrderDeductionMarker,
  computeItemSalesQtyByChannel,
  computeOrderRecipeDeductions,
  convertRecipeQtyToStockUnit,
  isOrderAlreadyDeducted,
  normalizeRecipeUnit,
  type MenuRecipe,
} from '../../src/lib/inventoryRecipeEngine';
import {shouldPromoteOrderToPreparingOnKitchenPrint} from '../../src/lib/dineInTracking';
import type {InventoryItem, OrderRecord, StockMovement} from '../../src/types';

const sampleInventory: InventoryItem[] = [
  {
    id: 'inv_chicken',
    name: 'Chicken Breast',
    category: 'Meat & Poultry',
    unit: 'kg',
    currentStock: 5,
    minThreshold: 2,
    costPerUnitPkr: 700,
    updatedAt: '2026-12-22T06:00:00Z',
  },
  {
    id: 'inv_cheese',
    name: 'Mozzarella Cheese',
    category: 'Spices & Dairy',
    unit: 'kg',
    currentStock: 1.5,
    minThreshold: 2,
    costPerUnitPkr: 1600,
    updatedAt: '2026-12-22T06:00:00Z',
  },
];

const sampleRecipes: Record<string, MenuRecipe> = {
  pizza_chk: {
    menuItemId: 'pizza_chk',
    menuItemName: 'Chicken Pizza',
    ingredients: [
      {inventoryItemId: 'inv_chicken', ingredientName: 'Chicken Breast', qtyPerUnit: 150, unit: 'g'},
      {inventoryItemId: 'inv_cheese', ingredientName: 'Mozzarella Cheese', qtyPerUnit: 120, unit: 'g'},
    ],
    updatedAt: '2026-12-22T06:00:00Z',
  },
};

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_101',
    orderNumber: 'DS-101',
    orderType: 'delivery',
    channel: 'waiter_app',
    status: 'completed',
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    subtotalPkr: 2400,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 2400,
    paidPkr: 2400,
    customerName: 'Ali',
    customerPhone: '03001234567',
    items: [
      {lineId: 'l1', itemId: 'pizza_chk', name: 'Chicken Pizza', quantity: 2, unitPricePkr: 1200, lineTotalPkr: 2400},
    ],
    createdAt: '2026-12-22T12:00:00Z',
    updatedAt: '2026-12-22T12:30:00Z',
    ...overrides,
  } as OrderRecord;
}

test('inventoryRecipeEngine converts recipe units cleanly', () => {
  assert.equal(normalizeRecipeUnit('grams'), 'g');
  assert.equal(normalizeRecipeUnit('litre'), 'ltr');
  assert.equal(convertRecipeQtyToStockUnit(250, 'g', 'kg'), 0.25);
  assert.equal(convertRecipeQtyToStockUnit(1.5, 'kg', 'g'), 1500);
  assert.equal(convertRecipeQtyToStockUnit(500, 'ml', 'ltr'), 0.5);
  assert.equal(convertRecipeQtyToStockUnit(2, 'pcs', 'pcs'), 2);
});

test('computeOrderRecipeDeductions aggregates quantities and skips cancelled orders', () => {
  const order = makeOrder();
  const lines = computeOrderRecipeDeductions(order, sampleRecipes, sampleInventory);
  assert.equal(lines.length, 2);
  const chicken = lines.find((l) => l.inventoryItemId === 'inv_chicken');
  const cheese = lines.find((l) => l.inventoryItemId === 'inv_cheese');
  assert.equal(chicken?.deltaInStockUnit, -0.3);
  assert.equal(cheese?.deltaInStockUnit, -0.24);

  const cancelled = makeOrder({id: 'ord_cancel', status: 'cancelled'});
  assert.deepEqual(computeOrderRecipeDeductions(cancelled, sampleRecipes, sampleInventory), []);
});

test('isOrderAlreadyDeducted prevents double deduction idempotently', () => {
  const movements: StockMovement[] = [
    {
      id: 'mov_1',
      inventoryItemId: 'inv_chicken',
      itemName: 'Chicken Breast',
      type: 'consumption',
      quantityDelta: -0.3,
      unitCostPkr: 700,
      notes: `${buildOrderDeductionMarker('ord_101')} Order #DS-101`,
      actorEmail: 'admin@test.com',
      createdAt: '2026-12-22T12:40:00Z',
    },
  ];
  assert.equal(isOrderAlreadyDeducted('ord_101', movements), true);
  assert.equal(isOrderAlreadyDeducted('ord_102', movements), false);
});

test('computeItemSalesQtyByChannel strictly omits all money/PKR fields', () => {
  const waiterOrd = makeOrder({id: 'w1', channel: 'waiter_app'});
  const counterOrd = makeOrder({
    id: 'c1',
    channel: 'counter_app',
    items: [{lineId: 'l2', itemId: 'burger_1', name: 'Zinger Burger', quantity: 3, unitPricePkr: 600, lineTotalPkr: 1800}],
  });
  const waiterOnly = computeItemSalesQtyByChannel([waiterOrd, counterOrd], '2026-12-22', 'waiter');
  assert.equal(waiterOnly.length, 1);
  assert.equal(waiterOnly[0].name, 'Chicken Pizza');
  assert.equal(waiterOnly[0].qty, 2);

  // Verify ZERO financial keys leak to Waiter/Counter item qty rows
  for (const row of waiterOnly) {
    const keys = Object.keys(row);
    assert.deepEqual(keys.sort(), ['channel', 'menuItemId', 'name', 'qty']);
  }

  const counterOnly = computeItemSalesQtyByChannel([waiterOrd, counterOrd], '2026-12-22', 'counter');
  assert.equal(counterOnly.length, 1);
  assert.equal(counterOnly[0].name, 'Zinger Burger');
  assert.equal(counterOnly[0].qty, 3);
});

test('daily stock report and PDF HTML render morning-in, auto-used, wastage, and low alerts', () => {
  const movements: StockMovement[] = [
    {
      id: 'm1',
      inventoryItemId: 'inv_chicken',
      itemName: 'Chicken Breast',
      type: 'purchase',
      quantityDelta: 10,
      unitCostPkr: 700,
      notes: 'Morning stock',
      actorEmail: 'owner@test.com',
      createdAt: '2026-12-22T07:00:00Z',
    },
    {
      id: 'm2',
      inventoryItemId: 'inv_chicken',
      itemName: 'Chicken Breast',
      type: 'consumption',
      quantityDelta: -0.3,
      unitCostPkr: 700,
      notes: `${buildOrderDeductionMarker('ord_101')} Order #DS-101`,
      actorEmail: 'owner@test.com',
      createdAt: '2026-12-22T12:15:00Z',
    },
    {
      id: 'm3',
      inventoryItemId: 'inv_cheese',
      itemName: 'Mozzarella Cheese',
      type: 'wastage',
      quantityDelta: -0.1,
      unitCostPkr: 1600,
      notes: 'Spilled',
      actorEmail: 'owner@test.com',
      createdAt: '2026-12-22T15:00:00Z',
    },
  ];
  const report = buildDailyStockConsumptionReport({
    dateKey: '2026-12-22',
    inventoryItems: sampleInventory,
    stockMovements: movements,
    orders: [makeOrder()],
  });
  assert.equal(report.totalOrdersProcessed, 1);
  assert.equal(report.lowStockCount, 1);
  const chicken = report.items.find((i) => i.inventoryItemId === 'inv_chicken');
  assert.equal(chicken?.morningIn, 10);
  assert.equal(chicken?.autoConsumed, 0.3);
  const html = buildDailyStockPdfHtml(report, 'Dera Shanwari');
  assert.match(html, /Daily Stock &amp; Consumption Report/);
  assert.match(html, /Chicken Breast/);
  assert.match(html, /LOW/);
  assert.doesNotMatch(html, /NaN/);
});

test('kitchen print never downgrades ready, dispatched, delivered, completed, or cancelled orders', () => {
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'accepted'}), true);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'new'}), true);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'preparing'}), false);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'ready'}), false);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'dispatched'}), false);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'delivered'}), false);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'completed'}), false);
  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint({status: 'cancelled'}), false);
  assert.equal(
    shouldPromoteOrderToPreparingOnKitchenPrint({
      status: 'accepted',
      readyAt: '2026-12-22T12:00:00Z',
    }),
    false,
  );
});
