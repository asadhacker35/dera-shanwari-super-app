import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import test from 'node:test';
import {
  CommandIdempotencyGuard,
  evaluateAgentActionPlan,
  executeAgentPlan,
  isDeterministicFastPathEligible,
  parseLocalPosCommand,
  preprocessCommandText,
  type AgentStoragePort,
  type PrintOutcome,
  type PrinterStatusInfo,
  type UndoDescriptor,
} from '../src/lib/aiAgentEngine';
import type {
  AiActionLog,
  DiningTable,
  ExpenseRecord,
  InventoryItem,
  MenuItem,
  OrderRecord,
  RestaurantSettings,
  RiderRecord,
} from '../src/types';

function createFixtureState() {
  const settings: RestaurantSettings = {
    id: 'default',
    name: 'Dera Shanwari',
    urduName: 'ڈیرہ شنواری',
    descriptor: 'Restaurant & Fast Food',
    logoUrl: '',
    officialWhatsApp: '03001234567',
    phone: '03001234567',
    address: 'Main GT Road',
    openingHours: '12 PM - 1 AM',
    deliveryAreas: 'City',
    taxPercent: 0,
    defaultDeliveryFeePkr: 150,
    deliveryFeePresets: [100, 150, 200],
    allowCustomDeliveryFee: true,
    paymentMethods: ['Cash', 'EasyPaisa', 'JazzCash'],
    receiptFooter: 'Thank you!',
    prepTargetMinutes: 20,
    language: 'en',
    printerPaperWidth: '80mm',
    autoPrintOnAccept: false,
    autoPrintWebOrders: false,
    localBridgeUrl: 'http://127.0.0.1:18080',
  };

  const menuItems: MenuItem[] = [
    {
      id: 'item_zinger',
      categoryId: 'cat_ff',
      categoryName: 'Fast Food',
      name: 'Zinger Burger',
      urduName: 'زنگر برگر',
      description: 'Crispy zinger fillet burger',
      pricePkr: 550,
      available: true,
      department: 'Fast Food',
      sortOrder: 1,
    },
    {
      id: 'item_karahi',
      categoryId: 'cat_desi',
      categoryName: 'Karahi',
      name: 'Chicken Karahi',
      urduName: 'چکن کڑاہی',
      description: 'Fresh Shanwari chicken karahi',
      pricePkr: 1800,
      variants: [
        {id: 'v_half', name: 'Half', priceDeltaPkr: -800, pricePkr: 1000},
        {id: 'v_full', name: 'Full', priceDeltaPkr: 0, pricePkr: 1800},
      ],
      available: true,
      department: 'Pakistani Food',
      sortOrder: 2,
    },
    {
      id: 'item_naan',
      categoryId: 'cat_tandoor',
      categoryName: 'Tandoor',
      name: 'Garlic Naan',
      urduName: 'گارلک نان',
      description: 'Fresh tandoor garlic naan',
      pricePkr: 80,
      available: true,
      department: 'Tandoor',
      sortOrder: 3,
    },
    {
      id: 'item_drink',
      categoryId: 'cat_drinks',
      categoryName: 'Drinks',
      name: 'Cold Drink (1.5 Ltr)',
      urduName: 'کولڈ ڈرنک',
      description: 'Chilled 1.5L soft drink',
      pricePkr: 220,
      available: true,
      department: 'Bar Food',
      sortOrder: 4,
    },
  ];

  const tables: DiningTable[] = [
    {id: 'table_1', floorId: 'hall', floorName: 'Hall', number: '1', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_2', floorId: 'hall', floorName: 'Hall', number: '2', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_4', floorId: 'hall', floorName: 'Hall', number: '4', shape: 'square', seats: 4, status: 'free'},
    {
      id: 'table_5',
      floorId: 'hall',
      floorName: 'Hall',
      number: '5',
      shape: 'round',
      seats: 6,
      status: 'occupied',
      activeOrderId: 'ord_t5_active',
      guestCount: 3,
    },
  ];

  const orders: OrderRecord[] = [
    {
      id: 'ord_t5_active',
      orderNumber: 'DS-0412-005',
      channel: 'pos_walkin',
      orderType: 'dine_in',
      status: 'preparing',
      tableId: 'table_5',
      tableLabel: 'Table 5',
      guestCount: 3,
      customerName: 'Table 5 (3G)',
      items: [
        {
          lineId: 'li_1',
          itemId: 'item_karahi',
          name: 'Chicken Karahi (Full)',
          unitPricePkr: 1800,
          quantity: 1,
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
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'ord_del_101',
      orderNumber: 'DS-0412-101',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'ready',
      customerName: 'Hamza Khan',
      customerPhone: '03001112233',
      deliveryAddress: 'Model Town House 12',
      items: [
        {
          lineId: 'li_d1',
          itemId: 'item_zinger',
          name: 'Zinger Burger',
          unitPricePkr: 550,
          quantity: 2,
          lineTotalPkr: 1100,
        },
      ],
      subtotalPkr: 1100,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 150,
      extraChargesPkr: 0,
      totalPkr: 1250,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  const riders: RiderRecord[] = [
    {
      id: 'rider_ali',
      name: 'Ali Raza',
      phone: '03009998877',
      status: 'approved',
      isOnline: true,
      totalDeliveries: 14,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'rider_bilal',
      name: 'Bilal Ahmed',
      phone: '03007776655',
      status: 'approved',
      isOnline: true,
      totalDeliveries: 9,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  const inventoryItems: InventoryItem[] = [
    {
      id: 'inv_1',
      name: 'Chicken Meat',
      category: 'Protein',
      unit: 'kg',
      currentStock: 8,
      minThreshold: 12,
      costPerUnitPkr: 650,
      updatedAt: new Date().toISOString(),
    },
  ];
  const expenses: ExpenseRecord[] = [];

  return {settings, menuItems, tables, orders, riders, inventoryItems, expenses};
}

function createMemoryStorage(
  state: ReturnType<typeof createFixtureState>,
  opts?: {
    printerConnected?: boolean;
    failSave?: boolean;
    failRiderBackend?: boolean;
  },
) {
  const logs: AiActionLog[] = [];
  const timelineEvents: string[] = [];
  const notifications: string[] = [];
  let lockChain = Promise.resolve();

  const withTxLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = lockChain;
    let release!: () => void;
    lockChain = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      // Micro-yield so concurrent callers actually interleave cleanly around lock
      await new Promise((r) => setTimeout(r, 5));
      return await fn();
    } finally {
      release();
    }
  };

  const port: AgentStoragePort = {
    createTableOrderTx: ({tableId, order, guestCount}) =>
      withTxLock(async () => {
        if (opts?.failSave) {
          return {ok: false, error: 'Simulated save failure'};
        }
        const table = state.tables.find((t) => t.id === tableId);
        if (!table) return {ok: false, error: 'Table not found'};
        const existingActive = state.orders.find(
          (o) =>
            (o.id === table.activeOrderId || o.tableId === table.id) &&
            !['completed', 'delivered', 'cancelled'].includes(o.status),
        );
        if (existingActive) {
          return {
            ok: false,
            conflictOrder: existingActive,
            error: `Table ${table.number} already has active order #${existingActive.orderNumber}`,
          };
        }
        state.orders.unshift(order);
        table.status = 'occupied';
        table.activeOrderId = order.id;
        table.guestCount = guestCount;
        timelineEvents.push(`order_saved:${order.id}`);
        return {ok: true, order};
      }),

    addItemsToTableTx: ({tableId, orderId, addedLines, guestCount}) =>
      withTxLock(async () => {
        const order = state.orders.find((o) => o.id === orderId);
        const table = state.tables.find((t) => t.id === tableId);
        if (!order || !table) return {ok: false, error: 'Order/Table not found'};
        order.items = [...order.items, ...addedLines];
        order.subtotalPkr = order.items.reduce((s, l) => s + l.lineTotalPkr, 0);
        order.totalPkr = order.subtotalPkr + (order.taxPkr || 0) - (order.discountPkr || 0);
        if (guestCount) {
          order.guestCount = guestCount;
          table.guestCount = guestCount;
        }
        timelineEvents.push(`order_updated:${order.id}`);
        return {ok: true, order};
      }),

    updateOrRemoveTableItemsTx: ({orderId, itemsToRemove}) =>
      withTxLock(async () => {
        const order = state.orders.find((o) => o.id === orderId);
        if (!order) return {ok: false, error: 'Order not found'};
        const removedLabels: string[] = [];
        const nextItems = [...order.items];
        for (const req of itemsToRemove) {
          const idx = nextItems.findIndex((li) =>
            li.name.toLowerCase().includes(req.name.toLowerCase()),
          );
          if (idx >= 0) {
            removedLabels.push(`Removed ${nextItems[idx].name}`);
            nextItems.splice(idx, 1);
          }
        }
        if (nextItems.length === 0) {
          return {ok: false, error: 'Cannot remove all items'};
        }
        order.items = nextItems;
        order.subtotalPkr = nextItems.reduce((s, l) => s + l.lineTotalPkr, 0);
        order.totalPkr = order.subtotalPkr;
        return {ok: true, order, removedLabels};
      }),

    occupyTableTx: ({tableId, guestCount}) =>
      withTxLock(async () => {
        const table = state.tables.find((t) => t.id === tableId);
        if (!table) return {ok: false, error: 'Table not found'};
        const prev = table.guestCount || 0;
        table.status = 'occupied';
        table.guestCount = guestCount;
        return {ok: true, previousGuestCount: prev};
      }),

    freeTableOnlyTx: ({tableId}) =>
      withTxLock(async () => {
        const table = state.tables.find((t) => t.id === tableId);
        if (!table) return {ok: false, error: 'Table not found'};
        const unpaid = state.orders.find(
          (o) =>
            (o.id === table.activeOrderId || o.tableId === table.id) &&
            !['completed', 'delivered', 'cancelled'].includes(o.status),
        );
        if (unpaid) {
          return {
            ok: false,
            unpaidOrder: unpaid,
            error: `Blocked: active unpaid order #${unpaid.orderNumber} exists.`,
          };
        }
        table.status = 'free';
        table.activeOrderId = undefined;
        table.guestCount = undefined;
        return {ok: true};
      }),

    settleAndFreeTableTx: ({tableId, orderId, paymentMethod}) =>
      withTxLock(async () => {
        const table = state.tables.find((t) => t.id === tableId);
        if (!table) return {ok: false, error: 'Table not found'};
        const order = state.orders.find((o) => o.id === (orderId || table.activeOrderId));
        if (order) {
          order.paymentStatus = 'paid';
          order.paymentMethod = paymentMethod;
          order.paidPkr = order.totalPkr;
          order.status = 'completed';
        }
        table.status = 'free';
        table.activeOrderId = undefined;
        table.guestCount = undefined;
        return {ok: true, settledOrder: order};
      }),

    shiftTableTx: ({fromTableId, toTableId}) =>
      withTxLock(async () => {
        const from = state.tables.find((t) => t.id === fromTableId);
        const to = state.tables.find((t) => t.id === toTableId);
        if (!from || !to) return {ok: false, error: 'Table missing'};
        if (to.status === 'occupied' || to.activeOrderId) {
          return {ok: false, error: 'Destination table occupied'};
        }
        const order = state.orders.find((o) => o.id === from.activeOrderId);
        to.status = 'occupied';
        to.activeOrderId = from.activeOrderId;
        to.guestCount = from.guestCount;
        from.status = 'free';
        from.activeOrderId = undefined;
        from.guestCount = undefined;
        if (order) {
          order.tableId = to.id;
          order.tableLabel = `Table ${to.number}`;
        }
        return {ok: true, shiftedOrder: order};
      }),

    createWalkinOrder: async (order) => {
      state.orders.unshift(order);
    },

    assignRiderAndNotify: async ({order, rider}) => {
      if (opts?.failRiderBackend) {
        return {ok: false, error: 'Rider assignment RPC failed'};
      }
      const target = state.orders.find((o) => o.id === order.id);
      if (!target) return {ok: false, error: 'Order missing'};
      target.riderId = rider.id;
      target.riderName = rider.name;
      target.riderPhone = rider.phone;
      target.status = 'dispatched';
      notifications.push(`notify:${rider.id}:${order.orderNumber}`);
      return {ok: true, notified: true};
    },

    printOrder: async (order, mode): Promise<PrintOutcome> => {
      if (opts?.printerConnected) {
        timelineEvents.push(`printed:${mode}:${order.id}`);
        return {
          attempted: true,
          printerConnected: true,
          mode: 'usb_serial',
          message: `${mode} ticket sent to USB thermal printer`,
        };
      }
      timelineEvents.push(`print_fallback:${mode}:${order.id}`);
      return {
        attempted: true,
        printerConnected: false,
        mode: 'manual_fallback',
        message: 'Printer not connected — opened manual receipt preview fallback.',
      };
    },

    undoActionTx: async (undo: UndoDescriptor) => {
      if (undo.kind === 'cancel_new_order' && undo.orderId && undo.tableId) {
        const order = state.orders.find((o) => o.id === undo.orderId);
        const table = state.tables.find((t) => t.id === undo.tableId);
        if (order) order.status = 'cancelled';
        if (table) {
          table.status = 'free';
          table.activeOrderId = undefined;
        }
        return {ok: true, message: 'Cancelled order & freed table'};
      }
      return {ok: false, message: 'Nothing to undo'};
    },

    writeAuditLog: async (log) => {
      logs.push(log);
    },
  };

  return {port, logs, timelineEvents, notifications};
}

const PRINTER_CONNECTED: PrinterStatusInfo = {
  serialConnected: true,
  serialName: 'POS80 USB',
  bridgeOnline: false,
  directHardwareReady: true,
  modeLabel: 'USB POS80',
};

const PRINTER_DISCONNECTED: PrinterStatusInfo = {
  serialConnected: false,
  serialName: null,
  bridgeOnline: false,
  directHardwareReady: false,
  modeLabel: 'Manual Fallback',
};

test('1. Urdu voice command creates one dine-in order on table 4 for 2 guests with 1 Zinger Burger', async () => {
  const state = createFixtureState();
  const {port, logs, timelineEvents} = createMemoryStorage(state, {printerConnected: true});
  const guard = new CommandIdempotencyGuard(60_000);

  const prompt = 'ٹیبل نمبر ۴ پر دو بندے بیٹھے ہیں، ایک زنگر برگر لگا دو اور کچن کی پرچی پرنٹ کر دو';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders);
  assert.ok(parsed);
  assert.equal(parsed.type, 'create_table_order');
  assert.equal(parsed.tableNumber, '4');
  assert.equal(parsed.guestCount, 2);

  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    tables: state.tables,
    orders: state.orders,
    menuItems: state.menuItems,
    riders: state.riders,
    settings: state.settings,
  });

  assert.equal(plan.status, 'ready');
  assert.equal(plan.matchedLines.length, 1);
  assert.equal(plan.matchedLines[0].itemId, 'item_zinger');
  assert.equal(plan.matchedLines[0].unitPricePkr, 550);

  const receipt = await executeAgentPlan(
    plan,
    {
      plan,
      rawPrompt: prompt,
      actorEmail: 'cashier@derashanwari.pk',
      actorRole: 'cashier',
      ...state,
      printerStatus: PRINTER_CONNECTED,
    },
    port,
    guard,
  );

  assert.equal(receipt.order?.tableId, 'table_4');
  assert.equal(receipt.order?.guestCount, 2);
  assert.equal(receipt.order?.totalPkr, 550);
  assert.equal(state.tables.find((t) => t.id === 'table_4')?.status, 'occupied');
  assert.equal(state.orders.filter((o) => o.tableId === 'table_4').length, 1);
  assert.ok(timelineEvents[0]?.startsWith('order_saved:'));
  assert.ok(timelineEvents[1]?.startsWith('printed:kitchen:'));
  assert.equal(logs[logs.length - 1]?.resultStatus, 'executed');
});

test('2. The same command repeated does not create a duplicate order', async () => {
  const state = createFixtureState();
  const {port} = createMemoryStorage(state, {printerConnected: true});
  const guard = new CommandIdempotencyGuard(60_000);
  const prompt = 'Table number 4 par do bande hain, ek zinger burger laga do aur kitchen ki parchi print kar do';

  const parsed1 = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  const plan1 = evaluateAgentActionPlan({
    action: parsed1,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });
  await executeAgentPlan(
    plan1,
    {plan: plan1, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
    guard,
  );

  // Repeat identical command (using plan1 or re-evaluating same idempotency key for same intent)
  const receipt2 = await executeAgentPlan(
    plan1,
    {plan: plan1, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
    guard,
  );

  assert.equal(receipt2.duplicatePrevented, true);
  assert.equal(state.orders.filter((o) => o.tableId === 'table_4').length, 1);
});

test('3. Kitchen ticket prints ONLY after successful order save', async () => {
  const state = createFixtureState();
  const {port, timelineEvents} = createMemoryStorage(state, {printerConnected: true, failSave: true});

  const prompt = 'Table 4 pe 1 zinger burger laga do aur kitchen parchi print kar do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });

  const receipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
  );

  assert.equal(receipt.blocked, true);
  assert.equal(receipt.printOutcome, undefined);
  assert.equal(timelineEvents.length, 0);
});

test('4. Unknown menu item triggers clarification and does not create an invalid item', async () => {
  const state = createFixtureState();
  const {port} = createMemoryStorage(state, {printerConnected: true});

  const prompt = 'Table 4 pe ek cheese pasta laga do aur kitchen ki parchi print kar do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  assert.ok(parsed);

  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });

  assert.equal(plan.status, 'needs_clarification');
  assert.ok(plan.unmatchedItems.length >= 1);
  assert.ok((plan.clarificationChoices?.length ?? 0) >= 1);

  const receipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
  );
  assert.equal(receipt.badge, 'CLARIFICATION NEEDED');
  assert.equal(state.orders.filter((o) => o.tableId === 'table_4').length, 0);
});

test('5. Occupied table with active order adds to that order only after correct resolution', async () => {
  const state = createFixtureState();
  const {port} = createMemoryStorage(state, {printerConnected: true});

  // Explicit new-order action targeting occupied Table 5 without allowAddToOccupied triggers confirmation gate
  const planConflict = evaluateAgentActionPlan({
    action: {
      type: 'create_table_order',
      tableNumber: '5',
      items: [{menuItemId: 'item_naan', name: 'Garlic Naan', quantity: 2}],
      allowAddToOccupied: false,
    },
    rawPrompt: 'Table 5 pe 2 garlic naan laga do',
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });

  assert.equal(planConflict.status, 'needs_confirmation');
  assert.equal(planConflict.action.type, 'add_items_to_table');
  assert.equal(planConflict.action.allowAddToOccupied, true);

  // Confirm resolution
  const resolvedPlan = evaluateAgentActionPlan({
    action: planConflict.action,
    rawPrompt: 'Table 5 pe 2 garlic naan laga do',
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });
  assert.equal(resolvedPlan.status, 'ready');

  const receipt = await executeAgentPlan(
    resolvedPlan,
    {plan: resolvedPlan, rawPrompt: 'Table 5 pe 2 garlic naan laga do', actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
  );

  assert.equal(receipt.order?.id, 'ord_t5_active');
  assert.equal(receipt.order?.totalPkr, 1960); // 1800 + 2*80
});

test('6. Free table command succeeds when eligible', async () => {
  const state = createFixtureState();
  // Occupy table 2 with no unpaid active order
  state.tables.find((t) => t.id === 'table_2')!.status = 'occupied';
  const {port} = createMemoryStorage(state);

  const prompt = 'Table number 2 ko free kar do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  assert.equal(parsed.type, 'free_table_only');

  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });
  assert.equal(plan.status, 'ready');

  const receipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
  );

  assert.equal(receipt.badge, 'TABLE 2 FREE');
  assert.equal(state.tables.find((t) => t.id === 'table_2')?.status, 'free');
});

test('7. Free table command is blocked when unpaid/active order exists (history preserved)', async () => {
  const state = createFixtureState();
  const {port} = createMemoryStorage(state);

  const prompt = 'Table number 5 ko free kar do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  assert.equal(parsed.type, 'free_table_only');

  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });

  assert.equal(plan.status, 'blocked');
  assert.ok(plan.reason?.includes('DS-0412-005'));

  const receipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED},
    port,
  );

  assert.equal(receipt.blocked, true);
  assert.equal(state.tables.find((t) => t.id === 'table_5')?.status, 'occupied');
  assert.equal(state.orders.find((o) => o.id === 'ord_t5_active')?.paymentStatus, 'unpaid');
});

test('8. Wrong table number and nonexistent table are handled safely', () => {
  const state = createFixtureState();
  const prompt = 'Table 99 par 1 zinger burger laga do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });

  assert.equal(plan.status, 'blocked');
  assert.match(plan.reason || '', /does not exist/i);
});

test('9. Unauthorized waiter cannot access reports/profit or approve payments', async () => {
  const state = createFixtureState();
  const {port, logs} = createMemoryStorage(state);

  const reportPrompt = 'Aaj ki total sale aur profit report dikhao';
  const parsedReport = parseLocalPosCommand(reportPrompt, state.menuItems, state.tables, state.orders)!;
  const reportPlan = evaluateAgentActionPlan({
    action: parsedReport,
    rawPrompt: reportPrompt,
    actorUid: 'waiter_1',
    role: 'waiter',
    ...state,
  });
  assert.equal(reportPlan.status, 'denied');

  const settlePlan = evaluateAgentActionPlan({
    action: {type: 'settle_free_table', tableNumber: '5', paymentMethod: 'Cash'},
    rawPrompt: 'Table 5 settle kar do',
    actorUid: 'waiter_1',
    role: 'waiter',
    ...state,
  });
  assert.equal(settlePlan.status, 'denied');

  await executeAgentPlan(
    reportPlan,
    {plan: reportPlan, rawPrompt: reportPrompt, actorEmail: 'waiter@derashanwari.pk', actorRole: 'waiter', ...state, printerStatus: PRINTER_DISCONNECTED},
    port,
  );
  assert.equal(logs[0]?.resultStatus, 'denied');
});

test('10. Rider assignment updates order and notifies only after backend success', async () => {
  const state = createFixtureState();
  const {port, notifications} = createMemoryStorage(state, {failRiderBackend: true});

  const prompt = 'Rider Ali ko order DS-0412-101 assign kar do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  assert.equal(parsed.type, 'assign_rider');

  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'manager_1',
    role: 'manager',
    ...state,
  });
  assert.equal(plan.status, 'ready');

  // When backend fails -> no notification sent
  const failedReceipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'mgr@derashanwari.pk', actorRole: 'manager', ...state, printerStatus: PRINTER_CONNECTED},
    port,
  );
  assert.equal(failedReceipt.blocked, true);
  assert.equal(notifications.length, 0);

  // When backend succeeds -> order updated and rider notified
  const okStorage = createMemoryStorage(state, {failRiderBackend: false});
  const okReceipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'mgr@derashanwari.pk', actorRole: 'manager', ...state, printerStatus: PRINTER_CONNECTED},
    okStorage.port,
  );
  assert.equal(okReceipt.badge, 'RIDER ASSIGNED');
  assert.equal(state.orders.find((o) => o.id === 'ord_del_101')?.riderId, 'rider_ali');
  assert.equal(okStorage.notifications.length, 1);
});

test('11. Printer disconnected state is reported honestly and manual print fallback works', async () => {
  const state = createFixtureState();
  const {port} = createMemoryStorage(state, {printerConnected: false});

  const prompt = 'Table 4 pe ek zinger burger laga do aur kitchen ki parchi print kar do';
  const parsed = parseLocalPosCommand(prompt, state.menuItems, state.tables, state.orders)!;
  const plan = evaluateAgentActionPlan({
    action: parsed,
    rawPrompt: prompt,
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });

  const receipt = await executeAgentPlan(
    plan,
    {plan, rawPrompt: prompt, actorEmail: 'cashier@derashanwari.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_DISCONNECTED},
    port,
  );

  assert.equal(receipt.printOutcome?.printerConnected, false);
  assert.equal(receipt.printOutcome?.mode, 'manual_fallback');
  assert.match(receipt.printOutcome?.message || '', /Printer not connected/i);
});

test('12. Urdu, Roman Urdu, and English command variations are understood', () => {
  const state = createFixtureState();

  const urdu = 'ٹیبل نمبر ۴ پر ۲ بندے بٹھاؤ اور ۱ چکن کڑاہی ہاف لگا دو';
  const roman = 'Chaar number table par do bande hain ek zinger burger laga do';
  const english = 'Create dine-in order on Table 4 for 2 guests with 1 Zinger Burger and print kitchen ticket';

  assert.ok(preprocessCommandText(urdu).includes('4'));
  const pUrdu = parseLocalPosCommand(urdu, state.menuItems, state.tables, state.orders);
  const pRoman = parseLocalPosCommand(roman, state.menuItems, state.tables, state.orders);
  const pEng = parseLocalPosCommand(english, state.menuItems, state.tables, state.orders);

  assert.equal(pUrdu?.tableNumber, '4');
  assert.equal(pUrdu?.guestCount, 2);
  assert.equal(pRoman?.tableNumber, '4');
  assert.equal(pRoman?.guestCount, 2);
  assert.equal(pEng?.tableNumber, '4');
  assert.equal(pEng?.guestCount, 2);
});

test('13. Concurrent requests on the same table do not corrupt table/order state', async () => {
  const state = createFixtureState();
  const {port} = createMemoryStorage(state, {printerConnected: true});

  const promptA = 'Table 4 pe 1 zinger burger laga do';
  const promptB = 'Table 4 pe 2 garlic naan laga do';
  const planA = evaluateAgentActionPlan({
    action: parseLocalPosCommand(promptA, state.menuItems, state.tables, state.orders)!,
    rawPrompt: promptA,
    actorUid: 'cashier_a',
    role: 'cashier',
    ...state,
  });
  const planB = evaluateAgentActionPlan({
    action: parseLocalPosCommand(promptB, state.menuItems, state.tables, state.orders)!,
    rawPrompt: promptB,
    actorUid: 'cashier_b',
    role: 'cashier',
    ...state,
  });

  const [resA, resB] = await Promise.all([
    executeAgentPlan(planA, {plan: planA, rawPrompt: promptA, actorEmail: 'a@ds.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED}, port),
    executeAgentPlan(planB, {plan: planB, rawPrompt: promptB, actorEmail: 'b@ds.pk', actorRole: 'cashier', ...state, printerStatus: PRINTER_CONNECTED}, port),
  ]);

  const activeForT4 = state.orders.filter(
    (o) => o.tableId === 'table_4' && !['completed', 'cancelled', 'delivered'].includes(o.status),
  );
  // Strictly ONE active order created; second concurrent request cleanly reports conflict rather than overwriting
  assert.equal(activeForT4.length, 1);
  assert.equal(Boolean(resA.blocked) !== Boolean(resB.blocked), true);
});

test('14. Firestore security rules and server endpoint enforce auth & deny unauthorized writes', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const serverText = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  // Default deny + strict admin/owner checks preserved
  assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  assert.match(rulesText, /match \/tables\/\{tableId\}[\s\S]*allow create: if isValidId\(tableId\) && isValidTable\(incoming\(\)\) && \(\s*isAdminOrCounter\(\) \|\| \(isApprovedWaiter\(\)/);
  assert.match(rulesText, /match \/tables\/\{tableId\}[\s\S]*allow delete: if isValidId\(tableId\) && isAdmin\(\);/);
  assert.match(rulesText, /match \/aiActionLogs\/\{logId\}[\s\S]*allow get, list: if isAdmin\(\);[\s\S]*allow create: if isValidId\(logId\) && isAdmin\(\)(?: && isValidAiActionLog\(incoming\(\)\))?;[\s\S]*allow delete: if isValidId\(logId\) && (?:isOwnerEmail|isSuperAdmin)\(\);/);
  const aiLogsSection = rulesText.slice(rulesText.indexOf('match /aiActionLogs/{logId}'));
  assert.equal(/allow update/i.test(aiLogsSection), false);

  // Server verifies Firebase ID tokens + rejects non-staff with 403 + redacts financial context for waiter/kitchen
  assert.match(serverText, /verifyFirebaseIdToken/);
  assert.match(serverText, /res\.status\(403\)\.json/);
  assert.match(serverText, /canViewFinancials/);
});

test('15. Existing Customer Website ordering, tracking, and Firebase project config remain preserved', () => {
  const fbConfig = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'));
  const customerApp = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CustomerApp.tsx'), 'utf8');

  assert.equal(fbConfig.projectId, 'gen-lang-client-0720723059');
  assert.equal(fbConfig.firestoreDatabaseId, 'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693');
  assert.match(customerApp, /publicOrderTracking/);
  assert.match(customerApp, /channel:\s*'customer_web'/);
});

test('16. Fast-path POS & menu price queries resolve deterministically without LLM round-trip', () => {
  const state = createFixtureState();

  const orderPrompt = 'Table 2, three guests, one zinger burger';
  const parsedOrder = parseLocalPosCommand(orderPrompt, state.menuItems, state.tables, state.orders);
  assert.ok(parsedOrder);
  assert.equal(parsedOrder.type, 'create_table_order');
  assert.equal(parsedOrder.tableNumber, '2');
  assert.equal(parsedOrder.guestCount, 3);
  assert.equal(parsedOrder.items?.[0]?.quantity, 1);
  assert.equal(isDeterministicFastPathEligible(parsedOrder), true);

  const pricePrompt = 'Zinger burger ki price kya hai?';
  const parsedPrice = parseLocalPosCommand(pricePrompt, state.menuItems, state.tables, state.orders);
  assert.ok(parsedPrice);
  assert.equal(parsedPrice.type, 'check_menu_price');
  assert.equal(isDeterministicFastPathEligible(parsedPrice), true);
});

test('17. get_table_status returns most recent completed order guests and bill when table is currently free', async () => {
  const state = createFixtureState();
  state.orders.unshift({
    id: 'ord_t2_closed',
    orderNumber: 'DS-0412-002',
    channel: 'pos_walkin',
    orderType: 'dine_in',
    status: 'completed',
    tableId: 'table_2',
    tableLabel: 'Table 2',
    guestCount: 5,
    customerName: 'Table 2 (5G)',
    items: [
      {
        lineId: 'li_t2_1',
        itemId: 'item_zinger',
        name: 'Zinger Burger',
        unitPricePkr: 550,
        quantity: 4,
        lineTotalPkr: 2200,
      },
    ],
    subtotalPkr: 2200,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 2200,
    paidPkr: 2200,
    paymentMethod: 'Cash',
    paymentStatus: 'paid',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const {port} = createMemoryStorage(state);

  const plan = evaluateAgentActionPlan({
    action: {type: 'get_table_status', tableNumber: '2'},
    rawPrompt: 'Table 2 par kitne guests thay aur unka bill kitna tha?',
    actorUid: 'cashier_1',
    role: 'cashier',
    ...state,
  });
  assert.equal(plan.status, 'ready');

  const receipt = await executeAgentPlan(
    plan,
    {
      plan,
      rawPrompt: 'Table 2 par kitne guests thay aur unka bill kitna tha?',
      actorEmail: 'cashier@derashanwari.pk',
      actorRole: 'cashier',
      ...state,
      printerStatus: PRINTER_DISCONNECTED,
    },
    port,
  );
  assert.match(receipt.subtitle, /5 Guests/);
  assert.equal(receipt.totalPkr, 2200);
});

test('18. Server CORS allows dhacker35.github.io and rejects untrusted origins', async () => {
  process.env.DERA_SERVER_IMPORT_ONLY = '1';
  const {isAllowedCorsOrigin} = await import('../server');

  assert.equal(isAllowedCorsOrigin('https://dhacker35.github.io'), true);
  assert.equal(isAllowedCorsOrigin('https://asadhacker770-png.github.io'), true);
  assert.equal(isAllowedCorsOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedCorsOrigin('https://evil-phishing-site.example.com'), false);
  assert.equal(isAllowedCorsOrigin(undefined), false);
});

test('19. Firestore client uses singleton app + memoryLocalCache (prevents b815/ca9 IndexedDB crash)', () => {
  const firebaseSrc = fs
    .readFileSync(path.resolve(process.cwd(), 'src/firebase.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.match(firebaseSrc, /getApps\(\)\.length\s*>\s*0\s*\?\s*getApp\(\)\s*:\s*initializeApp/);
  assert.match(firebaseSrc, /localCache:\s*memoryLocalCache\(\)/);
  assert.match(firebaseSrc, /firebaseConfig\.firestoreDatabaseId/);
  assert.equal(firebaseSrc.includes('persistentMultipleTabManager'), false);
  assert.equal(firebaseSrc.includes('persistentLocalCache'), false);
  assert.equal(firebaseSrc.includes('visibilitychange'), false);
});

test('20. Service Worker uses Network-First navigation & mobile notifications use ServiceWorkerRegistration', () => {
  const swSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/sw-notifications.js'), 'utf8');
  assert.match(swSrc, /dera-offline-app-v\d+/);
  assert.match(swSrc, /path\.startsWith\('\/api\/'\)/);
  assert.match(swSrc, /if\s*\(req\.mode\s*===\s*'navigate'\)[\s\S]*?fetch\(req,\s*\{cache:\s*'no-cache'\}\)/);

  const notifSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/notifications.ts'), 'utf8');
  assert.match(notifSrc, /showNotification\(/);
});

test('21. Error formatter sanitizes Firestore b815/ca9 stack traces & Turn 10 rollback is complete', async () => {
  const {formatStaffFriendlyError, isFirestoreInternalError} = await import('../src/firebase');
  const rawCrash = new Error(
    'FIRESTORE (13.4.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: b815) CONTEXT: {"VE":"Error: FIRESTORE (13.4.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9) CONTEXT: {\\"We\\":-1,\\"targetId\\":1006}\\n at Uu (https://asadhacker35.github.io/Dera-web-admin/:346:14192)"}',
  );
  assert.equal(isFirestoreInternalError(rawCrash), true);
  const friendly = formatStaffFriendlyError(rawCrash);
  assert.equal(friendly.includes('INTERNAL ASSERTION'), false);
  assert.equal(friendly.includes('https://'), false);
  assert.match(friendly, /refresh/i);

  // Verify Turn 10 files are removed and no active src references remain
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/components/AiHubSettingsPanel.tsx')), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/lib/aiTelemetry.ts')), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'render.yaml')), false);
  const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.equal(rulesSrc.includes('adminIntegrations'), false);
});

test('22. Express server /health CORS, OPTIONS preflight, and unauthenticated /api/ai/manager 401 check', async () => {
  process.env.DERA_SERVER_IMPORT_ONLY = '1';
  const {app} = await import('../server');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

  try {
    const {port} = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/health`, {
      headers: {Origin: 'https://dhacker35.github.io'},
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), 'https://dhacker35.github.io');
    const healthJson = (await healthRes.json()) as {ok: boolean; service?: string};
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.service, 'dera-shanwari-admin');

    const preflightRes = await fetch(`${base}/api/ai/manager`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://dhacker35.github.io',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), 'https://dhacker35.github.io');

    const unauthRes = await fetch(`${base}/api/ai/manager`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({prompt: 'status'}),
    });
    assert.equal(unauthRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
