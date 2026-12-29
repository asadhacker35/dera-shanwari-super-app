import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPrintOrderSnapshot,
  drainPrintPending,
  enqueuePrintPending,
  listPrintPending,
} from '../../src/lib/printPendingQueue.ts';
import type {OrderRecord} from '../../src/types.ts';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

const sampleOrder = {
  id: 'ord-k2-1',
  firestoreDocId: 'ord-k2-1',
  orderNumber: 'DS-1001',
  channel: 'counter_app',
  orderType: 'dine_in',
  status: 'completed',
  tableId: 'table_4',
  tableLabel: 'Table 4',
  items: [{id: 'i1', name: 'Karahi', quantity: 1, unitPricePkr: 2000, totalPkr: 2000}],
  subtotalPkr: 2000,
  discountPkr: 0,
  taxPkr: 0,
  deliveryFeePkr: 0,
  extraChargesPkr: 0,
  totalPkr: 2000,
  paidPkr: 2000,
  paymentMethod: 'Cash',
  paymentStatus: 'paid',
  orderRevision: 2,
  paymentProofDataUrl: 'data:image/png;base64,SECRETISH',
  deliveryLat: 32.5,
  deliveryLng: 73.5,
  transactionId: 'TID-123',
  createdAt: '2026-12-27T10:00:00.000Z',
  updatedAt: '2026-12-27T11:00:00.000Z',
} as unknown as OrderRecord;

test('K2 drain: atki entry skip, baqi print chalein, atki entry delete nahi', async () => {
  const storage = memoryStorage();
  // Purani entry: order clear/complete, snapshot nahi. Ye pehle baqi rok deti thi.
  enqueuePrintPending(
    {
      orderId: 'ord-gone',
      orderNumber: 'DS-GONE',
      slipType: 'bill',
      orderRevision: 1,
      kind: 'bill_claim',
      reason: 'printer_failed',
    },
    storage,
  );
  enqueuePrintPending(
    {
      orderId: 'ord-k2-1',
      orderNumber: 'DS-1001',
      slipType: 'bill',
      orderRevision: 2,
      tableId: 'table_4',
      kind: 'bill_claim',
      reason: 'printer_failed',
      orderSnapshot: buildPrintOrderSnapshot(sampleOrder),
    },
    storage,
  );
  const tried: string[] = [];
  const result = await drainPrintPending({
    storage,
    printEntry: async (entry) => {
      tried.push(entry.orderId);
      // CounterApp wala sach: live order ya snapshot na ho to skipped.
      const ord = entry.orderSnapshot;
      if (!ord) return 'skipped' as const;
      return true;
    },
  });
  assert.deepEqual(tried, ['ord-gone', 'ord-k2-1']);
  assert.equal(result.skippedKeys.length, 1);
  assert.equal(result.printedKeys.length, 1);
  // Atki entry mehfooz hai, khamoshi se delete nahi hui.
  assert.deepEqual(
    result.remaining.map((e) => e.orderId),
    ['ord-gone'],
  );
  assert.equal(listPrintPending(storage).length, 1);
});

test('K2 snapshot: bill field mehfooz, proof GPS TID snapshot mein nahi', () => {
  const snap = buildPrintOrderSnapshot(sampleOrder) as unknown as Record<string, unknown>;
  assert.equal(snap.orderNumber, 'DS-1001');
  assert.equal(snap.tableId, 'table_4');
  assert.equal(snap.totalPkr, 2000);
  assert.equal(Array.isArray(snap.items), true);
  assert.equal('paymentProofDataUrl' in snap, false);
  assert.equal('deliveryLat' in snap, false);
  assert.equal('transactionId' in snap, false);
});

test('K2 Counter sab bill raaste backend claim se, kitchen seedha', () => {
  const counter = read('src/components/CounterApp.tsx');
  // Pipeline ke teen Print Bill button claim helper se
  assert.equal(counter.split('void printBillViaClaim(order)').length - 1, 3);
  // POS submit bill: naya order aur add-on dono claim se
  assert.match(counter, /printBillViaClaim\(newOrder\)/);
  assert.match(counter, /addOnSyncPromise\.then\(\(\) => printBillViaClaim\(printOrder\)\)/);
  // AI bill aur onPrintSlip bill claim se
  assert.match(counter, /const billResult = await printBillViaClaim\(matched\)/);
  assert.match(counter, /if \(type === 'bill'\) \{\s*await printBillViaClaim\(ord\)/);
  // Drain bill claim se, snapshot fallback aur skip ke saath
  assert.match(counter, /liveOrd \|\| entry\.orderSnapshot/);
  assert.match(counter, /return 'skipped' as const/);
  assert.match(counter, /entry\.kind === 'bill_claim' \|\| entry\.slipType === 'bill'/);
  // triggerSlipPrint bill sirf claim handler ke andar, claim ke baad
  const billPrints = [...counter.matchAll(/triggerSlipPrint\((\w+), 'bill'/g)];
  assert.equal(billPrints.length, 1);
  const claimAt = counter.indexOf('await client.claimBillPrint({');
  const printAt = counter.indexOf("triggerSlipPrint(ord, 'bill'");
  assert.ok(claimAt > 0 && printAt > claimAt);
  // Purane bypass raaste band
  assert.doesNotMatch(counter, /triggerSlipPrint\(order, 'bill'/);
  assert.doesNotMatch(counter, /triggerSlipPrint\(newOrder, 'bill'/);
  assert.doesNotMatch(counter, /triggerSlipPrint\(printOrder, 'bill'/);
});

test('K2 browser dialog cancel par printed mark nahi, sent confirm lazmi', () => {
  const counter = read('src/components/CounterApp.tsx');
  const browserBlock = counter.slice(
    counter.indexOf("if (printMode === 'browser')"),
    counter.indexOf("const jobType = slipType === 'kitchen'"),
  );
  assert.ok(browserBlock.length > 200);
  // Dialog khulne par printed mark, count ya promotion bilkul nahi
  assert.doesNotMatch(browserBlock, /markSlipPrintedOnce/);
  assert.doesNotMatch(browserBlock, /customerPrintCount/);
  assert.doesNotMatch(browserBlock, /kitchenPromotion/);
  assert.doesNotMatch(browserBlock, /notePrintDone/);
  assert.match(browserBlock, /'sent_to_rawbt'/);
  assert.match(browserBlock, /window\.print\(\)/);
  // Staff confirm bar: kagaz nikle tab confirm, na nikle fail/retry
  assert.match(counter, /data-testid="counter-bill-confirm-bar"/);
  assert.match(counter, /'confirm_sent_printed'/);
  assert.match(counter, /'sent_failed_retry'/);
  // Confirm par hi local printed mark lagta hai
  const confirmBlock = counter.slice(
    counter.indexOf("action === 'confirm_sent_printed'"),
    counter.indexOf("action === 'sent_failed_retry'"),
  );
  assert.match(confirmBlock, /markBillPrintedLocally\(\)/);
});

test('K2 tsc tableId aur hero hours closes 12 am, asal settings pehle', () => {
  const store = read('src/lib/customerStore.ts');
  assert.match(store, /interface LocalCustomerOrderSummary \{[\s\S]{0,300}tableId\?: string;/);
  const customer = read('src/components/CustomerApp.tsx');
  assert.match(customer, /tableId: rec\.tableId,/);
  assert.match(customer, /tableId: orderType === 'dine_in' \? resolvedTableId : undefined,/);
  // Asal settings pehle, fallback har jagah closes 12 am se milta
  assert.match(customer, /settings\.openingHours \|\| '10:00 AM – 12:00 AM'/);
  assert.doesNotMatch(customer, /11:00 AM - 01:00 AM|12:00 PM – 2:00 AM/);
  const settingsPanel = read('src/components/CustomerSettingsPanel.tsx');
  assert.doesNotMatch(settingsPanel, /12:00 PM – 2:00 AM/);
});
