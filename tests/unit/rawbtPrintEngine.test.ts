import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampCustomPaperCols,
  isValidLanHost,
  resolvePaperColumns,
  validatePrinterPort,
  type PaperWidthOption,
} from '../../src/lib/printer';
import {
  assertRoleCanPrint,
  buildEscPosBase64,
  buildEscPosBytes,
  canRolePrint,
  clearPrintHistoryRecords,
  dispatchRawBtPrint,
  dispatchRawBtTextPrint,
  ESCPOS_CMD,
  formatThermalCounterPosReceipt,
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
  formatThermalRiderDeliverySlip,
  formatThermalTemplate,
  formatThermalWaiterTableOrder,
  loadPrintHistoryRecords,
  sanitizeEscPosAscii,
} from '../../src/lib/rawbtPrint';
import type {OrderRecord, RestaurantSettings} from '../../src/types';

const sampleSettings: RestaurantSettings = {
  id: 'main',
  name: 'Dera Shanwari',
  urduName: 'دیره شنوار',
  descriptor: 'Restaurant & Fast Food',
  logoUrl: '',
  officialWhatsApp: '03001234567',
  phone: '0300-1234567',
  address: 'Main Boulevard, Peshawar',
  openingHours: '12:00 PM - 2:00 AM',
  deliveryAreas: 'All City',
  taxPercent: 0,
  defaultDeliveryFeePkr: 150,
  deliveryFeePresets: [100, 150, 200],
  allowCustomDeliveryFee: true,
  paymentMethods: ['Cash', 'EasyPaisa', 'JazzCash'],
  receiptFooter: 'Thank you for dining with Dera Shanwari!',
  prepTargetMinutes: 20,
  language: 'en',
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: false,
  localBridgeUrl: '',
};

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_print_101',
    orderNumber: 'DS-9101',
    channel: 'counter_app',
    orderType: 'delivery',
    status: 'preparing',
    tableLabel: 'Table 7',
    guestCount: 4,
    serverName: 'Bilal Waiter',
    customerName: 'Hamza Khan',
    customerPhone: '0311-5551234',
    deliveryAddress: 'House 14, Street 3, Hayatabad Phase 2',
    deliveryInstructions: 'Call on arrival at main gate',
    items: [
      {
        lineId: 'li_1',
        itemId: 'item_karahi',
        name: 'Chicken Shinwari Karahi',
        unitPricePkr: 1850,
        quantity: 2,
        modifiers: [{name: 'Extra Green Chili', priceDeltaPkr: 50}],
        note: 'Less oil, spicy',
        lineTotalPkr: 3750,
      },
      {
        lineId: 'li_2',
        itemId: 'item_naan',
        name: 'Roghni Naan',
        unitPricePkr: 70,
        quantity: 4,
        lineTotalPkr: 280,
      },
    ],
    subtotalPkr: 4030,
    discountPkr: 200,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 3980,
    paidPkr: 1000,
    paymentMethod: 'Cash',
    paymentStatus: 'partial',
    riderName: 'Usman Rider',
    riderPhone: '0321-9988776',
    notes: 'Serve piping hot',
    orderRevision: 1,
    createdAt: '2026-12-18T10:15:00.000Z',
    updatedAt: '2026-12-18T10:15:00.000Z',
    ...overrides,
  };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('Paper width column resolution supports 56mm, 58mm, 80mm, and clamped custom (24..64)', () => {
  assert.equal(resolvePaperColumns('56mm'), 30);
  assert.equal(resolvePaperColumns('58mm'), 32);
  assert.equal(resolvePaperColumns('80mm'), 46);
  assert.equal(resolvePaperColumns('custom', 40), 40);
  assert.equal(resolvePaperColumns('custom', 10), 24);
  assert.equal(resolvePaperColumns('custom', 99), 64);
  assert.equal(clampCustomPaperCols(undefined), 32);
});

test('All 5 receipt templates render cleanly across 56mm, 58mm, 80mm, and custom widths', () => {
  const order = makeOrder();
  const widths: Array<{width: PaperWidthOption; customCols?: number; expectedCols: number}> = [
    {width: '56mm', expectedCols: 30},
    {width: '58mm', expectedCols: 32},
    {width: '80mm', expectedCols: 46},
    {width: 'custom', customCols: 38, expectedCols: 38},
  ];

  for (const cfg of widths) {
    // 1. Customer Bill
    const customerBill = formatThermalCustomerReceipt(order, sampleSettings, {
      paperWidth: cfg.width,
      customCols: cfg.customCols,
      branchName: 'Hayatabad Branch',
    });
    assert.ok(customerBill.includes('DERA SHANWARI'));
    assert.ok(customerBill.includes('Hayatabad Branch'));
    assert.ok(customerBill.includes('CUSTOMER BILL'));
    assert.ok(customerBill.includes('#DS-9101'));
    assert.ok(customerBill.includes('Chicken Shinwari Karahi'));
    assert.ok(customerBill.includes('Extra Green Chili'));
    assert.ok(customerBill.includes('Subtotal'));
    assert.ok(customerBill.includes('Discount'));
    assert.ok(customerBill.includes('Delivery Fee'));
    assert.ok(customerBill.includes('TOTAL BILL'));
    assert.ok(customerBill.includes('-'.repeat(cfg.expectedCols)));

    // 2. Kitchen Order Ticket
    const kot = formatThermalKitchenTicket(order, cfg.width, {customCols: cfg.customCols});
    assert.ok(kot.includes('KITCHEN TICKET / KOT'));
    assert.ok(kot.includes('#DS-9101'));
    assert.ok(kot.includes('Table 7'));
    assert.ok(kot.includes('2x Chicken Shinwari Karahi'));
    assert.ok(kot.includes('Extra Green Chili'));
    assert.ok(kot.includes('Less oil, spicy'));
    assert.ok(kot.includes('Serve piping hot'));
    assert.ok(kot.includes('-'.repeat(cfg.expectedCols)));

    // 3. Waiter Table Order
    const waiterSlip = formatThermalWaiterTableOrder(order, cfg.width, {
      customCols: cfg.customCols,
      waiterName: 'Bilal Waiter',
    });
    assert.ok(waiterSlip.includes('WAITER TABLE ORDER'));
    assert.ok(waiterSlip.includes('Waiter: Bilal Waiter'));
    assert.ok(waiterSlip.includes('Table 7'));
    assert.ok(waiterSlip.includes('#DS-9101'));
    assert.ok(waiterSlip.includes('2x Chicken Shinwari Karahi'));
    assert.ok(waiterSlip.includes('-'.repeat(cfg.expectedCols)));

    // 4. Counter POS Receipt
    const counterReceipt = formatThermalCounterPosReceipt(order, sampleSettings, {
      paperWidth: cfg.width,
      customCols: cfg.customCols,
      cashierName: 'Asad Cashier',
      counterLabel: 'Counter #1',
      cashReceivedPkr: 4500,
    });
    assert.ok(counterReceipt.includes('COUNTER POS RECEIPT'));
    assert.ok(counterReceipt.includes('Counter: Counter #1'));
    assert.ok(counterReceipt.includes('Cashier: Asad Cashier'));
    assert.ok(counterReceipt.includes('GRAND TOTAL'));
    assert.ok(counterReceipt.includes('Cash Received'));
    assert.ok(counterReceipt.includes('Change Returned'));
    assert.ok(counterReceipt.includes('-'.repeat(cfg.expectedCols)));

    // 5. Rider Delivery / Cash Collection Slip
    const riderSlip = formatThermalRiderDeliverySlip(order, sampleSettings, {
      paperWidth: cfg.width,
      customCols: cfg.customCols,
    });
    assert.ok(riderSlip.includes('RIDER DELIVERY / COD SLIP'));
    assert.ok(riderSlip.includes('#DS-9101'));
    assert.ok(riderSlip.includes('Hamza Khan'));
    assert.ok(riderSlip.includes('0311-5551234'));
    assert.ok(riderSlip.replace(/\s+/g, ' ').includes('Hayatabad Phase 2'));
    assert.ok(riderSlip.includes('Usman Rider'));
    assert.ok(riderSlip.includes('AMOUNT TO COLLECT'));
    assert.ok(riderSlip.includes('-'.repeat(cfg.expectedCols)));
  }

  // Unified template router covers all 7 job types
  const addonOrder = makeOrder({
    lastAddOnItems: [
      {
        lineId: 'add_1',
        itemId: 'drink_1',
        name: 'Pepsi 1.5L',
        unitPricePkr: 220,
        quantity: 1,
        lineTotalPkr: 220,
      },
    ],
  });
  const addonKot = formatThermalTemplate({
    order: addonOrder,
    settings: sampleSettings,
    jobType: 'kitchen_addon_ticket',
    paperWidth: '56mm',
  });
  assert.ok(addonKot.includes('ADD-ON KITCHEN TICKET'));
  assert.ok(addonKot.includes('+ 1x Pepsi 1.5L'));
});

test('Kitchen ticket contains ZERO prices, PKR currency strings, or financial totals', () => {
  const order = makeOrder();
  const kot = formatThermalKitchenTicket(order, '80mm');
  const addonKot = formatThermalKitchenTicket(
    makeOrder({
      lastAddOnItems: order.items,
    }),
    '56mm',
    {isAddOnOnly: true},
  );

  for (const ticket of [kot, addonKot]) {
    assert.doesNotMatch(ticket, /\bPKR\b/i);
    assert.doesNotMatch(ticket, /\bRs\.?\s*\d/i);
    assert.doesNotMatch(ticket, /Subtotal/i);
    assert.doesNotMatch(ticket, /Discount/i);
    assert.doesNotMatch(ticket, /Delivery Fee/i);
    assert.doesNotMatch(ticket, /TOTAL BILL|GRAND TOTAL/i);
    assert.doesNotMatch(ticket, /3,750|3,980|4,030|1,850/);
    // Also omits customer PII
    assert.doesNotMatch(ticket, /0311-5551234/);
    assert.doesNotMatch(ticket, /Hayatabad Phase 2/);
  }
});

test('Role gating strictly blocks customer & rider and allows owner, manager, counter, cashier, waiter, kitchen', async () => {
  for (const allowed of ['owner', 'manager', 'counter', 'cashier', 'waiter', 'kitchen']) {
    assert.equal(canRolePrint(allowed), true, `${allowed} should be allowed to print`);
    assert.doesNotThrow(() => assertRoleCanPrint(allowed));
  }

  for (const blocked of ['customer', 'rider', 'CUSTOMER', 'RIDER', '', null, undefined, 'guest']) {
    assert.equal(canRolePrint(blocked), false, `${String(blocked)} must be blocked from printing`);
    assert.throws(() => assertRoleCanPrint(blocked), /not permitted to print/i);
  }

  const order = makeOrder();
  await assert.rejects(
    () =>
      dispatchRawBtPrint({
        order,
        settings: sampleSettings,
        jobType: 'customer_receipt',
        requestedByRole: 'customer',
      }),
    /not permitted to print/i,
  );
  await assert.rejects(
    () =>
      dispatchRawBtPrint({
        order,
        settings: sampleSettings,
        jobType: 'rider_delivery_slip',
        requestedByRole: 'rider',
      }),
    /not permitted to print/i,
  );
});

test('ESC/POS binary sequence contains ESC @ init, alignment, bold, double-size header, feed, and partial cut', () => {
  const bytes = buildEscPosBytes('Order: #DS-9101\nTOTAL BILL     Rs 3,980\nThank you — Dera · Shanwari', {
    title: 'DERA SHANWARI',
    subtitle: 'CUSTOMER BILL',
    emphasizeHeader: true,
    autoCut: true,
  });

  // Starts with ESC @ (0x1b 0x40)
  assert.equal(bytes[0], ESCPOS_CMD.INIT[0]);
  assert.equal(bytes[1], ESCPOS_CMD.INIT[1]);

  // Ends with GS V B 0 partial cut (0x1d 0x56 0x42 0x00)
  const tail = Array.from(bytes.slice(-4));
  assert.deepEqual(tail, [...ESCPOS_CMD.PARTIAL_CUT]);

  // Contains center align (1b 61 01), bold on (1b 45 01), double size (1d 21 11), feed (1b 64 04)
  const hex = Buffer.from(bytes).toString('hex');
  assert.ok(hex.includes('1b6101'), 'missing center alignment command');
  assert.ok(hex.includes('1b4501'), 'missing bold on command');
  assert.ok(hex.includes('1b4500'), 'missing bold off command');
  assert.ok(hex.includes('1d2111'), 'missing double-size header command');
  assert.ok(hex.includes('1b6404'), 'missing feed 4 lines command');

  // ASCII sanitization replaces non-ASCII characters safely
  const sanitized = sanitizeEscPosAscii('Dera — Shanwari · 2× Karahi');
  assert.equal(sanitized, 'Dera - Shanwari | 2x Karahi');

  // buildEscPosBase64 decodes cleanly with ESC @ prefix
  const b64 = buildEscPosBase64('TEST RECEIPT');
  const decoded = Buffer.from(b64, 'base64');
  assert.equal(decoded[0], 0x1b);
  assert.equal(decoded[1], 0x40);
  assert.deepEqual(Array.from(decoded.slice(-4)), [...ESCPOS_CMD.PARTIAL_CUT]);
});

test('Duplicate print guard, controlled reprint, honest RawBT status, and print history persistence', async () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;

  const sentPayloads: Array<{base64: string; printJobId?: string}> = [];
  (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        RawBtPrint: {
          isAvailable: async () => ({available: true, packageName: 'ru.a402d.rawbtprinter'}),
          printBase64: async (opts: {base64: string; printJobId?: string}) => {
            sentPayloads.push(opts);
            return {status: 'sent_to_rawbt', printJobId: opts.printJobId};
          },
        },
      },
    },
  };

  try {
    await clearPrintHistoryRecords();
    const order = makeOrder({id: 'ord_dup_guard_1', orderNumber: 'DS-8801', orderRevision: 2});

    // 1. Original print succeeds with honest status 'sent_to_rawbt' (never falsely 'printed')
    const first = await dispatchRawBtPrint({
      order,
      settings: sampleSettings,
      jobType: 'counter_pos_receipt',
      paperWidth: '56mm',
      requestedByRole: 'counter',
      connectionMode: 'rawbt',
    });
    assert.equal(first.ok, true);
    assert.equal(first.honestStatus, 'sent_to_rawbt');
    assert.equal(first.job.status, 'sent_to_rawbt');
    assert.equal(first.job.paperWidth, '56mm');
    assert.equal(first.job.isReprint, false);
    assert.equal(sentPayloads.length, 1);

    // 2. Duplicate print of same revision + jobType is blocked
    const dup = await dispatchRawBtPrint({
      order,
      settings: sampleSettings,
      jobType: 'counter_pos_receipt',
      paperWidth: '56mm',
      requestedByRole: 'counter',
      connectionMode: 'rawbt',
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.duplicateBlocked, true);
    assert.equal(sentPayloads.length, 1);

    // 3. Controlled explicit reprint succeeds and marks isReprint: true
    const reprint = await dispatchRawBtPrint({
      order,
      settings: sampleSettings,
      jobType: 'counter_pos_receipt',
      paperWidth: '56mm',
      requestedByRole: 'counter',
      explicitReprint: true,
      connectionMode: 'rawbt',
    });
    assert.equal(reprint.ok, true);
    assert.equal(reprint.honestStatus, 'sent_to_rawbt');
    assert.equal(reprint.job.isReprint, true);
    assert.equal(sentPayloads.length, 2);

    // 4. Print history recorded both dispatched jobs
    const history = await loadPrintHistoryRecords(10);
    assert.equal(history.length, 2);
    assert.equal(history[0].orderNumber, 'DS-8801');
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test('Explicit RawBT mode fails honestly instead of substituting browser window.print()', async () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).window;

  try {
    const res = await dispatchRawBtTextPrint({
      plainText: 'TEST RAWBT ONLY',
      paperWidth: '80mm',
      title: 'RawBT-Only',
      connectionMode: 'rawbt',
    });
    assert.equal(res.ok, false);
    assert.equal(res.honestStatus, 'failed');
    assert.equal(res.channel, 'rawbt');
    assert.match(res.message, /ru\.a402d\.rawbtprinter|unavailable/i);
  } finally {
    if (prevWindow !== undefined) (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('Private LAN IPv4 validation prevents SSRF on Wi-Fi/LAN TCP printing', () => {
  assert.equal(isValidLanHost('192.168.1.100'), true);
  assert.equal(isValidLanHost('10.0.0.25'), true);
  assert.equal(isValidLanHost('172.16.5.10'), true);
  assert.equal(isValidLanHost('127.0.0.1'), true);
  assert.equal(isValidLanHost('8.8.8.8'), false);
  assert.equal(isValidLanHost('169.254.169.254'), false);
  assert.equal(isValidLanHost('example.com'), false);
  assert.equal(isValidLanHost('192.168.1.999'), false);
  assert.equal(validatePrinterPort(9100), true);
  assert.equal(validatePrinterPort(0), false);
  assert.equal(validatePrinterPort(70000), false);
});
