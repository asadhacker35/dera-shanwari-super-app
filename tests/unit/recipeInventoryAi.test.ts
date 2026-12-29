import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  buildAiInventoryAddMovements,
  buildDailyShoppingList,
  canAccessInventoryRecords,
  formatDailyShoppingListRomanUrdu,
  mergeRecipeTraining,
  parseRomanUrduInventoryAdd,
  parseRomanUrduRecipeTraining,
  planCancelledOrderRecipeReversal,
  planOrderRecipeDeduction,
  type MenuRecipe,
} from '../../src/lib/inventoryRecipeEngine';
import {
  evaluateAgentActionPlan,
  executeAgentPlan,
  parseLocalPosCommand,
  type AgentStoragePort,
} from '../../src/lib/aiAgentEngine';
import type {InventoryItem, MenuItem, OrderRecord, StockMovement} from '../../src/types';

const NOW = '2026-12-27T13:00:00.000Z';

const menuItems = [
  {id: 'pizza_chk', name: 'Chicken Pizza'},
  {id: 'burger_z', name: 'Zinger Burger'},
] as MenuItem[];

function inv(id: string, name: string, unit: string, stock: number, threshold: number): InventoryItem {
  return {id, name, category: 'Test', unit, currentStock: stock, minThreshold: threshold, costPerUnitPkr: 100, updatedAt: NOW};
}

const inventory: InventoryItem[] = [
  inv('inv_cheese', 'Mozzarella Cheese', 'kg', 2, 1),
  inv('inv_ketchup', 'Tomato Ketchup', 'ltr', 3, 1),
  inv('inv_chicken', 'Chicken Breast', 'kg', 5, 2),
  inv('inv_maida', 'Maida', 'kg', 0.4, 5),
];

function pizzaOrder(status: OrderRecord['status'], qty = 2, id = 'ord_pizza_1'): OrderRecord {
  return {
    id,
    orderNumber: 'DS-9001',
    orderType: 'dine_in',
    channel: 'counter_app',
    status,
    paymentMethod: 'cash',
    paymentStatus: 'unpaid',
    subtotalPkr: 2400,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 2400,
    paidPkr: 0,
    customerName: 'Table 1',
    items: [
      {lineId: 'l1', itemId: 'pizza_chk', name: 'Chicken Pizza', quantity: qty, unitPricePkr: 1200, lineTotalPkr: 1200 * qty},
    ],
    createdAt: NOW,
    updatedAt: NOW,
  } as OrderRecord;
}

test('pizza recipe train Roman Urdu: confirmation pehle, save baad mein', () => {
  const parsed = parseRomanUrduRecipeTraining(
    'Chicken Pizza mein 200 gram cheese, 50 ml ketchup aur 150 gram chicken lagti hai, recipe yaad rakho',
    menuItems,
    inventory,
  );
  assert.equal(parsed.status, 'needs_confirmation');
  assert.equal(parsed.dish?.name, 'Chicken Pizza');
  assert.equal(parsed.lines.length, 3);
  const cheese = parsed.lines.find((l) => l.inventoryItemId === 'inv_cheese');
  assert.deepEqual([cheese?.qtyPerUnit, cheese?.unit], [200, 'g']);
  const ketchup = parsed.lines.find((l) => l.inventoryItemId === 'inv_ketchup');
  assert.deepEqual([ketchup?.qtyPerUnit, ketchup?.unit], [50, 'ml']);
  assert.match(parsed.confirmationText, /Save karoon/);

  const saved = mergeRecipeTraining(null, parsed.dish!, parsed.lines, 'admin@test.com', NOW);
  assert.equal(saved.ingredients.length, 3);
  assert.equal(saved.updatedBy, 'admin@test.com');
  // Daily train: wahi ingredient nayi quantity, baqi recipe mehfooz
  const retrained = mergeRecipeTraining(
    saved,
    parsed.dish!,
    [{inventoryItemId: 'inv_cheese', ingredientName: 'Mozzarella Cheese', qtyPerUnit: 250, unit: 'g'}],
    'admin@test.com',
    NOW,
  );
  assert.equal(retrained.ingredients.length, 3);
  assert.equal(retrained.ingredients.find((l) => l.inventoryItemId === 'inv_cheese')?.qtyPerUnit, 250);
  assert.equal(retrained.version, 2);
});

test('adhoori ya galat quantity par rok kar poochho, andaza nahi', () => {
  const noQty = parseRomanUrduRecipeTraining('pizza mein cheese aur ketchup lagti hai', menuItems, inventory);
  assert.equal(noQty.status, 'needs_clarification');
  assert.ok(noQty.questions.length >= 1);

  const noUnit = parseRomanUrduRecipeTraining('Chicken Pizza mein 200 cheese lagti hai', menuItems, inventory);
  assert.equal(noUnit.status, 'needs_clarification');
  assert.match(noUnit.questions.join(' '), /Unit batao/);

  const unknown = parseRomanUrduRecipeTraining(
    'Chicken Pizza mein 200 gram unicorn powder lagti hai',
    menuItems,
    inventory,
  );
  assert.equal(unknown.status, 'needs_clarification');

  const wrongUnit = parseRomanUrduRecipeTraining(
    'Chicken Pizza mein 200 ml cheese lagti hai',
    menuItems,
    inventory,
  );
  assert.equal(wrongUnit.status, 'needs_clarification');
});

test('2 pizza order tayyar par ketchup cheese sahi minus, number hisaab se', () => {
  const recipes: Record<string, MenuRecipe> = {
    pizza_chk: {
      menuItemId: 'pizza_chk',
      menuItemName: 'Chicken Pizza',
      ingredients: [
        {inventoryItemId: 'inv_cheese', ingredientName: 'Mozzarella Cheese', qtyPerUnit: 200, unit: 'g'},
        {inventoryItemId: 'inv_ketchup', ingredientName: 'Tomato Ketchup', qtyPerUnit: 50, unit: 'ml'},
      ],
      updatedAt: NOW,
    },
  };
  // Tayyar se pehle minus nahi
  const early = planOrderRecipeDeduction({
    order: pizzaOrder('preparing'),
    recipes,
    inventoryItems: inventory,
    stockMovements: [],
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  assert.equal(early.status, 'not_ready');
  assert.equal(early.movements.length, 0);

  const plan = planOrderRecipeDeduction({
    order: pizzaOrder('ready'),
    recipes,
    inventoryItems: inventory,
    stockMovements: [],
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  assert.equal(plan.status, 'deducted');
  const cheese = plan.lines.find((l) => l.inventoryItemId === 'inv_cheese');
  // 2 pizza x 200 gram = 400 gram = 0.4 kg, stock 2 se 1.6
  assert.equal(cheese?.deltaInStockUnit, -0.4);
  assert.equal(cheese?.stockBefore, 2);
  assert.equal(cheese?.stockAfter, 1.6);
  const ketchup = plan.lines.find((l) => l.inventoryItemId === 'inv_ketchup');
  // 2 pizza x 50 ml = 100 ml = 0.1 ltr, stock 3 se 2.9
  assert.equal(ketchup?.deltaInStockUnit, -0.1);
  assert.equal(ketchup?.stockAfter, 2.9);

  // Duplicate minus bilkul nahi: wahi order dobara
  const dup = planOrderRecipeDeduction({
    order: pizzaOrder('completed'),
    recipes,
    inventoryItems: plan.updatedInventory.length
      ? inventory.map((i) => plan.updatedInventory.find((u) => u.id === i.id) || i)
      : inventory,
    stockMovements: plan.movements,
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  assert.equal(dup.status, 'duplicate_blocked');
  assert.equal(dup.movements.length, 0);
});

test('cancel par wapas add aik dafa, tayyar se pehle cancel par kuch nahi', () => {
  const recipes: Record<string, MenuRecipe> = {
    pizza_chk: {
      menuItemId: 'pizza_chk',
      menuItemName: 'Chicken Pizza',
      ingredients: [
        {inventoryItemId: 'inv_cheese', ingredientName: 'Mozzarella Cheese', qtyPerUnit: 200, unit: 'g'},
        {inventoryItemId: 'inv_ketchup', ingredientName: 'Tomato Ketchup', qtyPerUnit: 50, unit: 'ml'},
      ],
      updatedAt: NOW,
    },
  };
  const deducted = planOrderRecipeDeduction({
    order: pizzaOrder('ready'),
    recipes,
    inventoryItems: inventory,
    stockMovements: [],
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  const afterDeduct = inventory.map((i) => deducted.updatedInventory.find((u) => u.id === i.id) || i);
  const reversal = planCancelledOrderRecipeReversal({
    order: pizzaOrder('cancelled'),
    inventoryItems: afterDeduct,
    stockMovements: deducted.movements,
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  assert.equal(reversal.status, 'reversed');
  const cheeseBack = reversal.updatedInventory.find((i) => i.id === 'inv_cheese');
  assert.equal(cheeseBack?.currentStock, 2);
  const ketchupBack = reversal.updatedInventory.find((i) => i.id === 'inv_ketchup');
  assert.equal(ketchupBack?.currentStock, 3);

  const dupReversal = planCancelledOrderRecipeReversal({
    order: pizzaOrder('cancelled'),
    inventoryItems: afterDeduct,
    stockMovements: [...deducted.movements, ...reversal.movements],
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  assert.equal(dupReversal.status, 'duplicate_blocked');
  assert.equal(dupReversal.movements.length, 0);

  const earlyCancel = planCancelledOrderRecipeReversal({
    order: pizzaOrder('cancelled', 2, 'ord_early_cancel'),
    inventoryItems: inventory,
    stockMovements: [],
    actorEmail: 'admin@test.com',
    nowIso: NOW,
  });
  assert.equal(earlyCancel.status, 'nothing_to_return');
});

test('AI se inventory add: confirmation, record item quantity unit date kis ne', () => {
  const parsed = parseRomanUrduInventoryAdd('inventory mein 5 kilo cheese add karo', inventory, '2026-12-27');
  assert.equal(parsed.status, 'needs_confirmation');
  assert.equal(parsed.lines[0].deltaInStockUnit, 5);
  assert.equal(parsed.lines[0].stockBefore, 2);
  assert.equal(parsed.lines[0].stockAfter, 7);
  assert.match(parsed.confirmationText, /Save karoon/);

  const {movements, updatedInventory} = buildAiInventoryAddMovements({
    lines: parsed.lines,
    actorEmail: 'admin@test.com',
    nowIso: NOW,
    idempotencyKey: 'test-add-1',
    inventoryItems: inventory,
  });
  assert.equal(movements.length, 1);
  assert.equal(movements[0].type, 'purchase');
  assert.equal(movements[0].quantityDelta, 5);
  assert.equal(movements[0].actorEmail, 'admin@test.com');
  assert.match(movements[0].notes || '', /5 kg add/);
  assert.match(movements[0].notes || '', /tareekh 2026-12-27/);
  assert.match(movements[0].notes || '', /kis ne add kiya: admin@test\.com/);
  assert.equal(updatedInventory[0].currentStock, 7);
  // Wahi idempotency key dobara: wahi movement ID, duplicate record nahi banta
  const again = buildAiInventoryAddMovements({
    lines: parsed.lines,
    actorEmail: 'admin@test.com',
    nowIso: NOW,
    idempotencyKey: 'test-add-1',
    inventoryItems: inventory,
  });
  assert.equal(again.movements[0].id, movements[0].id);

  const adhoora = parseRomanUrduInventoryAdd('inventory mein cheese add karo', inventory);
  assert.equal(adhoora.status, 'needs_clarification');
});

test('kam stock daily lani list number ke saath', () => {
  const rows = buildDailyShoppingList(inventory);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Maida');
  assert.equal(rows[0].currentStock, 0.4);
  assert.equal(rows[0].minThreshold, 5);
  assert.equal(rows[0].deficit, 4.6);
  assert.equal(rows[0].suggestedQty, 5);
  const text = formatDailyShoppingListRomanUrdu(rows, '2026-12-27');
  assert.match(text, /Daily lani list 2026-12-27/);
  assert.match(text, /Maida/);
});

test('Counter Waiter ko inventory recipe rok, sirf Admin', () => {
  assert.equal(canAccessInventoryRecords('admin'), true);
  assert.equal(canAccessInventoryRecords('owner'), true);
  assert.equal(canAccessInventoryRecords('counter'), false);
  assert.equal(canAccessInventoryRecords('waiter'), false);
  assert.equal(canAccessInventoryRecords('kitchen'), false);
  assert.equal(canAccessInventoryRecords('manager'), false);
  assert.equal(canAccessInventoryRecords('cashier'), false);

  const action = parseLocalPosCommand(
    'Chicken Pizza mein 200 gram cheese lagti hai recipe yaad rakho',
    menuItems,
    [],
    [],
    inventory,
  );
  assert.equal(action?.type, 'train_recipe');

  for (const role of ['counter', 'waiter', 'kitchen', 'manager', 'cashier']) {
    const plan = evaluateAgentActionPlan({
      action: action!,
      rawPrompt: 'Chicken Pizza mein 200 gram cheese lagti hai recipe yaad rakho',
      actorUid: 'u1',
      role,
      isOwner: false,
      tables: [],
      orders: [],
      menuItems,
      riders: [],
      settings: {} as never,
      inventoryItems: inventory,
    });
    assert.equal(plan.status, 'denied', `${role} denied hona chahiye`);
  }

  const adminPlan = evaluateAgentActionPlan({
    action: action!,
    rawPrompt: 'Chicken Pizza mein 200 gram cheese lagti hai recipe yaad rakho',
    actorUid: 'u1',
    role: 'admin',
    isOwner: false,
    tables: [],
    orders: [],
    menuItems,
    riders: [],
    settings: {} as never,
    inventoryItems: inventory,
  });
  assert.equal(adminPlan.status, 'needs_confirmation');
  assert.match(adminPlan.confirmationPrompt || '', /200 g/);
});

test('AI execute: confirmation ke baad recipe save aur inventory add record', async () => {
  const savedRecipes: Record<string, MenuRecipe> = {};
  const savedMovements: StockMovement[] = [];
  const storage = {
    writeAuditLog: async () => {},
    saveMenuRecipeTx: async ({dish, lines}: {dish: {id: string; name: string}; lines: MenuRecipe['ingredients']}) => {
      savedRecipes[dish.id] = mergeRecipeTraining(savedRecipes[dish.id], dish, lines, 'admin@test.com', NOW);
      return {ok: true};
    },
    addInventoryStockTx: async ({movements}: {movements: StockMovement[]}) => {
      savedMovements.push(...movements);
      return {ok: true};
    },
  } as unknown as AgentStoragePort;

  const trainAction = parseLocalPosCommand(
    'Chicken Pizza mein 200 gram cheese, 50 ml ketchup lagti hai recipe train karo',
    menuItems,
    [],
    [],
    inventory,
  )!;
  const trainPlan = evaluateAgentActionPlan({
    action: {...trainAction, confirmed: true},
    rawPrompt: 'Chicken Pizza mein 200 gram cheese, 50 ml ketchup lagti hai recipe train karo',
    actorUid: 'u1',
    role: 'admin',
    isOwner: false,
    tables: [],
    orders: [],
    menuItems,
    riders: [],
    settings: {} as never,
    inventoryItems: inventory,
  });
  const receipt = await executeAgentPlan(
    {...trainPlan, status: 'ready'},
    {
      plan: trainPlan,
      rawPrompt: 'recipe train',
      actorEmail: 'admin@test.com',
      actorRole: 'admin',
      settings: {} as never,
      orders: [],
      tables: [],
      expenses: [],
      menuItems,
      inventoryItems: inventory,
      riders: [],
      printerStatus: {serialConnected: false, serialName: null, bridgeOnline: false, directHardwareReady: false, modeLabel: 'Manual'},
    },
    storage,
  );
  assert.equal(receipt.blocked, undefined);
  assert.equal(savedRecipes.pizza_chk.ingredients.length, 2);

  const addAction = parseLocalPosCommand('inventory mein 5 kilo cheese add karo', menuItems, [], [], inventory)!;
  assert.equal(addAction.type, 'add_inventory_stock');
  const addPlan = evaluateAgentActionPlan({
    action: {...addAction, confirmed: true},
    rawPrompt: 'inventory mein 5 kilo cheese add karo',
    actorUid: 'u1',
    role: 'admin',
    isOwner: false,
    tables: [],
    orders: [],
    menuItems,
    riders: [],
    settings: {} as never,
    inventoryItems: inventory,
  });
  const addReceipt = await executeAgentPlan(
    {...addPlan, status: 'ready'},
    {
      plan: addPlan,
      rawPrompt: 'inventory add',
      actorEmail: 'admin@test.com',
      actorRole: 'admin',
      settings: {} as never,
      orders: [],
      tables: [],
      expenses: [],
      menuItems,
      inventoryItems: inventory,
      riders: [],
      printerStatus: {serialConnected: false, serialName: null, bridgeOnline: false, directHardwareReady: false, modeLabel: 'Manual'},
    },
    storage,
  );
  assert.equal(addReceipt.blocked, undefined);
  assert.equal(savedMovements.length, 1);
  assert.equal(savedMovements[0].quantityDelta, 5);
});

test('migration 0011 sirf file, Admin-only policy, data delete nahi', () => {
  const sql = readFileSync(
    new URL('../../supabase/migrations/0011_recipe_inventory_admin_only.sql', import.meta.url),
    'utf8',
  );
  assert.match(sql, /menu_recipes/);
  assert.match(sql, /recipe_stock_movements|stock_movements/);
  assert.doesNotMatch(sql, /drop table|delete from|truncate/i);
});
