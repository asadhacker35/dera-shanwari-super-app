import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  answerRestaurantQuestionLocally,
  getRoleCapabilities,
} from '../../src/lib/aiAgentEngine.ts';
import {
  buildDailyStockConsumptionReport,
  buildOrderDeductionMarker,
  computeOrderRecipeDeductions,
  isOrderAlreadyDeducted,
  planCancelledOrderRecipeReversal,
} from '../../src/lib/inventoryRecipeEngine.ts';
import {filterAllowedAgentActions} from '../../src/lib/portalAiAgent.ts';

// QA Developer, 27 Dec 2026. Admin AI daily sawal aur pizza recipe training.
// Jawab asal data se, sale sirf Admin, Counter Waiter ko nahi.

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const aiSrc = read('src/lib/aiAgentEngine.ts') + read('src/lib/portalAiAgent.ts');

const todayKey = '2026-12-27';
const orders = [
  {
    id: 'ord-fast',
    orderNumber: '#1001',
    status: 'completed',
    orderType: 'dine_in',
    totalPkr: 2000,
    paidPkr: 2000,
    paymentStatus: 'paid',
    paymentMethod: 'Cash',
    guestCount: 2,
    createdAt: '2026-12-27T10:00:00.000Z',
    completedAt: '2026-12-27T10:10:00.000Z',
    items: [{itemId: 'pizza-1', name: 'Chicken Pizza', quantity: 1}],
  },
  {
    id: 'ord-late',
    orderNumber: '#1002',
    status: 'completed',
    orderType: 'delivery',
    totalPkr: 3500,
    paidPkr: 3500,
    paymentStatus: 'paid',
    paymentMethod: 'Cash',
    guestCount: 1,
    createdAt: '2026-12-27T11:00:00.000Z',
    completedAt: '2026-12-27T12:30:00.000Z',
    items: [{itemId: 'pizza-1', name: 'Chicken Pizza', quantity: 2}],
  },
  {
    id: 'ord-cancel',
    orderNumber: '#1003',
    status: 'cancelled',
    orderType: 'takeaway',
    totalPkr: 9999,
    paidPkr: 0,
    paymentStatus: 'unpaid',
    paymentMethod: 'Cash',
    guestCount: 1,
    createdAt: '2026-12-27T12:00:00.000Z',
    items: [],
  },
];

function ask(prompt: string, canView: boolean): string {
  return answerRestaurantQuestionLocally({
    prompt,
    isOwner: canView,
    canViewSalesAndReports: canView,
    orders: orders as never,
    tables: [],
    expenses: [],
    riders: [],
    customers: [],
    authorizedEmails: [],
    settings: {} as never,
    cashSessions: [],
    todayKey,
  });
}

test('Admin AI sale: asal data se exact number, cancel shamil nahi', () => {
  const jawab = ask('aaj kitni sale hui', true);
  assert.match(jawab, /5,500|5500/);
  assert.doesNotMatch(jawab, /15,499|15499/);
});

test('Counter Waiter Kitchen Rider ko sale jawab nahi milta', () => {
  for (const role of ['counter', 'waiter', 'kitchen', 'rider', 'cashier']) {
    assert.equal(
      getRoleCapabilities(role).canViewSalesAndReports,
      false,
      `${role} sale dekh sakta hai`,
    );
  }
  const jawab = ask('aaj kitni sale hui', false);
  assert.doesNotMatch(jawab, /5,500|5500|Net Sales/);
  // Recipe aur inventory add sirf Admin portal action hai
  for (const portal of ['counter', 'waiter', 'rider', 'customer'] as const) {
    const allowed = filterAllowedAgentActions(portal, [
      {type: 'save_recipe_rule'},
      {type: 'upsert_inventory_item'},
    ]);
    assert.equal(allowed.length, 0, `${portal} recipe/inventory badal sakta hai`);
  }
  const adminAllowed = filterAllowedAgentActions('admin', [
    {type: 'save_recipe_rule'},
    {type: 'upsert_inventory_item'},
  ]);
  assert.equal(adminAllowed.length, 2);
});

test('Admin AI late aur jaldi order asal time se batata hai', async () => {
  const {answerAdminDailyQuestion} = await import('../../src/lib/adminDailyAgent.ts');
  const timed = orders.map((o) => ({...o, preparationTargetMinutes: 20}));
  const late = answerAdminDailyQuestion({
    prompt: 'kaun sa order late hua',
    role: 'owner',
    isOwner: true,
    orders: timed as never,
    inventoryItems: [],
    todayKey,
    now: new Date('2026-12-27T13:00:00.000Z'),
  });
  assert.match(late?.text || '', /#1002|1002/, 'late order #1002 jawab mein nahi');
  const jaldi = answerAdminDailyQuestion({
    prompt: 'kaun sa order jaldi bana',
    role: 'owner',
    isOwner: true,
    orders: timed as never,
    inventoryItems: [],
    todayKey,
    now: new Date('2026-12-27T13:00:00.000Z'),
  });
  assert.match(jaldi?.text || '', /#1001|1001/, 'jaldi order #1001 jawab mein nahi');
  const counterLate = answerAdminDailyQuestion({
    prompt: 'kaun sa order late hua',
    role: 'counter',
    isOwner: false,
    orders: timed as never,
    inventoryItems: [],
    todayKey,
  });
  assert.equal(counterLate?.allowed, false);
  assert.doesNotMatch(counterLate?.text || '', /1002/);
});

test('Admin AI inventory aur lani wali list kam stock se', () => {
  assert.match(
    aiSrc,
    /lowStock|kam stock|lani|reorder/i,
    'AI mein kam stock lani list ka hisaab nahi mila',
  );
  const report = buildDailyStockConsumptionReport({
    dateKey: todayKey,
    inventoryItems: [
      {
        id: 'inv-ketchup',
        name: 'Ketchup',
        category: 'Sauce',
        unit: 'ltr',
        currentStock: 0.4,
        minThreshold: 1,
        costPerUnitPkr: 500,
        updatedAt: '2026-12-27T09:00:00.000Z',
      },
      {
        id: 'inv-cheese',
        name: 'Cheese',
        category: 'Dairy',
        unit: 'kg',
        currentStock: 5,
        minThreshold: 1,
        costPerUnitPkr: 2000,
        updatedAt: '2026-12-27T09:00:00.000Z',
      },
    ] as never,
    stockMovements: [],
    orders: orders as never,
  });
  assert.equal(report.lowStockCount, 1);
  assert.equal(report.items.find((i) => i.inventoryItemId === 'inv-ketchup')?.isLow, true);
  assert.equal(report.items.find((i) => i.inventoryItemId === 'inv-cheese')?.isLow, false);
});

const recipes = {
  'pizza-1': {
    menuItemId: 'pizza-1',
    menuItemName: 'Chicken Pizza',
    updatedAt: '2026-12-27T09:00:00.000Z',
    ingredients: [
      {inventoryItemId: 'inv-ketchup', ingredientName: 'Ketchup', qtyPerUnit: 30, unit: 'ml' as const},
      {inventoryItemId: 'inv-cheese', ingredientName: 'Cheese', qtyPerUnit: 80, unit: 'g' as const},
    ],
  },
};
const inventory = [
  {id: 'inv-ketchup', name: 'Ketchup', category: 'Sauce', unit: 'ltr', currentStock: 2, minThreshold: 1, costPerUnitPkr: 500, updatedAt: ''},
  {id: 'inv-cheese', name: 'Cheese', category: 'Dairy', unit: 'kg', currentStock: 5, minThreshold: 1, costPerUnitPkr: 2000, updatedAt: ''},
];

test('pizza recipe train: 2 pizza par ketchup cheese sahi minus', () => {
  const deltas = computeOrderRecipeDeductions(
    {
      id: 'ord-pizza-2',
      orderNumber: '#2001',
      status: 'completed',
      items: [{itemId: 'pizza-1', name: 'Chicken Pizza', quantity: 2}],
    } as never,
    recipes,
    inventory as never,
  );
  const ketchup = deltas.find((d) => d.inventoryItemId === 'inv-ketchup');
  const cheese = deltas.find((d) => d.inventoryItemId === 'inv-cheese');
  assert.equal(ketchup?.deltaInStockUnit, -0.06);
  assert.equal(cheese?.deltaInStockUnit, -0.16);
});

test('duplicate minus nahi: wahi order marker se dobara band', () => {
  const movements = [
    {
      id: 'mov-1',
      inventoryItemId: 'inv-ketchup',
      type: 'consumption',
      quantityDelta: -0.06,
      notes: `${buildOrderDeductionMarker('ord-pizza-2')} Order #2001`,
      createdAt: '2026-12-27T13:00:00.000Z',
    },
  ];
  assert.equal(isOrderAlreadyDeducted('ord-pizza-2', movements as never), true);
  assert.equal(isOrderAlreadyDeducted('ord-doosra', movements as never), false);
  // J5: manual auto-deduct ab wahi plan + transaction hai jo AI automatic
  // minus istemal karta hai, duplicate plan ke andar marker se rukta hai.
  const inventoryView = read('src/components/InventoryView.tsx');
  assert.match(inventoryView, /planOrderRecipeDeduction\(\{/);
  assert.match(inventoryView, /runTransaction\(db/);
  assert.match(inventoryView, /applyPlanTx\(plan\.movements\)/);
});

test('cancel par minus nahi aur pehle minus hua ho to wapas add rule', () => {
  const deltas = computeOrderRecipeDeductions(
    {
      id: 'ord-cancel-pizza',
      orderNumber: '#2002',
      status: 'cancelled',
      items: [{itemId: 'pizza-1', name: 'Chicken Pizza', quantity: 2}],
    } as never,
    recipes,
    inventory as never,
  );
  assert.equal(deltas.length, 0);
  // Pehle minus hua ho to cancel par wahi quantity aik dafa wapas, dobara nahi.
  const deductedMovements = [
    {
      id: 'mov-cancel-1',
      inventoryItemId: 'inv-ketchup',
      type: 'consumption',
      quantityDelta: -0.06,
      notes: `${buildOrderDeductionMarker('ord-cancel-pizza')} Order #2002`,
      createdAt: '2026-12-27T13:00:00.000Z',
    },
  ];
  const reversal = planCancelledOrderRecipeReversal({
    order: {id: 'ord-cancel-pizza', orderNumber: '#2002', status: 'cancelled'} as never,
    inventoryItems: inventory as never,
    stockMovements: deductedMovements as never,
    actorEmail: 'admin@dera.pk',
    nowIso: '2026-12-27T14:00:00.000Z',
  });
  assert.equal(reversal.status, 'reversed');
  assert.equal(reversal.movements[0]?.quantityDelta, 0.06);
  assert.equal(reversal.updatedInventory[0]?.currentStock, 2.06);
  const duplicateReversal = planCancelledOrderRecipeReversal({
    order: {id: 'ord-cancel-pizza', orderNumber: '#2002', status: 'cancelled'} as never,
    inventoryItems: inventory as never,
    stockMovements: [...deductedMovements, ...reversal.movements] as never,
    actorEmail: 'admin@dera.pk',
    nowIso: '2026-12-27T15:00:00.000Z',
  });
  assert.equal(duplicateReversal.status, 'duplicate_blocked');
  assert.equal(duplicateReversal.movements.length, 0);
  const neverDeducted = planCancelledOrderRecipeReversal({
    order: {id: 'ord-bina-minus', orderNumber: '#2004', status: 'cancelled'} as never,
    inventoryItems: inventory as never,
    stockMovements: [] as never,
    actorEmail: 'admin@dera.pk',
    nowIso: '2026-12-27T15:00:00.000Z',
  });
  assert.equal(neverDeducted.status, 'nothing_to_return');
  const allSrc =
    read('src/components/InventoryView.tsx') +
    read('src/components/AiAgentView.tsx') +
    read('src/context/AdminDataContext.tsx') +
    aiSrc;
  assert.match(allSrc, /planCancelledOrderRecipeReversal\(/, 'cancel reversal wiring code mein nahi mili');
  assert.match(
    allSrc,
    /planCancelledOrderRecipeReversal\(\{[\s\S]{0,400}applyPlanTx\(reversal\.movements\)/,
    'cancel par inventory wapas add ka transaction rule code mein nahi mila',
  );
});

test('galat quantity par andaza nahi: zero ya negative recipe minus nahi banta', () => {
  const badRecipes = {
    'pizza-1': {
      ...recipes['pizza-1'],
      ingredients: [
        {inventoryItemId: 'inv-ketchup', ingredientName: 'Ketchup', qtyPerUnit: 0, unit: 'ml' as const},
        {inventoryItemId: 'inv-cheese', ingredientName: 'Cheese', qtyPerUnit: -5, unit: 'g' as const},
      ],
    },
  };
  const deltas = computeOrderRecipeDeductions(
    {
      id: 'ord-bad-qty',
      orderNumber: '#2003',
      status: 'completed',
      items: [{itemId: 'pizza-1', name: 'Chicken Pizza', quantity: 1}],
    } as never,
    badRecipes,
    inventory as never,
  );
  assert.equal(deltas.length, 0);
});
