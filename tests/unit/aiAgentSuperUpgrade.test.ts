import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALERT_SOUND_PRESETS,
  getAlertSoundPresetById,
  getAlertSoundSettings,
  saveAlertSoundSettings,
} from '../../src/lib/alertSounds';
import {
  classifyRiderLiveStatuses,
  evaluateAgentActionPlan,
  executeAgentPlan,
  parseLocalPosCommand,
  type AgentStoragePort,
} from '../../src/lib/aiAgentEngine';
import type {
  DiningTable,
  MenuItem,
  OrderRecord,
  OrderStatus,
  RestaurantSettings,
  RiderRecord,
} from '../../src/types';

const SAMPLE_MENU: MenuItem[] = [
  {
    id: 'item_karahi',
    name: 'Mutton Karahi',
    categoryId: 'karahi',
    categoryName: 'Karahi',
    pricePkr: 2200,
    available: true,
    variants: [
      {id: 'v_half', name: 'Half', priceDeltaPkr: 0, pricePkr: 2200},
      {id: 'v_full', name: 'Full', priceDeltaPkr: 2000, pricePkr: 4200},
    ],
  },
  {
    id: 'item_naan',
    name: 'Roghni Naan',
    categoryId: 'tandoor',
    categoryName: 'Tandoor',
    pricePkr: 90,
    available: true,
  },
];

const SAMPLE_TABLES: DiningTable[] = [
  {
    id: 'table_1',
    number: '1',
    seats: 4,
    floorId: 'hall',
    shape: 'square',
    status: 'occupied',
    activeOrderId: 'ord_t1',
    guestCount: 3,
  },
  {
    id: 'table_2',
    number: '2',
    seats: 4,
    floorId: 'hall',
    shape: 'square',
    status: 'free',
  },
];

const SAMPLE_RIDERS: RiderRecord[] = [
  {
    id: 'rider_asad',
    name: 'Asad',
    email: 'asad@example.com',
    phone: '03001111111',
    status: 'approved',
    isOnline: true,
    activeOrderId: 'ord_del_1',
  },
  {
    id: 'rider_bilal',
    name: 'Bilal',
    email: 'bilal@example.com',
    phone: '03002222222',
    status: 'approved',
    isOnline: true,
  },
  {
    id: 'rider_hamza',
    name: 'Hamza',
    email: 'hamza@example.com',
    phone: '03003333333',
    status: 'approved',
    isOnline: false,
  },
];

const SAMPLE_ORDERS: OrderRecord[] = [
  {
    id: 'ord_t1',
    orderNumber: 'DS-1001-111',
    customerName: 'Table 1 Guest',
    customerPhone: '03000000001',
    orderType: 'dine_in',
    channel: 'counter_app',
    tableId: 'table_1',
    tableLabel: 'Table 1',
    items: [
      {
        lineId: 'line_1',
        itemId: 'item_karahi',
        name: 'Mutton Karahi',
        quantity: 1,
        unitPricePkr: 2200,
        lineTotalPkr: 2200,
      },
    ],
    subtotalPkr: 2200,
    discountPkr: 0,
    taxPkr: 0,
    extraChargesPkr: 0,
    deliveryFeePkr: 0,
    totalPkr: 2200,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    status: 'new',
    createdAt: '2026-12-22T10:00:00.000Z',
    updatedAt: '2026-12-22T10:00:00.000Z',
  },
  {
    id: 'ord_del_1',
    orderNumber: 'DS-2002-222',
    customerName: 'Ali Khan',
    customerPhone: '03001234567',
    deliveryAddress: 'Phalia Main Road',
    orderType: 'delivery',
    channel: 'customer_web',
    items: [
      {
        lineId: 'line_2',
        itemId: 'item_karahi',
        name: 'Mutton Karahi',
        quantity: 1,
        unitPricePkr: 2200,
        lineTotalPkr: 2200,
      },
    ],
    subtotalPkr: 2200,
    discountPkr: 0,
    taxPkr: 0,
    extraChargesPkr: 0,
    deliveryFeePkr: 150,
    totalPkr: 2350,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    status: 'dispatched',
    riderId: 'rider_asad',
    riderName: 'Asad',
    dispatchedAt: '2026-12-22T10:20:00.000Z',
    createdAt: '2026-12-22T10:15:00.000Z',
    updatedAt: '2026-12-22T10:20:00.000Z',
  },
  {
    id: 'ord_del_ready',
    orderNumber: 'DS-3003-333',
    customerName: 'Usman',
    customerPhone: '03009876543',
    deliveryAddress: 'Model Town',
    orderType: 'delivery',
    channel: 'customer_web',
    items: [
      {
        lineId: 'line_3',
        itemId: 'item_karahi',
        name: 'Mutton Karahi',
        quantity: 1,
        unitPricePkr: 2200,
        lineTotalPkr: 2200,
      },
    ],
    subtotalPkr: 2200,
    discountPkr: 0,
    taxPkr: 0,
    extraChargesPkr: 0,
    deliveryFeePkr: 150,
    totalPkr: 2350,
    paidPkr: 0,
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'unpaid',
    paymentVerificationStatus: 'pending_verification',
    status: 'ready',
    createdAt: '2026-12-22T10:30:00.000Z',
    updatedAt: '2026-12-22T10:30:00.000Z',
  },
];

const SAMPLE_SETTINGS: RestaurantSettings = {
  id: 'main',
  name: 'Dera Shanwari',
  urduName: 'ڈیرا شنواری',
  descriptor: 'Authentic Shanwari Karahi & BBQ',
  logoUrl: '',
  officialWhatsApp: '923430100786',
  phone: '03430100786',
  address: 'Phalia, Pakistan',
  openingHours: '11:00 AM - 01:00 AM',
  deliveryAreas: 'Phalia City',
  defaultDeliveryFeePkr: 150,
  deliveryFeePresets: [100, 150, 200],
  allowCustomDeliveryFee: true,
  paymentMethods: ['Cash', 'EasyPaisa', 'JazzCash'],
  receiptFooter: 'Thank you!',
  prepTargetMinutes: 20,
  language: 'en',
  taxPercent: 0,
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: false,
  localBridgeUrl: '',
};

const MOCK_PRINTER_STATUS = {
  serialConnected: false,
  serialName: null,
  bridgeOnline: false,
  directHardwareReady: false,
  modeLabel: 'Browser / RawBT Fallback',
};

function createMockStorage(): AgentStoragePort & {
  statusUpdates: Array<{orderId: string; status: string}>;
  paymentVerifications: Array<{orderId: string; tid?: string}>;
  printCalls: Array<{orderId: string; mode: string}>;
} {
  const statusUpdates: Array<{orderId: string; status: string}> = [];
  const paymentVerifications: Array<{orderId: string; tid?: string}> = [];
  const printCalls: Array<{orderId: string; mode: string}> = [];
  return {
    statusUpdates,
    paymentVerifications,
    printCalls,
    createTableOrderTx: async () => ({ok: true, order: SAMPLE_ORDERS[0]}),
    addItemsToTableTx: async () => ({ok: true, order: SAMPLE_ORDERS[0]}),
    updateOrRemoveTableItemsTx: async () => ({ok: true, order: SAMPLE_ORDERS[0], removedLabels: []}),
    occupyTableTx: async () => ({ok: true, previousGuestCount: 0}),
    freeTableOnlyTx: async () => ({ok: true}),
    settleAndFreeTableTx: async () => ({ok: true, settledOrder: SAMPLE_ORDERS[0]}),
    shiftTableTx: async () => ({ok: true, shiftedOrder: SAMPLE_ORDERS[0]}),
    createWalkinOrder: async () => {},
    assignRiderAndNotify: async () => ({ok: true, notified: true}),
    printOrder: async (order, mode) => {
      printCalls.push({orderId: order.id, mode});
      return {
        attempted: true,
        printerConnected: true,
        mode: 'pos_bridge',
        message: 'Sent to RawBT',
      };
    },
    undoActionTx: async () => ({ok: true, message: 'Undone'}),
    updateOrderStatusTx: async ({orderId, targetStatus}) => {
      statusUpdates.push({orderId, status: targetStatus});
      const mappedStatus: OrderStatus = targetStatus === 'served' ? 'completed' : targetStatus;
      return {ok: true, order: {...SAMPLE_ORDERS[0], id: orderId, status: mappedStatus}};
    },
    verifyOrderPaymentTx: async ({orderId, tid}) => {
      paymentVerifications.push({orderId, tid});
      return {ok: true, order: {...SAMPLE_ORDERS[2], id: orderId, paymentStatus: 'paid', paymentVerificationStatus: 'verified'}};
    },
    writeAuditLog: async () => {},
  };
}

test('ALERT_SOUND_PRESETS exposes 10 distinct high-frequency multi-beep presets with portal persistence', () => {
  assert.equal(ALERT_SOUND_PRESETS.length, 10);
  const ids = new Set(ALERT_SOUND_PRESETS.map((p) => p.id));
  assert.equal(ids.size, 10);

  for (const preset of ALERT_SOUND_PRESETS) {
    assert.ok(preset.beepCount >= 2, `Preset ${preset.id} must have multi-beep pattern`);
    assert.ok(preset.steps.length >= 2, `Preset ${preset.id} must have multiple tone steps`);
    assert.ok(
      preset.steps.some((s) => s.freq >= 1650),
      `Preset ${preset.id} must use high-frequency audible tone >= 1650Hz`,
    );
    assert.equal(getAlertSoundPresetById(preset.id).id, preset.id);
  }

  assert.equal(getAlertSoundSettings('admin').presetId, 'rapid_triple_high');
  assert.equal(getAlertSoundSettings('counter').presetId, 'kitchen_urgent_5x');
  assert.equal(getAlertSoundSettings('waiter').presetId, 'service_bell_double');
  assert.equal(getAlertSoundSettings('rider').presetId, 'rider_dispatch_6x');

  const saved = saveAlertSoundSettings({presetId: 'max_attention_trill', repeat: 3, volume: 1.5}, 'counter');
  assert.equal(saved.presetId, 'max_attention_trill');
  assert.equal(saved.repeat, 3);
  assert.equal(saved.volume, 1);
});

test('classifyRiderLiveStatuses accurately separates free, picked_up/on_way, and offline riders', () => {
  const classified = classifyRiderLiveStatuses(SAMPLE_RIDERS, SAMPLE_ORDERS);
  const asad = classified.find((r) => r.rider.id === 'rider_asad');
  const bilal = classified.find((r) => r.rider.id === 'rider_bilal');
  const hamza = classified.find((r) => r.rider.id === 'rider_hamza');

  assert.equal(asad?.state, 'picked_up');
  assert.equal(asad?.activeOrder?.id, 'ord_del_1');
  assert.equal(bilal?.state, 'free');
  assert.equal(bilal?.activeOrder, undefined);
  assert.equal(hamza?.state, 'offline');
});

test('parseLocalPosCommand understands Urdu, Roman Urdu, and English for status, payments, riders, and PDF reports', () => {
  const r1 = parseLocalPosCommand('Table 1 ko ready kar do', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(r1?.type, 'update_order_status');
  assert.equal(r1?.targetStatus, 'ready');
  assert.equal(r1?.tableNumber, '1');

  const r2 = parseLocalPosCommand('DS-1001-111 ko kitchen mein bhejo', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(r2?.type, 'update_order_status');
  assert.equal(r2?.targetStatus, 'preparing');
  assert.equal(r2?.printMode, 'kitchen');

  const r3 = parseLocalPosCommand('EasyPaisa pending payments dikhao', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(r3?.type, 'verify_payment');
  assert.equal(r3?.paymentAction, 'list_pending');

  const r4 = parseLocalPosCommand('DS-3003-333 payment verify kar do', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(r4?.type, 'verify_payment');
  assert.equal(r4?.paymentAction, 'approve');
  assert.equal(r4?.orderQuery?.toUpperCase(), 'DS-3003-333');

  const r5 = parseLocalPosCommand('Aaj ki sales PDF report banao', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(r5?.type, 'generate_pdf_report');
  assert.equal(r5?.dateRange, 'today');

  const r6 = parseLocalPosCommand('Asad rider kahan hai?', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(r6?.type, 'get_rider_status');
  assert.equal(r6?.riderName, 'asad');
});

test('evaluateAgentActionPlan auto-selects free online rider and warns if named rider is busy or offline', () => {
  const autoFreePlan = evaluateAgentActionPlan({
    action: {type: 'assign_rider', orderQuery: 'DS-3003-333'},
    rawPrompt: 'Assign free rider to DS-3003-333',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  assert.equal(autoFreePlan.status, 'ready');
  assert.equal(autoFreePlan.action.riderId, 'rider_bilal');

  const busyRiderPlan = evaluateAgentActionPlan({
    action: {type: 'assign_rider', orderQuery: 'DS-3003-333', riderName: 'Asad'},
    rawPrompt: 'Assign Asad rider to DS-3003-333',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  assert.equal(busyRiderPlan.status, 'needs_confirmation');
  assert.equal(busyRiderPlan.action.riderId, 'rider_asad');
  assert.match(busyRiderPlan.confirmationPrompt || '', /ON DELIVERY/i);

  const offlineRiderPlan = evaluateAgentActionPlan({
    action: {type: 'assign_rider', orderQuery: 'DS-3003-333', riderName: 'Hamza'},
    rawPrompt: 'Assign Hamza rider to DS-3003-333',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  assert.equal(offlineRiderPlan.status, 'needs_confirmation');
  assert.equal(offlineRiderPlan.action.riderId, 'rider_hamza');
  assert.match(offlineRiderPlan.confirmationPrompt || '', /OFFLINE/i);
});

test('Super Admin lock restricts generate_pdf_report to owner only and executes PDF/payment/status actions cleanly', async () => {
  const nonOwnerPlan = evaluateAgentActionPlan({
    action: {type: 'generate_pdf_report', dateRange: 'today'},
    rawPrompt: 'Aaj ki sales PDF report banao',
    actorUid: 'mgr_1',
    role: 'manager',
    isOwner: false,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  assert.equal(nonOwnerPlan.status, 'denied');
  assert.match(nonOwnerPlan.reason || '', /permission denied/i);

  const storage = createMockStorage();

  const pdfPlan = evaluateAgentActionPlan({
    action: {type: 'generate_pdf_report', dateRange: 'today'},
    rawPrompt: 'Aaj ki sales PDF report banao',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  const pdfRes = await executeAgentPlan(
    pdfPlan,
    {
      plan: pdfPlan,
      rawPrompt: 'Aaj ki sales PDF report banao',
      actorEmail: 'derashanwariresturantfastfood@gmail.com',
      actorRole: 'owner',
      settings: SAMPLE_SETTINGS,
      orders: SAMPLE_ORDERS,
      tables: SAMPLE_TABLES,
      expenses: [],
      menuItems: SAMPLE_MENU,
      inventoryItems: [],
      riders: SAMPLE_RIDERS,
      printerStatus: MOCK_PRINTER_STATUS,
    },
    storage,
  );
  assert.equal(pdfRes.pdfExportRequest?.period, 'daily');

  const statusPlan = evaluateAgentActionPlan({
    action: {type: 'update_order_status', tableNumber: '1', targetStatus: 'preparing', printMode: 'kitchen'},
    rawPrompt: 'Table 1 ko kitchen mein bhejo',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  const statusRes = await executeAgentPlan(
    {...statusPlan, status: 'ready'},
    {
      plan: {...statusPlan, status: 'ready'},
      rawPrompt: 'Table 1 ko kitchen mein bhejo',
      actorEmail: 'derashanwariresturantfastfood@gmail.com',
      actorRole: 'owner',
      settings: SAMPLE_SETTINGS,
      orders: SAMPLE_ORDERS,
      tables: SAMPLE_TABLES,
      expenses: [],
      menuItems: SAMPLE_MENU,
      inventoryItems: [],
      riders: SAMPLE_RIDERS,
      printerStatus: MOCK_PRINTER_STATUS,
    },
    storage,
  );
  assert.equal(storage.statusUpdates[0]?.status, 'preparing');
  assert.equal(storage.printCalls.length, 1);
  assert.equal(statusRes.denied, undefined);

  const payPlan = evaluateAgentActionPlan({
    action: {type: 'verify_payment', paymentAction: 'approve', orderQuery: 'DS-3003-333', tid: 'EP-998877'},
    rawPrompt: 'DS-3003-333 payment verify kar do',
    actorUid: 'owner_1',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    settings: SAMPLE_SETTINGS,
  });
  const payRes = await executeAgentPlan(
    {...payPlan, status: 'ready'},
    {
      plan: {...payPlan, status: 'ready'},
      rawPrompt: 'DS-3003-333 payment verify kar do',
      actorEmail: 'derashanwariresturantfastfood@gmail.com',
      actorRole: 'owner',
      settings: SAMPLE_SETTINGS,
      orders: SAMPLE_ORDERS,
      tables: SAMPLE_TABLES,
      expenses: [],
      menuItems: SAMPLE_MENU,
      inventoryItems: [],
      riders: SAMPLE_RIDERS,
      printerStatus: MOCK_PRINTER_STATUS,
    },
    storage,
  );
  assert.equal(storage.paymentVerifications[0]?.orderId, 'ord_del_ready');
  assert.equal(storage.paymentVerifications[0]?.tid, 'EP-998877');
  assert.equal(payRes.denied, undefined);
});

test('UI contract verification across Customer QR/Cart, Admin Settings, and all 4 Staff Portals', () => {
  const root = process.cwd();
  const customerSrc = fs.readFileSync(path.join(root, 'src/components/CustomerApp.tsx'), 'utf8');
  assert.ok(customerSrc.includes('qr-strip-shift-table'), 'Customer QR strip must allow table shifting');
  assert.ok(customerSrc.includes('qr-strip-cancel-dinein'), 'Customer QR strip must allow cancelling dine-in');
  assert.ok(customerSrc.includes('cart-address-toggle'), 'Customer Cart must have collapsible Address row');
  assert.ok(customerSrc.includes('cart-payment-toggle'), 'Customer Cart must have collapsible Payment Method row');
  assert.ok(!customerSrc.includes('Locked via Table QR'), 'QR dine-in must no longer display locked wording');

  const settingsSrc = fs.readFileSync(path.join(root, 'src/components/SettingsView.tsx'), 'utf8');
  assert.ok(!settingsSrc.includes('<NotificationSettingsPanel'), 'Admin Settings must not render bulky NotificationSettingsPanel');
  assert.ok(settingsSrc.includes('AlertSoundPickerModal'), 'Admin Settings must expose AlertSoundPickerModal');

  for (const file of [
    'src/components/AdminLayout.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(src.includes('AlertSoundPickerModal'), `${file} must wire AlertSoundPickerModal`);
  }
});
