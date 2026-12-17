import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MENU_PRIMARY_CATEGORIES,
  resolveMenuClassification,
  type MenuCategory,
  type MenuItem,
  type OrderRecord,
} from '../../src/types';
import {
  applyMenuCategoryNormalization,
  buildMenuCategoryNormalizationPlan,
} from '../../database/migrations/normalizeMenuCategories';
import {computeCategorySalesReport} from '../../src/lib/reports';

function makeMenuItem(overrides: Partial<MenuItem>): MenuItem {
  return {
    id: overrides.id || 'item_1',
    name: overrides.name || 'Sample Dish',
    categoryId: overrides.categoryId || 'cat_1',
    categoryName: overrides.categoryName || 'General',
    pricePkr: overrides.pricePkr ?? 500,
    available: true,
    ...overrides,
  };
}

test('Primary food categories strictly define the 5 restaurant sections and classify Karahi under Pakistani Food', () => {
  assert.deepEqual([...MENU_PRIMARY_CATEGORIES], [
    'Fast Food',
    'Tandoor',
    'Bar Food',
    'BBQ',
    'Pakistani Food',
  ]);

  assert.equal(resolveMenuClassification({name: 'Zinger Burger'}).primaryCategory, 'Fast Food');
  assert.equal(resolveMenuClassification({name: 'Garlic Naan'}).primaryCategory, 'Tandoor');
  assert.equal(resolveMenuClassification({name: 'Mint Margarita'}).primaryCategory, 'Bar Food');
  assert.equal(resolveMenuClassification({name: 'Chicken Malai Boti'}).primaryCategory, 'BBQ');

  const karahi = resolveMenuClassification({name: 'Shanwari Mutton Karahi Full'});
  assert.equal(karahi.primaryCategory, 'Pakistani Food');
  assert.equal(karahi.subcategory, 'Karahi');
  assert.equal(karahi.needsReview, false);

  const ambiguous = resolveMenuClassification({name: 'Chef Mystery Special 99', categoryName: 'Misc'});
  assert.equal(ambiguous.needsReview, true);
  assert.equal(ambiguous.primaryCategory, 'Pakistani Food');
});

test('Menu category normalization never duplicates items, preserves pricePkr, and stays idempotent', async () => {
  const categories: MenuCategory[] = [
    {id: 'c1', name: 'Burgers & Wraps', sortOrder: 1, active: true},
    {id: 'c2', name: 'Shanwari Karahi', sortOrder: 2, active: true},
    {id: 'c3', name: 'BBQ Grill', sortOrder: 3, active: true},
  ];
  const items: MenuItem[] = [
    makeMenuItem({id: 'i1', name: 'Double Zinger Burger', categoryName: 'Burgers & Wraps', pricePkr: 650}),
    makeMenuItem({id: 'i2', name: 'Dera Mutton Karahi', categoryName: 'Shanwari Karahi', pricePkr: 3600}),
    makeMenuItem({id: 'i3', name: 'Seekh Kabab Plate', categoryName: 'BBQ Grill', pricePkr: 950}),
    makeMenuItem({id: 'i4', name: 'Tandoori Roti', categoryName: 'Naan', pricePkr: 40}),
    makeMenuItem({id: 'i5', name: 'Fresh Lime Soda', categoryName: 'Cold Drinks', pricePkr: 180}),
    makeMenuItem({id: 'i6', name: 'Chef Surprise', categoryName: 'House', pricePkr: 1200}),
  ];

  const plan = buildMenuCategoryNormalizationPlan(categories, items);
  assert.equal(plan.totalItemsInspected, 6);
  assert.equal(plan.karahiCount, 1);
  assert.equal(plan.summaryByCategory['Fast Food'], 1);
  assert.equal(plan.summaryByCategory['Pakistani Food'], 2); // Karahi + uncertain routed safely
  assert.equal(plan.summaryByCategory.BBQ, 1);
  assert.equal(plan.summaryByCategory.Tandoor, 1);
  assert.equal(plan.summaryByCategory['Bar Food'], 1);
  assert.equal(plan.uncertainReviewItems.length, 1);
  assert.equal(plan.uncertainReviewItems[0].itemId, 'i6');

  const writtenItems = new Map<string, Record<string, unknown>>();
  const result = await applyMenuCategoryNormalization({
    plan,
    updateDocFn: async (col, docId, data) => {
      if (col === 'menuItems') {
        writtenItems.set(docId, data);
      }
    },
  });
  assert.equal(result.updatedItems, plan.itemsToUpdate.length);
  // Ensure pricePkr was never mutated in item patches
  for (const patch of writtenItems.values()) {
    assert.equal('pricePkr' in patch, false);
  }

  // Re-running after applying updates produces 0 pending item changes (idempotent)
  const updatedItems = items.map((m) => {
    const patch = writtenItems.get(m.id);
    return patch ? ({...m, ...patch} as MenuItem) : m;
  });
  const secondPlan = buildMenuCategoryNormalizationPlan(categories, updatedItems);
  assert.equal(secondPlan.itemsToUpdate.length, 0);
});

test('computeCategorySalesReport aggregates 5 categories plus Karahi subcategory revenue accurately', () => {
  const menuItems: MenuItem[] = [
    makeMenuItem({id: 'm1', name: 'Chicken Karahi Full', primaryCategory: 'Pakistani Food', subcategory: 'Karahi', pricePkr: 2400}),
    makeMenuItem({id: 'm2', name: 'Beef Seekh Kabab', primaryCategory: 'BBQ', pricePkr: 1000}),
    makeMenuItem({id: 'm3', name: 'Garlic Naan', primaryCategory: 'Tandoor', pricePkr: 100}),
    makeMenuItem({id: 'm4', name: 'Zinger Burger', primaryCategory: 'Fast Food', pricePkr: 550}),
    makeMenuItem({id: 'm5', name: 'Pepsi 1.5L', primaryCategory: 'Bar Food', pricePkr: 250}),
  ];

  const orders: OrderRecord[] = [
    {
      id: 'o1',
      orderNumber: 'DS-501',
      channel: 'counter_app',
      orderType: 'dine_in',
      status: 'completed',
      paymentMethod: 'Cash',
      paymentStatus: 'paid',
      subtotalPkr: 3650,
      taxPkr: 0,
      deliveryFeePkr: 0,
      discountPkr: 0,
      extraChargesPkr: 0,
      totalPkr: 3650,
      paidPkr: 3650,
      createdAt: '2026-12-14T15:00:00.000Z',
      updatedAt: '2026-12-14T15:00:00.000Z',
      items: [
        {lineId: '1', itemId: 'm1', name: 'Chicken Karahi Full', quantity: 1, unitPricePkr: 2400, lineTotalPkr: 2400},
        {lineId: '2', itemId: 'm2', name: 'Beef Seekh Kabab', quantity: 1, unitPricePkr: 1000, lineTotalPkr: 1000},
        {lineId: '3', itemId: 'm5', name: 'Pepsi 1.5L', quantity: 1, unitPricePkr: 250, lineTotalPkr: 250},
      ],
    },
    {
      id: 'o2',
      orderNumber: 'DS-502',
      channel: 'customer_web',
      orderType: 'takeaway',
      status: 'completed',
      paymentMethod: 'Cash',
      paymentStatus: 'paid',
      subtotalPkr: 750,
      taxPkr: 0,
      deliveryFeePkr: 0,
      discountPkr: 0,
      extraChargesPkr: 0,
      totalPkr: 750,
      paidPkr: 750,
      createdAt: '2026-12-14T16:00:00.000Z',
      updatedAt: '2026-12-14T16:00:00.000Z',
      items: [
        {lineId: '4', itemId: 'm4', name: 'Zinger Burger', quantity: 1, unitPricePkr: 550, lineTotalPkr: 550},
        {lineId: '5', itemId: 'm3', name: 'Garlic Naan', quantity: 2, unitPricePkr: 100, lineTotalPkr: 200},
      ],
    },
  ];

  const report = computeCategorySalesReport(orders, menuItems);
  assert.equal(report.grandTotalPkr, 4400);
  assert.equal(report.karahiBreakdown.totalSalesPkr, 2400);
  assert.equal(report.karahiBreakdown.shareOfPakistaniPercent, 100);
  assert.equal(report.categories.find((c) => c.category === 'BBQ')?.totalSalesPkr, 1000);
  assert.equal(report.categories.find((c) => c.category === 'Tandoor')?.totalQty, 2);
  assert.equal(report.categories.find((c) => c.category === 'Fast Food')?.totalSalesPkr, 550);
  assert.equal(report.categories.find((c) => c.category === 'Bar Food')?.totalSalesPkr, 250);
});
