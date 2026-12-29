import test from 'node:test';
import assert from 'node:assert/strict';
import {computeTodaySale, detectAdminDailyQuestion} from '../../src/lib/adminDailyAgent.ts';
import {
  buildAiInventoryAddMovements,
  buildDailyShoppingList,
  canAccessInventoryRecords,
  convertRecipeQtyToStockUnit,
  parseRomanUrduInventoryAdd,
  planOrderRecipeDeduction,
} from '../../src/lib/inventoryRecipeEngine.ts';
import {
  evaluateAgentActionPlan,
  executeAgentPlan,
  parseLocalPosCommand,
  type AgentStoragePort,
} from '../../src/lib/aiAgentEngine.ts';
import {
  buildEveningReportData,
  getWhatsAppAdminConfig,
  handleWhatsAppAdminWebhook,
  type WhatsAppFetch,
} from '../../server/whatsappAdminAgent.ts';

// J5 bari final team, 27 Dec 2026. Har test asal bug ka saboot hai jo
// pehle chala kar sabit kiya gaya tha, phir theek kiya gaya.

const TODAY = '2026-12-27';
const order = (status: string, totalPkr: number, extra: Record<string, unknown> = {}) =>
  ({
    id: `ord_${status}_${totalPkr}`,
    orderNumber: status,
    status,
    totalPkr,
    paidPkr: 0,
    createdAt: '2026-12-27T10:00:00.000Z',
    items: [],
    ...extra,
  }) as never;

const inventory = [
  {id: 'cheese', name: 'Cheese', category: 'Dairy', currentStock: 2, minThreshold: 1, unit: 'kg', costPerUnitPkr: 0},
  {id: 'ketchup', name: 'Ketchup', category: 'Sauce', currentStock: 3, minThreshold: 1, unit: 'ltr', costPerUnitPkr: 0},
] as never[];
const menuItems = [{id: 'pizza_chk', name: 'Chicken Pizza'}] as never[];

test('J5 sale: rejected order sale mein nahi ginta, English lani sawal pakarta hai', () => {
  const sale = computeTodaySale(
    [order('completed', 1000), order('rejected', 5000), order('cancelled', 7000)],
    TODAY,
  );
  assert.equal(sale.orderCount, 1);
  assert.equal(sale.netPkr, 1000);
  assert.equal(sale.cancelledCount, 2);
  assert.equal(detectAdminDailyQuestion('What should I buy today?'), 'shopping_list');
  assert.equal(detectAdminDailyQuestion('Show the purchase list'), 'shopping_list');
});

test('J5 inventory add: wahi item do dafa aik line, aik movement, stock jama', () => {
  const parsed = parseRomanUrduInventoryAdd(
    'inventory mein 5 kilo cheese aur 3 kilo cheese add karo',
    inventory as never,
    TODAY,
  );
  assert.equal(parsed.status, 'needs_confirmation');
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].deltaInStockUnit, 8);
  assert.equal(parsed.lines[0].stockBefore, 2);
  assert.equal(parsed.lines[0].stockAfter, 10);
  const built = buildAiInventoryAddMovements({
    lines: parsed.lines,
    actorEmail: 'admin@test.com',
    nowIso: '2026-12-27T10:00:00.000Z',
    idempotencyKey: 'j5-add',
    inventoryItems: inventory as never,
  });
  assert.equal(built.movements.length, 1);
  assert.equal(built.movements[0].quantityDelta, 8);
  assert.equal(built.updatedInventory[0].currentStock, 10);
});

test('J5 lani list: threshold set na ho to farzi lana nahi, had par kitna andaza nahi', () => {
  const rows = buildDailyShoppingList([
    {id: 'x', name: 'NoThresh', currentStock: 0, unit: 'kg'},
    {id: 'y', name: 'AtHad', currentStock: 5, minThreshold: 5, unit: 'kg'},
    {id: 'z', name: 'Minus', currentStock: -2, minThreshold: 0, unit: 'kg'},
  ] as never);
  assert.deepEqual(rows.map((r) => r.name).sort(), ['AtHad', 'Minus']);
  assert.equal(rows.find((r) => r.name === 'AtHad')?.suggestedQty, 0);
  assert.equal(rows.find((r) => r.name === 'Minus')?.suggestedQty, 2);
});

test('J5 recipe minus: unit mismatch par partial minus band, unknown unit andaza nahi', () => {
  assert.equal(convertRecipeQtyToStockUnit(200, 'g', 'dozen'), 0);
  assert.equal(canAccessInventoryRecords('counter', true), false);
  assert.equal(canAccessInventoryRecords('admin', false), true);
  const recipes = {
    pizza_chk: {
      menuItemId: 'pizza_chk',
      menuItemName: 'Chicken Pizza',
      ingredients: [
        {inventoryItemId: 'cheese', ingredientName: 'Cheese', qtyPerUnit: 200, unit: 'g'},
        {inventoryItemId: 'ketchup', ingredientName: 'Ketchup', qtyPerUnit: 50, unit: 'ml'},
      ],
      updatedAt: '',
    },
  } as never;
  const badInventory = [
    {id: 'cheese', name: 'Cheese', currentStock: 2, minThreshold: 1, unit: 'kg'},
    {id: 'ketchup', name: 'Ketchup', currentStock: 10, minThreshold: 1, unit: 'pcs'},
  ] as never[];
  const plan = planOrderRecipeDeduction({
    order: {
      id: 'ord_j5',
      orderNumber: 'J5-1',
      status: 'ready',
      items: [{itemId: 'pizza_chk', name: 'Chicken Pizza', quantity: 1}],
    } as never,
    recipes,
    inventoryItems: badInventory as never,
    stockMovements: [],
    actorEmail: 'admin@test.com',
    nowIso: '2026-12-27T10:00:00.000Z',
  });
  assert.equal(plan.status, 'blocked_incomplete');
  assert.equal(plan.movements.length, 0);
  assert.match(plan.summaryText, /minus nahi hua/);
});

test('J5 execute gate: Counter train nahi kar sakta, confirmation baghair save nahi', async () => {
  let saves = 0;
  const storage = {
    writeAuditLog: async () => {},
    saveMenuRecipeTx: async () => { saves += 1; return {ok: true}; },
    addInventoryStockTx: async () => { saves += 1; return {ok: true}; },
  } as unknown as AgentStoragePort;
  const action = parseLocalPosCommand(
    'Chicken Pizza mein 200 gram cheese lagti hai recipe train karo',
    menuItems as never,
    [],
    [],
    inventory as never,
  )!;
  const ctx = (actorRole: string) => ({
    plan: undefined as never,
    rawPrompt: 'recipe train',
    actorEmail: 'x@test.com',
    actorRole,
    settings: {} as never,
    orders: [],
    tables: [],
    expenses: [],
    menuItems: menuItems as never,
    inventoryItems: inventory as never,
    riders: [],
    printerStatus: {serialConnected: false, serialName: null, bridgeOnline: false, directHardwareReady: false, modeLabel: 'Manual'},
  });
  // Plan seedha ready bana kar evaluate gate paar karne ki koshish, Counter.
  const counterPlan = evaluateAgentActionPlan({
    action: {...action, confirmed: true},
    rawPrompt: 'recipe train',
    actorUid: 'u2',
    role: 'admin',
    isOwner: false,
    tables: [], orders: [], menuItems: menuItems as never, riders: [],
    settings: {} as never, inventoryItems: inventory as never,
  });
  const counterReceipt = await executeAgentPlan(
    {...counterPlan, status: 'ready'},
    ctx('counter'),
    storage,
  );
  assert.equal(counterReceipt.denied, true);
  assert.equal(saves, 0);
  // Admin lekin confirmation nahi.
  const unconfirmed = evaluateAgentActionPlan({
    action,
    rawPrompt: 'recipe train',
    actorUid: 'u1',
    role: 'admin',
    isOwner: false,
    tables: [], orders: [], menuItems: menuItems as never, riders: [],
    settings: {} as never, inventoryItems: inventory as never,
  });
  assert.equal(unconfirmed.status, 'needs_confirmation');
  const blockedReceipt = await executeAgentPlan(
    {...unconfirmed, status: 'ready'},
    ctx('admin'),
    storage,
  );
  assert.equal(blockedReceipt.blocked, true);
  assert.equal(saves, 0);
});

test('J5 WhatsApp sham report: rejected bahir, refund ghata, threshold baghair low nahi, farzi late nahi', () => {
  const report = buildEveningReportData({
    orders: [
      order('completed', 1000),
      order('rejected', 5000),
      order('completed', 2000, {id: 'ord_refund', refundedPkr: 500}),
      // Kitchen 45 minute lekin target record mein nahi, late label nahi.
      order('ready', 100, {
        id: 'ord_slow_no_target',
        createdAt: '2026-12-27T10:00:00.000Z',
        acceptedAt: '2026-12-27T10:01:00.000Z',
        preparationStartedAt: '2026-12-27T10:01:00.000Z',
        readyAt: '2026-12-27T10:46:00.000Z',
      }),
    ] as never,
    inventory: [
      {name: 'NoThresh', currentStock: 0, unit: 'kg'},
      {name: 'BadStock', currentStock: 'x', minThreshold: 5, unit: 'kg'},
      {name: 'Chicken', currentStock: 2, minThreshold: 10, unit: 'kg'},
    ],
    dateKey: TODAY,
    now: new Date('2026-12-27T16:00:00.000Z'),
  });
  assert.equal(report.totalSalePkr, 2600);
  assert.equal(report.refundedPkr, 500);
  assert.equal(report.ordersCount, 3);
  assert.equal(report.cancelledCount, 1);
  assert.equal(report.lateKitchen.length, 0);
  assert.deepEqual(report.bringList, [{name: 'Chicken', kami: 8, unit: 'kg'}]);
});

test('J5 WhatsApp env ghalat value par band, webhook Admin message baad mein bhi pakarta hai', async () => {
  const bad = getWhatsAppAdminConfig({
    WHATSAPP_CLOUD_API_TOKEN: 'x'.repeat(20),
    WHATSAPP_PHONE_NUMBER_ID: 'abc',
    WHATSAPP_ADMIN_NUMBER: '123',
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'y'.repeat(12),
    WHATSAPP_APP_SECRET: 'z'.repeat(12),
  });
  assert.equal(bad.configured, false);
  assert.deepEqual(bad.missing, ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ADMIN_NUMBER']);

  const env = {
    WHATSAPP_CLOUD_API_TOKEN: 't'.repeat(20),
    WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_ADMIN_NUMBER: '0300 1112233',
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'v'.repeat(12),
    WHATSAPP_APP_SECRET: 's'.repeat(12),
  };
  let fetchCalls = 0;
  const fetchImpl: WhatsAppFetch = async (url) => {
    fetchCalls += 1;
    if (url.endsWith('/media')) return {ok: true, status: 200, json: async () => ({id: 'media_j5'})};
    return {ok: true, status: 200, json: async () => ({messages: [{id: 'wamid.j5'}]})};
  };
  const payload = {
    entry: [{
      changes: [{
        value: {
          messages: [
            {from: '923009998877', type: 'text', text: {body: 'sham report bhejo'}},
            {from: '923001112233', type: 'text', text: {body: 'sham report bhejo'}},
          ],
        },
      }],
    }],
  };
  const result = await handleWhatsAppAdminWebhook(payload, {
    env,
    fetchImpl,
    loadReportData: async () => ({orders: [order('completed', 1000)] as never, inventory: []}),
    now: new Date('2026-12-27T16:00:00.000Z'),
  });
  assert.equal(result.action, 'report_sent');
  assert.equal(fetchCalls, 2);
});
