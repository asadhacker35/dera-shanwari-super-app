import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  clearPrintHistoryRecords,
  dispatchRawBtPrint,
  setRawBtTransportSetting,
} from '../../src/lib/rawbtPrint';
import type {OrderRecord, RestaurantSettings} from '../../src/types';

const sampleSettings: RestaurantSettings = {
  id: 'main',
  name: 'Dera Shanwari',
  urduName: 'دیره شنواری',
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
  receiptFooter: 'Thank you!',
  prepTargetMinutes: 20,
  language: 'en',
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: false,
  localBridgeUrl: '',
};

function makeOrder(id: string): OrderRecord {
  return {
    id,
    orderNumber: 'DS-AUDIT-1',
    channel: 'waiter_app',
    orderType: 'dine_in',
    status: 'preparing',
    tableLabel: 'Table 5',
    guestCount: 3,
    serverName: 'Ali',
    items: [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Mutton Karahi',
        unitPricePkr: 2400,
        quantity: 1,
        lineTotalPkr: 2400,
      },
    ],
    subtotalPkr: 2400,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 2400,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    orderRevision: 1,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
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
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

test('Root firestore.indexes.json contains required composite indexes for orders and khataTransactions', () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8');
  const parsed = JSON.parse(raw) as {
    indexes: Array<{collectionGroup: string; fields: Array<{fieldPath: string; order: string}>}>;
  };
  const hasIndex = (group: string, f0: string, f1: string) =>
    parsed.indexes.some(
      (idx) =>
        idx.collectionGroup === group &&
        idx.fields.length === 2 &&
        idx.fields[0].fieldPath === f0 &&
        idx.fields[0].order === 'ASCENDING' &&
        idx.fields[1].fieldPath === f1 &&
        idx.fields[1].order === 'DESCENDING',
    );

  assert.equal(hasIndex('orders', 'orderType', 'createdAt'), true);
  assert.equal(hasIndex('orders', 'riderId', 'createdAt'), true);
  assert.equal(hasIndex('orders', 'customerUid', 'createdAt'), true);
  assert.equal(hasIndex('khataTransactions', 'customerId', 'createdAt'), true);
  assert.equal(hasIndex('khataTransactions', 'dateKey', 'createdAt'), true);
  assert.equal(hasIndex('khataTransactions', 'monthKey', 'createdAt'), true);
});

test('RawBT auto mode prefers native plugin first and blocks concurrent double-tap duplicate prints', async () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevWebSocket = (globalThis as Record<string, unknown>).WebSocket;

  let wsAttempts = 0;
  let pluginCalls = 0;
  let releasePrint!: () => void;

  (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  (globalThis as Record<string, unknown>).WebSocket = class MockWs {
    constructor() {
      wsAttempts += 1;
      throw new Error('Should not probe WS before native plugin in auto mode');
    }
  };
  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        RawBtPrint: {
          isAvailable: async () => ({available: true, packageName: 'ru.a402d.rawbtprinter'}),
          printBase64: async () => {
            pluginCalls += 1;
            await new Promise<void>((resolve) => {
              releasePrint = resolve;
            });
            return {status: 'sent_to_rawbt'};
          },
        },
      },
    },
  };

  try {
    setRawBtTransportSetting('auto');
    await clearPrintHistoryRecords();
    const order = makeOrder('ord_mutex_test_1');

    const p1 = dispatchRawBtPrint({
      order,
      settings: sampleSettings,
      jobType: 'customer_receipt',
      paperWidth: '80mm',
      requestedByRole: 'waiter',
      connectionMode: 'rawbt',
    });

    // Second simultaneous tap before p1 resolves MUST be blocked by in-flight mutex
    const p2 = await dispatchRawBtPrint({
      order,
      settings: sampleSettings,
      jobType: 'customer_receipt',
      paperWidth: '80mm',
      requestedByRole: 'waiter',
      connectionMode: 'rawbt',
    });
    assert.equal(p2.ok, false);
    assert.equal(p2.duplicateBlocked, true);
    assert.equal(pluginCalls, 1);
    assert.equal(wsAttempts, 0);

    releasePrint();
    const r1 = await p1;
    assert.equal(r1.ok, true);
    assert.equal(r1.honestStatus, 'sent_to_rawbt');
    assert.equal(wsAttempts, 0);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prevStorage;
    if (prevWebSocket === undefined) delete (globalThis as Record<string, unknown>).WebSocket;
    else (globalThis as Record<string, unknown>).WebSocket = prevWebSocket;
  }
});

test('Legacy Android wrapper directories are removed from web-only repo', () => {
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'counter-app')), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'waiter-app')), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'rider-android')), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'Dera-Shanwari-Android')), false);
});

test('WaiterApp, CounterApp, and AdminDataContext preserve verified auth, UID tracking, concurrency, and index diagnostics', () => {
  const waiterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/WaiterApp.tsx'), 'utf8');
  assert.match(waiterSrc, /createdByUid:\s*user\?\.uid/);
  assert.match(waiterSrc, /actorEmail:\s*verifiedActorEmail/);
  assert.doesNotMatch(waiterSrc, /actorEmail:\s*cleanWaiter/);
  // Naya hukum 27 Dec: Waiter bill print nahi karega, bill sirf Counter
  // teen action PRINT BILL se aik dafa. Waiter sirf Kitchen Ticket.
  assert.match(waiterSrc, /Print Kitchen Ticket via RawBT/);
  assert.match(waiterSrc, /jobType: 'kitchen_ticket'/);
  assert.doesNotMatch(waiterSrc, /customer_receipt/);
  assert.doesNotMatch(waiterSrc, /Print Table Bill/);
  assert.doesNotMatch(waiterSrc, /putOutboxItem\(/);

  const counterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CounterApp.tsx'), 'utf8');
  assert.match(counterSrc, /createdByUid:\s*user\?\.uid/);
  assert.doesNotMatch(counterSrc, /tableAddItemsSupabase|isSupabaseActive/);
  assert.doesNotMatch(counterSrc, /putOutboxItem\(/);

  const ctxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(ctxSrc, /isApprovedWaiter \|\| waiterProfile\?\.status === 'approved'/);
  assert.match(ctxSrc, /requires a composite index or precondition/);
});
