import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkDuplicateWhatsAppImport,
  computeWhatsAppOrderFingerprint,
  createMatchedWhatsAppLineFromMenuItem,
  parseWhatsAppOrderText,
  recalculateWhatsAppOrderTotals,
  recordImportedWhatsAppFingerprint,
  validateAndBuildWhatsAppOrderItems,
} from '../../src/lib/whatsappOrderParser';
import {
  detectOfflineFinancialConflict,
  dismissSyncConflictIdb,
  listSyncConflictsIdb,
  recordSyncConflict,
  savePrinterSettingsIdb,
  loadPrinterSettingsIdb,
} from '../../src/lib/offlineWorkspaceIdb';
import {
  dispatchRawBtPrint,
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
  getPrintSignature,
  hasAlreadyPrintedRevision,
} from '../../src/lib/rawbtPrint';
import {resolvePortalSyncDisplayState} from '../../src/components/PortalSyncStatusBadge';
import {
  computeRetryBackoffMs,
  sortOfflineOperationsByPriority,
  type SupabaseOfflineOperation,
} from '../../src/lib/supabaseOfflineSync';
import {
  getDefaultOfflineCatalog,
  getDefaultOfflineTablesAndFloors,
} from '../../src/lib/localCache';
import type {MenuItem, OrderRecord, RestaurantSettings} from '../../src/types';

// Minimal localStorage shim for Node unit tests
function installMockStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as {localStorage: Storage}).localStorage = {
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

const SAMPLE_MENU: MenuItem[] = [
  {
    id: 'dish_chicken_karahi',
    slug: 'special-chicken-karahi',
    categoryId: 'cat_karahi',
    categoryName: 'Karahi',
    name: 'Special Chicken Karahi',
    pricePkr: 1400,
    variants: [
      {id: 'v_chk_half', name: 'Half', priceDeltaPkr: 0},
      {id: 'v_chk_full', name: 'Full', priceDeltaPkr: 1200},
    ],
    modifiers: [{id: 'm_extra_raita', name: 'Extra Raita', priceDeltaPkr: 100}],
    imageUrl: '',
    available: true,
    sortOrder: 1,
  },
  {
    id: 'dish_mutton_karahi',
    slug: 'mutton-shanwari-karahi',
    categoryId: 'cat_karahi',
    categoryName: 'Karahi',
    name: 'Mutton Shanwari Karahi',
    pricePkr: 2200,
    variants: [
      {id: 'v_mut_half', name: 'Half', priceDeltaPkr: 0},
      {id: 'v_mut_full', name: 'Full', priceDeltaPkr: 2000},
    ],
    imageUrl: '',
    available: true,
    sortOrder: 2,
  },
  {
    id: 'dish_garlic_naan',
    slug: 'garlic-naan',
    categoryId: 'cat_tandoor',
    categoryName: 'Tandoor',
    name: 'Garlic Naan',
    pricePkr: 90,
    imageUrl: '',
    available: true,
    sortOrder: 3,
  },
  {
    id: 'dish_seekh_kabab',
    slug: 'beef-seekh-kabab',
    categoryId: 'cat_bbq',
    categoryName: 'BBQ',
    name: 'Beef Seekh Kabab',
    pricePkr: 650,
    imageUrl: '',
    available: true,
    sortOrder: 4,
  },
];

const SAMPLE_SETTINGS: RestaurantSettings = {
  id: 'main',
  name: 'Dera Shanwari',
  urduName: 'ڈیرہ شنواری',
  descriptor: 'Authentic Shinwari Karahi & BBQ',
  logoUrl: '',
  officialWhatsApp: '923001234567',
  phone: '03001234567',
  address: 'Main Boulevard, Islamabad',
  openingHours: '12:00 PM - 2:00 AM',
  deliveryAreas: 'Islamabad',
  taxPercent: 0,
  defaultDeliveryFeePkr: 150,
  deliveryFeePresets: [100, 150, 200],
  allowCustomDeliveryFee: true,
  paymentMethods: ['Cash', 'EasyPaisa', 'JazzCash', 'Bank Transfer'],
  receiptFooter: 'Thank you for dining with Dera Shanwari!',
  prepTargetMinutes: 25,
  language: 'en',
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: false,
  localBridgeUrl: '',
  updatedAt: new Date().toISOString(),
};

test('1. Parses complete Customer Website WhatsApp order & recalculates from live menu prices', () => {
  const message = [
    '*DERA SHANWARI — NEW ORDER*',
    'Order #: DS-8821',
    'Type: DELIVERY',
    'Name: Hamza Tariq',
    'Phone: 0301-5559988',
    'Address: House 22, Street 7, G-11/3, Islamabad',
    'Landmark: Opposite Green Park Gate 2',
    'GPS Pin: https://www.google.com/maps?q=33.668912,72.998123',
    '',
    '*Items:*',
    '- 1x Special Chicken Karahi [Full, Extra Raita] @ Rs 2500 = Rs 2500',
    '- 4x Garlic Naan @ Rs 80 = Rs 320',
    '',
    'Subtotal: Rs 2820',
    'Offer Discount: -Rs 200',
    'Delivery Fee: Rs 150',
    '*Total: Rs 2770*',
    'Payment: EasyPaisa (TID: EP998123)',
    'Note: Less oil please',
  ].join('\n');

  const parsed = parseWhatsAppOrderText(message, SAMPLE_MENU, 150);

  assert.equal(parsed.customerName, 'Hamza Tariq');
  assert.equal(parsed.customerPhone, '03015559988');
  assert.equal(parsed.deliveryAddress, 'House 22, Street 7, G-11/3, Islamabad');
  assert.equal(parsed.deliveryInstructions, 'Opposite Green Park Gate 2');
  assert.equal(parsed.orderType, 'delivery');
  assert.equal(parsed.paymentMethod, 'EasyPaisa');
  assert.equal(parsed.transactionId, 'EP998123');
  assert.equal(parsed.notes, 'Less oil please');
  assert.equal(parsed.discountPkr, 200);
  assert.equal(parsed.deliveryFeePkr, 150);
  assert.equal(parsed.deliveryLat, 33.668912);
  assert.equal(parsed.deliveryLng, 72.998123);

  // Prices recalculated strictly from live menu:
  // Special Chicken Karahi Full (1400 + 1200 = 2600) + Extra Raita (100) = 2700
  // 4x Garlic Naan @ 90 = 360
  // Subtotal = 3060, Discount = 200, Delivery = 150 -> Grand Total = 3010
  assert.equal(parsed.parsedLines.length, 2);
  assert.equal(parsed.parsedLines[0].status, 'matched');
  assert.equal(parsed.parsedLines[0].matchedMenuItemId, 'dish_chicken_karahi');
  assert.equal(parsed.parsedLines[0].menuUnitPricePkr, 2700);
  assert.equal(parsed.parsedLines[1].matchedMenuItemId, 'dish_garlic_naan');
  assert.equal(parsed.parsedLines[1].menuUnitPricePkr, 90);
  assert.equal(parsed.subtotalPkr, 3060);
  assert.equal(parsed.totalPkr, 3010);
  assert.equal(parsed.unmatchedLines.length, 0);
  assert.equal(parsed.missingFields.length, 0);
});

test('2. Parses Roman Urdu & mixed-language WhatsApp messages cleanly', () => {
  const romanUrduMsg = [
    'Naam: Bilal Ahmed',
    'Rabta: 03331234567',
    'Pata: Flat 4B, Sector F-8 Markaz',
    'Hidayat: Call kar dena gate pe',
    'Items:',
    'ek Mutton Shanwari Karahi aadha (kam mirch)',
    'char Garlic Naan',
    'do Beef Seekh Kabab',
    'Discount: 100',
    'Payment: JazzCash',
  ].join('\n');

  const parsed = parseWhatsAppOrderText(romanUrduMsg, SAMPLE_MENU, 150);

  assert.equal(parsed.customerName, 'Bilal Ahmed');
  assert.equal(parsed.customerPhone, '03331234567');
  assert.equal(parsed.deliveryAddress, 'Flat 4B, Sector F-8 Markaz');
  assert.equal(parsed.deliveryInstructions, 'Call kar dena gate pe');
  assert.equal(parsed.paymentMethod, 'JazzCash');
  assert.equal(parsed.discountPkr, 100);
  assert.equal(parsed.items.length, 3);
  assert.equal(parsed.parsedLines[0].matchedMenuItemId, 'dish_mutton_karahi');
  assert.equal(parsed.parsedLines[0].selectedVariation, 'Half');
  assert.equal(parsed.parsedLines[0].specialInstruction, 'kam mirch');
  assert.equal(parsed.parsedLines[1].quantity, 4);
  assert.equal(parsed.parsedLines[2].quantity, 2);
  // Subtotal: 2200 + (4*90=360) + (2*650=1300) = 3860
  // Grand Total: 3860 - 100 + 150 = 3910
  assert.equal(parsed.subtotalPkr, 3860);
  assert.equal(parsed.totalPkr, 3910);
});

test('3. Flags Item Not Found, never invents menu items, and blocks order creation until manually resolved', () => {
  const msgWithUnknown = [
    'Name: Saad Malik',
    'Phone: 03219876543',
    'Address: Street 10, DHA Phase 2',
    'Items:',
    '- 1x Special Chicken Karahi (Half)',
    '- 2x Mystery Dragon Platter',
  ].join('\n');

  const parsed = parseWhatsAppOrderText(msgWithUnknown, SAMPLE_MENU, 150);

  assert.equal(parsed.parsedLines.length, 2);
  assert.equal(parsed.parsedLines[0].status, 'matched');
  assert.equal(parsed.parsedLines[1].status, 'not_found');
  assert.equal(parsed.parsedLines[1].matchedMenuItemId, undefined);
  assert.equal(parsed.items.length, 1); // Only the matched item! No invented item!
  assert.equal(parsed.unmatchedLines.length, 1);

  // Strict validation MUST block order creation while "Item Not Found" remains
  const blocked = validateAndBuildWhatsAppOrderItems(parsed.parsedLines);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.unmatchedCount, 1);
    assert.match(blocked.message, /Item Not Found/);
  }

  // Operator manually maps unmatched line to Beef Seekh Kabab
  const resolvedLines = parsed.parsedLines.map((line) =>
    line.status === 'not_found'
      ? createMatchedWhatsAppLineFromMenuItem(SAMPLE_MENU[3], {
          rowId: line.rowId,
          rawLine: line.rawLine,
          rawDishName: line.rawDishName,
          quantity: line.quantity,
        })
      : line,
  );
  const valid = validateAndBuildWhatsAppOrderItems(resolvedLines);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.items.length, 2);
    assert.equal(valid.items[1].itemId, 'dish_seekh_kabab');
    assert.equal(valid.items[1].lineTotalPkr, 1300);
  }

  const recalc = recalculateWhatsAppOrderTotals(resolvedLines, {
    orderType: 'delivery',
    deliveryFeePkr: 150,
    discountPkr: 0,
  });
  assert.equal(recalc.subtotalPkr, 2700);
  assert.equal(recalc.totalPkr, 2850);
});

test('4. Missing customer fields stay empty & editable (never invented)', () => {
  const partialMsg = [
    'Items:',
    '- 2x Garlic Naan',
  ].join('\n');

  const parsed = parseWhatsAppOrderText(partialMsg, SAMPLE_MENU, 150);
  assert.equal(parsed.customerName, '');
  assert.equal(parsed.customerPhone, '');
  assert.equal(parsed.deliveryAddress, '');
  assert.ok(parsed.missingFields.includes('customerName'));
  assert.ok(parsed.missingFields.includes('customerPhone'));
  assert.ok(parsed.missingFields.includes('deliveryAddress'));
});

test('5. Duplicate WhatsApp paste detection prevents duplicate order creation', () => {
  installMockStorage();
  const msg = 'Name: Kashif\nPhone: 03009998877\nType: Takeaway\nItems:\n- 2x Beef Seekh Kabab';
  const fp1 = computeWhatsAppOrderFingerprint(msg);
  const fp2 = computeWhatsAppOrderFingerprint(`  ${msg}\n`);
  assert.equal(fp1, fp2);

  const parsed = parseWhatsAppOrderText(msg, SAMPLE_MENU, 150);
  assert.equal(checkDuplicateWhatsAppImport(parsed.fingerprint, []).isDuplicate, false);

  recordImportedWhatsAppFingerprint({
    fingerprint: parsed.fingerprint,
    idempotencyKey: parsed.idempotencyKey,
    orderId: 'wa_ord_1',
    orderNumber: 'DS-WA-1001',
    importedAt: new Date().toISOString(),
  });

  const dup = checkDuplicateWhatsAppImport(parsed.fingerprint, []);
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.existingOrderNumber, 'DS-WA-1001');
});

test('6. Offline Waiter kitchen ticket contains all 7 required fields & blocks accidental duplicate prints', async () => {
  installMockStorage();
  const waiterOrder: OrderRecord = {
    id: 'wtr_offline_101',
    orderNumber: 'DS-4401-WTR',
    channel: 'waiter_app',
    orderType: 'dine_in',
    status: 'preparing',
    orderRevision: 1,
    tableId: 'table_5',
    tableLabel: 'Table 5',
    guestCount: 4,
    serverName: 'Usman Ali',
    items: [
      {
        lineId: 'l1',
        itemId: 'dish_chicken_karahi',
        name: 'Special Chicken Karahi (Full)',
        unitPricePkr: 2600,
        quantity: 1,
        lineTotalPkr: 2600,
        note: 'Extra spicy',
      },
      {
        lineId: 'l2',
        itemId: 'dish_garlic_naan',
        name: 'Garlic Naan',
        unitPricePkr: 90,
        quantity: 4,
        lineTotalPkr: 360,
      },
    ],
    subtotalPkr: 2960,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 2960,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    notes: '[Spice: Spicy] Serve hot with raita',
    offlinePriceSnapshot: true,
    pendingSync: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Verify 56mm, 58mm, and 80mm paper widths all format cleanly offline
  for (const width of ['56mm', '58mm', '80mm'] as const) {
    const kot = formatThermalKitchenTicket(waiterOrder, width);
    const kotFlat = kot.replace(/\s+/g, ' ');
    assert.match(kot, /Table:\s+Table 5/);
    assert.match(kot, /Order:\s+#DS-4401-WTR/);
    assert.match(kotFlat, /1x Special Chicken Karahi/);
    assert.match(kotFlat, /4x Garlic Naan/);
    assert.match(kotFlat, /Extra spicy/);
    assert.match(kotFlat, /Serve hot with raita/);
    assert.match(kot, /Time:/);
    assert.match(kot, /Waiter:\s+Usman Ali/);

    const receipt = formatThermalCustomerReceipt(waiterOrder, SAMPLE_SETTINGS, {paperWidth: width});
    assert.match(receipt, /DS-4401-WTR/);
    assert.match(receipt, /Table 5/);
  }

  // Duplicate kitchen ticket prevention per revision using real offline RawBT mock plugin (no cloud DB!)
  assert.equal(getPrintSignature(waiterOrder.id, 1, 'kitchen_ticket'), 'wtr_offline_101:rev1:kitchen_ticket');
  assert.equal(hasAlreadyPrintedRevision(waiterOrder.id, 1, 'kitchen_ticket'), false);

  let nativeCalls = 0;
  (globalThis as unknown as {window: unknown}).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        RawBtPrint: {
          printBase64: async () => {
            nativeCalls += 1;
            return {status: 'sent_to_rawbt'};
          },
        },
      },
    },
  };

  const first = await dispatchRawBtPrint({
    order: waiterOrder,
    settings: SAMPLE_SETTINGS,
    jobType: 'kitchen_ticket',
    paperWidth: '80mm',
    requestedByRole: 'waiter',
    requestedByName: 'Usman Ali',
    explicitReprint: false,
  });
  assert.equal(first.ok, true);
  assert.equal(first.duplicateBlocked, undefined);
  assert.equal(nativeCalls, 1);
  assert.equal(hasAlreadyPrintedRevision(waiterOrder.id, 1, 'kitchen_ticket'), true);

  // Accidental second tap on same revision -> BLOCKED
  const dupAttempt = await dispatchRawBtPrint({
    order: waiterOrder,
    settings: SAMPLE_SETTINGS,
    jobType: 'kitchen_ticket',
    paperWidth: '80mm',
    requestedByRole: 'waiter',
    requestedByName: 'Usman Ali',
    explicitReprint: false,
  });
  assert.equal(dupAttempt.duplicateBlocked, true);
  assert.equal(nativeCalls, 1);

  // Adding a second round increments orderRevision -> allowed to print!
  const round2 = await dispatchRawBtPrint({
    order: {...waiterOrder, orderRevision: 2},
    settings: SAMPLE_SETTINGS,
    jobType: 'kitchen_ticket',
    paperWidth: '80mm',
    requestedByRole: 'waiter',
    requestedByName: 'Usman Ali',
    explicitReprint: false,
  });
  assert.equal(round2.ok, true);
  assert.equal(nativeCalls, 2);
});

test('7. Offline financial conflict detection protects newer server payments & finalized orders', async () => {
  installMockStorage();
  const livePaidOrder: OrderRecord = {
    id: 'ord_conflict_1',
    orderNumber: 'DS-7771',
    channel: 'counter_app',
    orderType: 'dine_in',
    status: 'completed',
    orderRevision: 3,
    items: [],
    subtotalPkr: 3000,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 3000,
    paidPkr: 3000,
    paymentMethod: 'Cash',
    paymentStatus: 'paid',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Case A: Stale offline unpaid update must NOT overwrite paid/completed server order
  const c1 = detectOfflineFinancialConflict(livePaidOrder, {
    status: 'preparing',
    paidPkr: 0,
    paymentStatus: 'unpaid',
    totalPkr: 3200,
    orderRevision: 2,
  });
  assert.equal(c1.hasConflict, true);
  assert.match(c1.reason || '', /completed|PAID|paid/i);

  // Case B: Server has partial payment Rs 1500, offline stale update says Rs 0
  const livePartial: OrderRecord = {...livePaidOrder, status: 'preparing', paidPkr: 1500, paymentStatus: 'partial'};
  const c2 = detectOfflineFinancialConflict(livePartial, {paidPkr: 0, paymentStatus: 'unpaid'});
  assert.equal(c2.hasConflict, true);
  assert.match(c2.reason || '', /1500/);

  // Case C: Non-conflicting fresh update passes
  const c3 = detectOfflineFinancialConflict(livePartial, {paidPkr: 3000, paymentStatus: 'paid'}, 3);
  assert.equal(c3.hasConflict, false);

  // Conflict registry persists and can be dismissed
  await recordSyncConflict({
    id: 'conf_1',
    opId: 'op_1',
    orderId: livePaidOrder.id,
    orderNumber: livePaidOrder.orderNumber,
    reason: c1.reason || 'Conflict',
    serverRevision: 3,
    queuedRevision: 2,
    detectedAt: new Date().toISOString(),
  });
  const list = await listSyncConflictsIdb();
  assert.equal(list.length, 1);
  const afterDismiss = await dismissSyncConflictIdb('conf_1');
  assert.equal(afterDismiss.length, 0);
});

test('8. Offline catalog, tables, printer settings persistence, sync priority & compact header states', async () => {
  installMockStorage();
  const catalog = getDefaultOfflineCatalog();
  const layout = getDefaultOfflineTablesAndFloors();
  assert.ok(catalog.categories.length > 0);
  assert.ok(catalog.menuItems.length > 0);
  assert.ok(layout.tables.length >= 10);

  await savePrinterSettingsIdb({
    paperWidth: '58mm',
    customCols: 32,
    connectionMode: 'rawbt',
    rawbtTransport: 'bluetooth',
    printMode: 'rawbt',
    updatedAt: new Date().toISOString(),
  });
  const restoredPrinter = await loadPrinterSettingsIdb();
  assert.equal(restoredPrinter?.paperWidth, '58mm');
  assert.equal(restoredPrinter?.rawbtTransport, 'bluetooth');

  // Verify exact 4 header badge states
  assert.equal(
    resolvePortalSyncDisplayState({isOnline: true, isSyncing: false, pendingCount: 0, lastSyncError: null, conflictCount: 0}),
    'ONLINE',
  );
  assert.equal(
    resolvePortalSyncDisplayState({isOnline: false, isSyncing: false, pendingCount: 3, lastSyncError: null, conflictCount: 0}),
    'OFFLINE',
  );
  assert.equal(
    resolvePortalSyncDisplayState({isOnline: true, isSyncing: true, pendingCount: 2, lastSyncError: null, conflictCount: 0}),
    'SYNCING',
  );
  assert.equal(
    resolvePortalSyncDisplayState({isOnline: true, isSyncing: false, pendingCount: 0, lastSyncError: 'Conflict', conflictCount: 1}),
    'SYNC ERROR',
  );

  // Verify causal priority ordering (create_order -> transition_order -> record_payment)
  const ops: SupabaseOfflineOperation[] = [
    {
      id: '3',
      idempotencyKey: 'k3',
      deviceId: 'dev1',
      appRole: 'counter',
      operationType: 'record_payment',
      entityType: 'payments',
      payload: {},
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: '2026-01-01T10:00:00.000Z',
    },
    {
      id: '1',
      idempotencyKey: 'k1',
      deviceId: 'dev1',
      appRole: 'counter',
      operationType: 'create_order',
      entityType: 'orders',
      payload: {},
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: '2026-01-01T10:00:05.000Z',
    },
    {
      id: '2',
      idempotencyKey: 'k2',
      deviceId: 'dev1',
      appRole: 'waiter',
      operationType: 'transition_order',
      entityType: 'orders',
      payload: {},
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: '2026-01-01T10:00:02.000Z',
    },
  ];
  const sorted = sortOfflineOperationsByPriority(ops);
  assert.deepEqual(
    sorted.map((o) => o.operationType),
    ['create_order', 'transition_order', 'record_payment'],
  );
  assert.ok(computeRetryBackoffMs(1) < computeRetryBackoffMs(3));
});
