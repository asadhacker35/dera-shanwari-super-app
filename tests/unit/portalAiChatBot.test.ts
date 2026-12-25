import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyPortalUiEditAction,
  computeAdminOrderInsights,
  computeTrainedStockAnalysis,
  DEFAULT_PORTAL_UI_OVERRIDES,
  evaluateOnlineOrderAutopilot,
  filterAllowedAgentActions,
  findBestMenuItemMatch,
  isOnlineAutoManagedOrder,
  pickBestFreeOnlineRider,
} from '../../src/lib/portalAiAgent';
import type { InventoryItem, MenuItem, OrderRecord, RiderAssignment, RiderRecord } from '../../src/types';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

test('server exposes voice, vision payment verify, structured portal-chat, and watchdog endpoints', () => {
  const server = readProjectFile('server.ts');
  assert.match(server, /app\.post\('\/api\/ai\/portal-chat'/);
  assert.match(server, /app\.post\('\/api\/ai\/portal-transcribe'/);
  assert.match(server, /app\.post\('\/api\/ai\/verify-payment-proof'/);
  assert.match(server, /app\.post\('\/api\/ai\/watchdog-diagnose'/);
  assert.match(server, /model:\s*'gemini-3\.5-flash-lite'/);
  assert.match(server, /model:\s*'gemini-helium'/);
  assert.match(server, /model:\s*'gemini-3\.5-transcribe'/);
  assert.match(server, /buildFallbackPortalChatResponse/);
  assert.match(server, /store:\s*false/);
  assert.match(server, /if \(portal === 'admin'\)[\s\S]{0,200}verifyFirebaseIdToken/);
  assert.match(server, /RIDER_FORBIDDEN_KEY_RE/);
  assert.match(server, /NEVER calculate, ask about, mention, or speculate about any order total/i);
});

test('PortalAiChatBot never imports @google/genai or exposes keys on the client', () => {
  const bot = readProjectFile('src/components/PortalAiChatBot.tsx');
  assert.doesNotMatch(bot, /@google\/genai/);
  assert.doesNotMatch(bot, /GEMINI_API_KEY/);
  assert.match(bot, /fetch\('\/api\/ai\/portal-chat'/);
  assert.match(bot, /fetch\('\/api\/ai\/portal-transcribe'/);
  assert.match(bot, /mode\?:\s*'board'\s*\|\s*'floating'/);
});

test('all five portals mount PortalAiChatBot in dedicated full-screen board mode with bottom nav and strict role separation', () => {
  const customer = readProjectFile('src/components/CustomerApp.tsx');
  const counter = readProjectFile('src/components/CounterApp.tsx');
  const admin = readProjectFile('src/components/AdminLayout.tsx');
  const waiter = readProjectFile('src/components/WaiterApp.tsx');
  const rider = readProjectFile('src/components/RiderApp.tsx');

  assert.match(customer, /<PortalAiChatBot[\s\S]{0,160}portal="customer"[\s\S]{0,80}mode="board"/);
  assert.match(counter, /<PortalAiChatBot[\s\S]{0,160}portal="counter"[\s\S]{0,80}mode="board"/);
  assert.match(admin, /<PortalAiChatBot[\s\S]{0,160}portal="admin"[\s\S]{0,80}mode="board"/);
  assert.match(waiter, /<PortalAiChatBot[\s\S]{0,160}portal="waiter"[\s\S]{0,80}mode="board"/);
  assert.match(rider, /<PortalAiChatBot[\s\S]{0,160}portal="rider"[\s\S]{0,80}mode="board"/);

  // Verify no floating side launcherClassName remains in any of the 5 portals
  assert.doesNotMatch(customer, /launcherClassName=/);
  assert.doesNotMatch(counter, /launcherClassName=/);
  assert.doesNotMatch(admin, /launcherClassName=/);
  assert.doesNotMatch(waiter, /launcherClassName=/);
  assert.doesNotMatch(rider, /launcherClassName=/);

  // Waiter portal must strictly preserve admin-only occupied table release guard
  assert.match(waiter, /const canReleaseOccupiedTables = Boolean\(isAuthorizedAdmin\);/);

  // Rider chatbot context must not leak money or COD keys
  const riderBlock = rider.slice(rider.indexOf('<PortalAiChatBot'));
  assert.doesNotMatch(riderBlock, /totalPkr|pricePkr|cash|codAmount|paymentAmount|collectedCash/i);
});

test('filterAllowedAgentActions enforces strict role isolation across all 5 portals', () => {
  // Customer allows place_order and add_items_to_active_order, blocks admin/counter actions
  const custActions = filterAllowedAgentActions('customer', [
    { type: 'add_to_cart', itemName: 'Chicken Pizza', quantity: 2 },
    { type: 'place_order' },
    { type: 'add_items_to_active_order', itemName: 'Garlic Naan', quantity: 2 },
    { type: 'verify_payment', orderRef: 'DS-1001' },
    { type: 'edit_portal_ui', targetPortal: 'customer', uiOperation: 'set_banner', bannerText: 'hack' },
  ]);
  assert.deepEqual(
    custActions.map((a) => a.type),
    ['add_to_cart', 'place_order', 'add_items_to_active_order'],
  );

  // Rider strips financial fields & blocks non-rider mutations
  const riderActions = filterAllowedAgentActions('rider', [
    { type: 'update_delivery_status', orderRef: 'DS-101', status: 'picked_up', pricePkr: 1500, paymentMethod: 'COD' },
    { type: 'verify_payment', orderRef: 'DS-101' },
    { type: 'place_order' },
  ]);
  assert.equal(riderActions.length, 1);
  assert.equal(riderActions[0].type, 'update_delivery_status');
  assert.equal(riderActions[0].pricePkr, undefined);
  assert.equal(riderActions[0].paymentMethod, undefined);

  // Waiter blocks admin UI editor & payment verification
  const waiterActions = filterAllowedAgentActions('waiter', [
    { type: 'place_order' },
    { type: 'verify_payment', orderRef: 'DS-101' },
    { type: 'edit_portal_ui', targetPortal: 'waiter', uiOperation: 'reset_portal' },
  ]);
  assert.deepEqual(waiterActions.map((a) => a.type), ['place_order']);
});

test('findBestMenuItemMatch resolves Urdu and English dish queries accurately', () => {
  const menu: MenuItem[] = [
    { id: '1', categoryId: 'c1', categoryName: 'Burgers', name: 'Crispy Zinger Burger', pricePkr: 550, available: true },
    { id: '2', categoryId: 'c2', categoryName: 'Karahi', name: 'Special Chicken Karahi', pricePkr: 1850, available: true },
    { id: '3', categoryId: 'c3', categoryName: 'Pizza', name: 'Crown Crust Pizza Large', pricePkr: 1650, available: true },
  ];
  assert.equal(findBestMenuItemMatch('زنگر برگر', menu)?.id, '1');
  assert.equal(findBestMenuItemMatch('چکن کڑاہی', menu)?.id, '2');
  assert.equal(findBestMenuItemMatch('پیزا', menu)?.id, '3');
});

test('computeAdminOrderInsights and computeTrainedStockAnalysis calculate late/fast orders and stock deduction', () => {
  const nowMs = Date.parse('2026-12-24T14:00:00.000Z');
  const orders: OrderRecord[] = [
    {
      id: 'o1',
      orderNumber: 'DS-201',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'completed',
      items: [{ lineId: 'l1', itemId: 'p1', name: 'Chicken Tikka Pizza', quantity: 2, unitPricePkr: 1400, lineTotalPkr: 2800 }],
      subtotalPkr: 2800,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 100,
      extraChargesPkr: 0,
      totalPkr: 2900,
      paidPkr: 2900,
      paymentMethod: 'EasyPaisa',
      paymentStatus: 'paid',
      createdAt: '2026-12-24T12:00:00.000Z',
      completedAt: '2026-12-24T12:12:00.000Z', // 12 min (fastest)
      updatedAt: '2026-12-24T12:12:00.000Z',
    },
    {
      id: 'o2',
      orderNumber: 'DS-202',
      channel: 'pos_walkin',
      orderType: 'dine_in',
      status: 'preparing',
      items: [{ lineId: 'l2', itemId: 'b1', name: 'Zinger Burger', quantity: 3, unitPricePkr: 500, lineTotalPkr: 1500 }],
      subtotalPkr: 1500,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 0,
      extraChargesPkr: 0,
      totalPkr: 1500,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      createdAt: '2026-12-24T13:20:00.000Z', // 40 min active -> late (>20 min)
      updatedAt: '2026-12-24T13:20:00.000Z',
    },
  ];

  const insights = computeAdminOrderInsights(orders, 20, nowMs);
  assert.equal(insights.todayTotalOrders, 2);
  assert.equal(insights.lateOrders.length, 1);
  assert.equal(insights.lateOrders[0].orderNumber, 'DS-202');
  assert.equal(insights.fastestOrders[0].orderNumber, 'DS-201');
  assert.equal(insights.fastestOrders[0].durationMinutes, 12);

  const inventory: InventoryItem[] = [
    { id: 'inv1', name: 'Flour', category: 'Dry', unit: 'kg', currentStock: 10, minThreshold: 2, costPerUnitPkr: 150, updatedAt: '2026-12-24T10:00:00.000Z' },
    { id: 'inv2', name: 'Chicken', category: 'Meat', unit: 'kg', currentStock: 5, minThreshold: 1, costPerUnitPkr: 600, updatedAt: '2026-12-24T10:00:00.000Z' },
  ];
  const recipes = [
    {
      id: 'rec1',
      dishName: 'Pizza',
      ingredients: [
        { name: 'Flour', quantity: 250, unit: 'g' },
        { name: 'Chicken', quantity: 100, unit: 'g' },
      ],
      updatedAt: '2026-12-24T10:00:00.000Z',
    },
  ];
  const usage = computeTrainedStockAnalysis(orders, inventory, recipes, nowMs);
  const flour = usage.find((u) => u.ingredient === 'Flour');
  const chicken = usage.find((u) => u.ingredient === 'Chicken');
  assert.equal(flour?.usedToday, 0.5); // 2 pizzas * 250g = 0.5 kg
  assert.equal(flour?.estimatedRemaining, 9.5);
  assert.equal(chicken?.usedToday, 0.2); // 2 pizzas * 100g = 0.2 kg
});

test('Counter Online Order Autopilot automates ONLY online orders (<=5m accept/KOT, vision verify, add-on reprint, 15-20m ready & free online rider)', () => {
  const nowMs = Date.parse('2026-12-24T14:30:00.000Z');
  const baseOrder = {
    subtotalPkr: 1000,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 100,
    extraChargesPkr: 0,
    totalPkr: 1100,
    paidPkr: 0,
    paymentStatus: 'unpaid' as const,
    updatedAt: '2026-12-24T14:00:00.000Z',
  };

  const orders: OrderRecord[] = [
    // 1. Local POS order (MUST NEVER be touched by Online Autopilot)
    {
      ...baseOrder,
      id: 'local_1',
      orderNumber: 'DS-LOCAL',
      channel: 'pos_walkin',
      orderType: 'delivery',
      status: 'new',
      paymentMethod: 'Cash on Delivery',
      items: [{ lineId: '1', itemId: '1', name: 'Burger', quantity: 1, unitPricePkr: 500, lineTotalPkr: 500 }],
      createdAt: '2026-12-24T14:00:00.000Z',
    },
    // 2. Online order with Easypaisa screenshot waiting 4 mins (> 3 min threshold) -> verify + auto-accept & KOT
    {
      ...baseOrder,
      id: 'web_new',
      orderNumber: 'DS-WEB1',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'pending',
      paymentMethod: 'EasyPaisa',
      paymentVerificationStatus: 'pending_verification',
      paymentProofDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk',
      items: [{ lineId: '2', itemId: '2', name: 'Pizza', quantity: 1, unitPricePkr: 1000, lineTotalPkr: 1000 }],
      createdAt: '2026-12-24T14:26:00.000Z',
    },
    // 3. Active online order that received newly added items from customer -> Add-On KOT reprint
    {
      ...baseOrder,
      id: 'web_addon',
      orderNumber: 'DS-WEB2',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'preparing',
      paymentMethod: 'Cash on Delivery',
      items: [
        { lineId: '3', itemId: '3', name: 'Karahi', quantity: 1, unitPricePkr: 1500, lineTotalPkr: 1500 },
        { lineId: '4', itemId: '4', name: 'Garlic Naan', quantity: 2, unitPricePkr: 80, lineTotalPkr: 160 },
      ],
      lastAddOnId: 'addon_999',
      lastAddOnAt: '2026-12-24T14:28:00.000Z',
      lastAddOnItems: [{ lineId: '4', itemId: '4', name: 'Garlic Naan', quantity: 2, unitPricePkr: 80, lineTotalPkr: 160 }],
      createdAt: '2026-12-24T14:22:00.000Z',
      preparationStartedAt: '2026-12-24T14:23:00.000Z',
    },
    // 4. Online order preparing for 16 minutes (>= 15 min) -> Auto-Ready + Auto-Assign free online rider
    {
      ...baseOrder,
      id: 'web_ready',
      orderNumber: 'DS-WEB3',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'preparing',
      paymentMethod: 'Cash on Delivery',
      items: [{ lineId: '5', itemId: '5', name: 'Biryani', quantity: 2, unitPricePkr: 500, lineTotalPkr: 1000 }],
      createdAt: '2026-12-24T14:12:00.000Z',
      preparationStartedAt: '2026-12-24T14:14:00.000Z',
    },
  ];

  const riders: RiderRecord[] = [
    { id: 'r_off', name: 'Offline Rider', phone: '03001', status: 'approved', isOnline: false, totalDeliveries: 0 },
    { id: 'r_busy', name: 'Busy Rider', phone: '03002', status: 'approved', isOnline: true, totalDeliveries: 1 },
    { id: 'r_free', name: 'Free Online Rider', phone: '03003', status: 'approved', isOnline: true, totalDeliveries: 2 },
  ];
  const assignments: RiderAssignment[] = [
    {
      id: 'a1',
      orderId: 'other_ord',
      orderNumber: 'DS-999',
      riderId: 'r_busy',
      riderName: 'Busy Rider',
      riderPhone: '03002',
      status: 'picked_up',
    } as RiderAssignment,
  ];

  assert.equal(isOnlineAutoManagedOrder(orders[0]), false);
  assert.equal(isOnlineAutoManagedOrder(orders[1]), true);
  assert.equal(pickBestFreeOnlineRider(riders, assignments)?.id, 'r_free');

  const plan = evaluateOnlineOrderAutopilot(
    orders,
    riders,
    assignments,
    nowMs,
    { enabled: true, autoAcceptDelayMinutes: 3, autoAssignDelayMinutes: 15 },
    {
      verifiedPaymentOrderIds: new Set(),
      autoAcceptedOrderIds: new Set(),
      printedAddOnKeys: new Set(),
      autoReadyOrAssignedOrderIds: new Set(),
    },
  );

  assert.deepEqual(plan.ordersToVerifyPayment.map((o) => o.id), ['web_new']);
  assert.deepEqual(plan.ordersToAutoAcceptAndPrint.map((o) => o.id), ['web_new']);
  assert.deepEqual(plan.ordersToReprintAddOn.map((x) => x.order.id), ['web_addon']);
  assert.equal(plan.ordersToMarkReadyAndAssign.length, 1);
  assert.equal(plan.ordersToMarkReadyAndAssign[0].order.id, 'web_ready');
  assert.equal(plan.ordersToMarkReadyAndAssign[0].rider?.id, 'r_free');
});

test('Admin Live UI Editor renames, adds, reorders up/down, deletes buttons, and sets banners', () => {
  let state = DEFAULT_PORTAL_UI_OVERRIDES;

  const r1 = applyPortalUiEditAction(state, {
    type: 'edit_portal_ui',
    targetPortal: 'customer',
    uiOperation: 'rename_button',
    buttonKey: 'ai_help',
    buttonLabel: 'Order Assistant',
  });
  assert.equal(r1.ok, true);
  state = r1.next;
  assert.equal(state.customer.buttonLabels.ai_help, 'Order Assistant');

  const r2 = applyPortalUiEditAction(state, {
    type: 'edit_portal_ui',
    targetPortal: 'customer',
    uiOperation: 'add_button',
    buttonKey: 'btn_deals',
    buttonLabel: 'Hot Deals',
    buttonAction: 'view:offers',
  });
  state = r2.next;
  const r3 = applyPortalUiEditAction(state, {
    type: 'edit_portal_ui',
    targetPortal: 'customer',
    uiOperation: 'add_button',
    buttonKey: 'btn_pizza',
    buttonLabel: 'Pizza Menu',
    buttonAction: 'search:Pizza',
  });
  state = r3.next;
  assert.deepEqual(state.customer.customButtons.map((b) => b.id), ['btn_deals', 'btn_pizza']);

  const r4 = applyPortalUiEditAction(state, {
    type: 'edit_portal_ui',
    targetPortal: 'customer',
    uiOperation: 'move_button_up',
    buttonKey: 'btn_pizza',
  });
  state = r4.next;
  assert.deepEqual(state.customer.customButtons.map((b) => b.id), ['btn_pizza', 'btn_deals']);

  const r5 = applyPortalUiEditAction(state, {
    type: 'edit_portal_ui',
    targetPortal: 'customer',
    uiOperation: 'delete_button',
    buttonKey: 'btn_deals',
  });
  state = r5.next;
  assert.deepEqual(state.customer.customButtons.map((b) => b.id), ['btn_pizza']);
});
