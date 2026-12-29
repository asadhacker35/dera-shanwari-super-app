import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  answerAdminDailyQuestion,
  computeShoppingList,
  computeTodaySale,
  detectAdminDailyQuestion,
  evaluateAgentActionPlan,
  executeAgentPlan,
  type AgentStoragePort,
} from '../../src/lib/aiAgentEngine';
import type {InventoryItem, OrderRecord, RestaurantSettings} from '../../src/types';

const TODAY = '2026-12-27';
const NOW = new Date('2026-12-27T07:30:00.000Z');

function order(partial: Partial<OrderRecord>): OrderRecord {
  return {
    id: 'o',
    orderNumber: '100',
    channel: 'pos_walkin',
    orderType: 'dine_in',
    status: 'completed',
    items: [],
    subtotalPkr: 0,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 0,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'paid',
    createdAt: '2026-12-27T05:00:00.000Z',
    ...partial,
  } as OrderRecord;
}

const ORDERS: OrderRecord[] = [
  order({
    id: 'o1',
    orderNumber: '101',
    tableLabel: 'Table 2',
    tableId: 't2',
    status: 'ready',
    totalPkr: 2000,
    paidPkr: 2000,
    createdAt: '2026-12-27T05:00:00.000Z',
    readyAt: '2026-12-27T05:45:00.000Z',
    preparationTargetMinutes: 20,
  }),
  order({
    id: 'o2',
    orderNumber: '102',
    totalPkr: 1500,
    paidPkr: 1000,
    remainingBalancePkr: 500,
    paymentStatus: 'partial',
    createdAt: '2026-12-27T06:00:00.000Z',
    readyAt: '2026-12-27T06:08:00.000Z',
    preparationTargetMinutes: 20,
  }),
  order({id: 'o3', orderNumber: '103', status: 'cancelled', totalPkr: 9999, paidPkr: 0}),
  order({
    id: 'o4',
    orderNumber: '104',
    totalPkr: 5000,
    paidPkr: 5000,
    createdAt: '2026-12-26T05:00:00.000Z',
    readyAt: '2026-12-26T05:10:00.000Z',
  }),
  order({
    id: 'o5',
    orderNumber: '105',
    status: 'preparing',
    totalPkr: 800,
    paidPkr: 0,
    paymentStatus: 'unpaid',
    createdAt: '2026-12-27T07:00:00.000Z',
  }),
  order({
    id: 'o6',
    orderNumber: '106',
    status: 'delivered',
    orderType: 'delivery',
    totalPkr: 700,
    paidPkr: 700,
    createdAt: '2026-12-27T04:00:00.000Z',
  }),
];

const INVENTORY = [
  {id: 'i1', name: 'Cheese', category: 'Dairy', unit: 'kg', currentStock: 2, minThreshold: 5, costPerUnitPkr: 100, updatedAt: ''},
  {id: 'i2', name: 'Ketchup', category: 'Sauce', unit: 'ltr', currentStock: 10, minThreshold: 10, costPerUnitPkr: 50, updatedAt: ''},
  {id: 'i3', name: 'Chicken', category: 'Meat', unit: 'kg', currentStock: 20, minThreshold: 5, costPerUnitPkr: 300, updatedAt: ''},
  {id: 'i4', name: 'Flour', category: 'Dry', unit: 'kg', currentStock: 1, costPerUnitPkr: 10, updatedAt: ''},
  {id: 'i5', name: 'Sugar', category: 'Dry', unit: 'kg', currentStock: Number.NaN, minThreshold: 2, costPerUnitPkr: 10, updatedAt: ''},
] as unknown as InventoryItem[];

function ask(prompt: string, role = 'owner', isOwner = true) {
  return answerAdminDailyQuestion({
    prompt,
    role,
    isOwner,
    orders: ORDERS,
    inventoryItems: INVENTORY,
    todayKey: TODAY,
    now: NOW,
  });
}

test('daily sawal pehchan, recipe aur add hukum daily mein nahi phansta', () => {
  assert.equal(detectAdminDailyQuestion('Aaj kitni sale hui?'), 'today_sale');
  assert.equal(detectAdminDailyQuestion('Kaun sa order late hua?'), 'late_orders');
  assert.equal(detectAdminDailyQuestion('Kaun sa order sab se jaldi bana?'), 'fast_orders');
  assert.equal(detectAdminDailyQuestion('Inventory mein kya para hai?'), 'inventory');
  assert.equal(detectAdminDailyQuestion('Aaj kaun si cheez lani hai?'), 'shopping_list');
  assert.equal(detectAdminDailyQuestion('Aaj ka hisaab batao'), 'daily_summary');
  assert.equal(detectAdminDailyQuestion('Cheese 5 kg inventory mein add karo'), null);
  assert.equal(detectAdminDailyQuestion('Pizza recipe mein ketchup 30 ml save karo'), null);
  assert.equal(detectAdminDailyQuestion('Aaj ki sale ki PDF report bana do'), null);
});

test('aaj ki sale asal number se, cancel aur kal ka order bahir', () => {
  const sale = computeTodaySale(ORDERS, TODAY);
  assert.equal(sale.netPkr, 5000);
  assert.equal(sale.orderCount, 4);
  assert.equal(sale.cancelledCount, 1);
  assert.equal(sale.paidPkr, 3700);
  assert.equal(sale.remainingPkr, 1300);
  const answer = ask('Aaj kitni sale hui?');
  assert.equal(answer?.allowed, true);
  assert.match(answer?.text || '', /Rs 5,000/);
  assert.match(answer?.text || '', /Cancel\/reject order 1/);
});

test('late order asal minute aur target se, chal raha order bhi', () => {
  const answer = ask('Kaun sa order late hua?');
  assert.match(answer?.text || '', /Order #101/);
  assert.match(answer?.text || '', /45 minute/);
  assert.match(answer?.text || '', /25 minute late/);
  assert.match(answer?.text || '', /Order #105: 30 minute se chal raha hai/);
  assert.match(answer?.text || '', /1 order ka waqt record saaf nahi/);
});

test('jaldi bana order sab se kam minute wala pehle', () => {
  const answer = ask('Kaun sa order sab se jaldi bana?');
  const text = answer?.text || '';
  assert.ok(text.indexOf('Order #102') < text.indexOf('Order #101'));
  assert.match(text, /8 minute/);
});

test('inventory asal stock quantity unit ke saath', () => {
  const answer = ask('Inventory mein kya para hai?');
  assert.match(answer?.text || '', /Cheese: 2 kg/);
  assert.match(answer?.text || '', /KAM STOCK/);
  assert.match(answer?.text || '', /Chicken: 20 kg/);
  assert.match(answer?.text || '', /Flour: 1 kg \(threshold set nahi\)/);
  assert.match(answer?.text || '', /Sugar: stock record saaf nahi/);
});

test('lani list kam stock threshold se, threshold na ho to andaza nahi', () => {
  const list = computeShoppingList(INVENTORY);
  assert.deepEqual(list.rows.map((r) => r.name), ['Cheese', 'Ketchup']);
  assert.equal(list.rows[0].shortageToThreshold, 3);
  assert.deepEqual(list.noThresholdNames, ['Flour']);
  const answer = ask('Aaj kaun si cheez lani hai?');
  assert.match(answer?.text || '', /Cheese.*kam se kam 3 kg aur lao/);
  assert.match(answer?.text || '', /Ketchup.*andaza nahi lagaya/);
  assert.match(answer?.text || '', /threshold set nahi hai.*Flour/);
  assert.doesNotMatch(answer?.text || '', /Chicken.*lao/);
});

test('Counter Waiter Kitchen Rider Manager ko sale aur inventory jawab nahi milta', () => {
  for (const role of ['counter', 'waiter', 'kitchen', 'rider', 'manager', 'cashier', 'accountant']) {
    for (const prompt of ['Aaj kitni sale hui?', 'Inventory mein kya para hai?', 'Aaj kaun si cheez lani hai?']) {
      const answer = ask(prompt, role, false);
      assert.equal(answer?.allowed, false, `${role} ${prompt}`);
      assert.doesNotMatch(answer?.text || '', /5,000|Cheese|Chicken/);
    }
  }
  // Owner naam ka role lekin verified owner nahi, phir bhi band
  assert.equal(ask('Aaj kitni sale hui?', 'owner', false)?.allowed, false);
});

test('paisa confirmation ke baghair nahi, execute gate bhi rokta hai', async () => {
  const settings = {name: 'Dera Shanwari'} as unknown as RestaurantSettings;
  const tables = [
    {id: 't2', number: '2', floorId: 'f1', floorName: 'Ground', seats: 4, shape: 'square', status: 'occupied', activeOrderId: 'o1'},
  ] as never[];
  const settlePlan = evaluateAgentActionPlan({
    action: {type: 'settle_free_table', tableNumber: '2', paymentMethod: 'Cash'},
    rawPrompt: 'Table 2 settle kar do',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables,
    orders: ORDERS,
    menuItems: [],
    riders: [],
    settings,
  });
  assert.equal(settlePlan.status, 'needs_confirmation');
  assert.match(settlePlan.confirmationPrompt || '', /Rs 2,000/);

  const verifyPlan = evaluateAgentActionPlan({
    action: {type: 'verify_payment', paymentAction: 'approve', orderQuery: '101'},
    rawPrompt: 'Order 101 payment approve kar do',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables,
    orders: ORDERS,
    menuItems: [],
    riders: [],
    settings,
  });
  assert.equal(verifyPlan.status, 'needs_confirmation');

  let writes = 0;
  const storage = {
    writeAuditLog: async () => undefined,
    settleTableTx: async () => {
      writes += 1;
      return {ok: true};
    },
  } as unknown as AgentStoragePort;
  const receipt = await executeAgentPlan(
    settlePlan,
    {
      plan: settlePlan,
      rawPrompt: 'Table 2 settle kar do',
      actorEmail: 'owner@example.com',
      actorRole: 'owner',
      settings,
      orders: ORDERS,
      tables: tables as never,
      expenses: [],
      menuItems: [],
      inventoryItems: INVENTORY,
      riders: [],
      printerStatus: {serialConnected: false, serialName: null, bridgeOnline: false, directHardwareReady: false, modeLabel: 'Manual'},
    },
    storage,
  );
  assert.equal(receipt.blocked, true);
  assert.equal(writes, 0);
});

test('reset ghalat scope par blocked, sab zero wala raasta band', () => {
  const plan = evaluateAgentActionPlan({
    action: {type: 'reset_records', resetScope: 'galat_scope' as never, confirmed: true},
    rawPrompt: 'reset kar do',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: [],
    orders: [],
    menuItems: [],
    riders: [],
    settings: {name: 'Dera Shanwari'} as unknown as RestaurantSettings,
  });
  assert.equal(plan.status, 'blocked');
});

test('UI daily jawab local deta hai, voice sendCommand se judta hai, snapshot mein phone email nahi', () => {
  const view = readFileSync(new URL('../../src/components/AiAgentView.tsx', import.meta.url), 'utf8');
  assert.match(view, /answerAdminDailyQuestion\(\{/);
  assert.match(view, /speakReply\(dailyAnswer\.text\)/);
  assert.match(view, /void sendCommand\(transcript\)/);
  assert.doesNotMatch(view, /customerPhone: o\.customerPhone/);
  assert.doesNotMatch(view, /phone: rs\.rider\.phone/);
  assert.doesNotMatch(view, /email: w\.email/);
  assert.doesNotMatch(view, /tid: o\.transactionId/);
  // Daily branch Gemini wali call se pehle hai
  assert.ok(view.indexOf('answerAdminDailyQuestion({') < view.indexOf("'/api/ai/manager'"));
});
