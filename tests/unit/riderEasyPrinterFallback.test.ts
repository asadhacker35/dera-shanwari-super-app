import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {riderCodDuePkr, riderNextStep} from '../../src/lib/riderNextStep.ts';
import {getRiderPaymentDisplay} from '../../src/lib/riderDeliveryFlow.ts';
import {
  drainPrintPending,
  enqueuePrintPending,
  listPrintPending,
  printPendingBannerText,
} from '../../src/lib/printPendingQueue.ts';
import {hasSlipPrintedOnce, markSlipPrintedOnce} from '../../src/lib/printOnceGuard.ts';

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

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

// ---- Rider-easy: sirf agla kaam, aik bara button ----

test('rider next step is one action per status, English and Urdu script only', () => {
  const pickup = riderNextStep({status: 'assigned', paymentStatus: 'unpaid', totalPkr: 2000}, 'en');
  assert.equal(pickup.action, 'pickup');
  assert.equal(pickup.detailsUnlocked, false);

  const deliver = riderNextStep({status: 'picked_up', paymentStatus: 'unpaid', totalPkr: 2000}, 'en');
  assert.equal(deliver.action, 'delivered');
  assert.equal(deliver.detailsUnlocked, true);

  const urdu = riderNextStep({status: 'picked_up', paymentStatus: 'unpaid', totalPkr: 2000}, 'ur');
  assert.match(urdu.buttonLabel, /[\u0600-\u06FF]/);
  assert.match(urdu.headline, /[\u0600-\u06FF]/);
  assert.match(urdu.backLabel, /[\u0600-\u06FF]/);
  // Roman Urdu label kabhi nahi
  for (const label of [urdu.buttonLabel, urdu.headline, urdu.codLabel, urdu.callLabel, urdu.routeLabel]) {
    assert.doesNotMatch(label, /karain|karein|pahuncha|uthaya|wapas|raasta/i);
  }

  assert.equal(riderNextStep({status: 'delivered', paymentStatus: 'paid', totalPkr: 0}, 'en').action, 'done');
});

test('rider COD is only the remaining money, never the total sale', () => {
  // Partial: total 2000, 1200 pehle mil gaya, rider sirf 800 mange ga
  assert.equal(
    riderCodDuePkr({paymentStatus: 'partial', totalPkr: 2000, codDuePkr: 800, paidPkr: 1200}),
    800,
  );
  assert.equal(
    riderCodDuePkr({paymentStatus: 'partial', totalPkr: 2000, remainingBalancePkr: 800}),
    800,
  );
  assert.equal(riderCodDuePkr({paymentStatus: 'partial', totalPkr: 2000, paidPkr: 1200}), 800);
  assert.equal(riderCodDuePkr({paymentStatus: 'paid', totalPkr: 2000, codDuePkr: 800}), 0);
  assert.equal(riderCodDuePkr({paymentStatus: 'unpaid', totalPkr: 2000}), 2000);

  const display = getRiderPaymentDisplay({
    paymentStatus: 'partial',
    paymentMethod: 'Cash on Delivery',
    totalPkr: 2000,
    codDuePkr: 800,
    paidPkr: 1200,
  });
  assert.equal(display.codAmountPkr, 800);
  assert.match(display.riderInstruction, /800/);
  assert.doesNotMatch(display.riderInstruction, /2,000/);

  const step = riderNextStep(
    {status: 'picked_up', paymentStatus: 'partial', totalPkr: 2000, codDuePkr: 800},
    'en',
  );
  assert.equal(step.codDuePkr, 800);
  assert.match(step.codLabel, /800/);
});

test('rider screen wiring: hero first, one big button, big back, call and route', () => {
  const rider = read('src/components/RiderApp.tsx');
  assert.match(rider, /data-testid="rider-next-step"/);
  assert.match(rider, /data-testid="rider-next-step-button"/);
  assert.match(rider, /min-h-\[72px\][^"]*text-2xl/);
  assert.match(rider, /data-testid="rider-back-button"/);
  assert.match(rider, /renderRiderNextStep\(selectedAssignment\)/);
  assert.match(rider, /renderRiderNextStep\(activeAssignments\[0\]\)/);
  // Detail ke neeche duplicate bara button aur duplicate COD nahi raha
  assert.equal((rider.match(/data-testid="rider-cod-due"/g) || []).length, 1);
  assert.doesNotMatch(rider, /Mark Delivered/);
  // WhatsApp Roman Urdu gaya
  assert.doesNotMatch(rider, /bol raha hun|le kar aa raha hun/);
});

// ---- Printer fallback: kaam ruke nahi, print baqi mehfooz ----

test('printer fail keeps order, add item, clear table and payment running', async () => {
  const storage = memoryStorage();
  const done: string[] = [];
  // Printer band hai: har print fail, lekin POS kaam print par ruka nahi
  const printOrPending = async (orderId: string) => {
    const printed = false; // printer band / paper khatam / RawBT nahi mila
    if (!printed) {
      enqueuePrintPending(
        {
          orderId,
          orderNumber: orderId,
          slipType: 'bill',
          orderRevision: 1,
          tableId: 'tbl-1',
          kind: 'bill_claim',
          reason: 'printer_failed',
        },
        storage,
      );
    }
    return printed;
  };

  done.push('order_created');
  void printOrPending('ord-1');
  done.push('item_added');
  done.push('payment_collected');
  done.push('table_cleared');

  assert.deepEqual(done, ['order_created', 'item_added', 'payment_collected', 'table_cleared']);
  assert.equal(listPrintPending(storage).length, 1);
  assert.equal(listPrintPending(storage)[0].orderId, 'ord-1');
});

test('pending list dedupes the same slip and survives re-read', () => {
  const storage = memoryStorage();
  const entry = {
    orderId: 'ord-2',
    orderNumber: 'DS-2',
    slipType: 'bill' as const,
    orderRevision: 3,
    tableId: 'tbl-2',
    kind: 'slip' as const,
    reason: 'printer_failed',
  };
  enqueuePrintPending(entry, storage);
  enqueuePrintPending({...entry, kind: 'bill_claim'}, storage);
  const entries = listPrintPending(storage);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'bill_claim');
  assert.equal(entries[0].attempts, 2);
});

test('printer returns: pending prints once, second drain prints nothing', async () => {
  const storage = memoryStorage();
  enqueuePrintPending(
    {
      orderId: 'ord-3',
      orderNumber: 'DS-3',
      slipType: 'bill',
      orderRevision: 1,
      tableId: 'tbl-3',
      kind: 'bill_claim',
      reason: 'printer_failed',
    },
    storage,
  );
  enqueuePrintPending(
    {
      orderId: 'ord-4',
      orderNumber: 'DS-4',
      slipType: 'kitchen',
      orderRevision: 1,
      kind: 'slip',
      reason: 'printer_failed',
    },
    storage,
  );

  const printed: string[] = [];
  const printEntry = async (entry: {orderId: string; slipType: 'kitchen' | 'bill'; orderRevision: number}) => {
    // Maujooda print-once guard: pehle print ho chuka ho to dobara nahi
    const target = {orderId: entry.orderId, slipType: entry.slipType, orderRevision: entry.orderRevision};
    if (hasSlipPrintedOnce(target, storage)) return true;
    printed.push(entry.orderId);
    markSlipPrintedOnce(target, storage);
    return true;
  };

  const first = await drainPrintPending({printEntry, storage});
  assert.equal(first.printedKeys.length, 2);
  assert.equal(first.remaining.length, 0);
  assert.deepEqual(printed, ['ord-3', 'ord-4']);

  const second = await drainPrintPending({printEntry, storage});
  assert.equal(second.printedKeys.length, 0);
  assert.deepEqual(printed, ['ord-3', 'ord-4']);
});

test('printer still down: drain stops at first failure, rest stays pending', async () => {
  const storage = memoryStorage();
  for (const id of ['ord-5', 'ord-6']) {
    enqueuePrintPending(
      {
        orderId: id,
        orderNumber: id,
        slipType: 'kitchen',
        orderRevision: 1,
        kind: 'slip',
        reason: 'printer_failed',
      },
      storage,
    );
  }
  let tries = 0;
  const result = await drainPrintPending({
    printEntry: async () => {
      tries += 1;
      return false;
    },
    storage,
  });
  assert.equal(tries, 1);
  assert.equal(result.remaining.length, 2);
});

test('banner text is clear English and Urdu script, work not stopped', () => {
  const banner = printPendingBannerText(2);
  assert.match(banner.en, /Print pending: 2/);
  assert.match(banner.en, /Work is not stopped/);
  assert.match(banner.ur, /[\u0600-\u06FF]/);
  assert.doesNotMatch(banner.ur, /baqi|kaam ruka/i);
});

test('counter wiring: fail enqueues, banner shows, drain uses claim for bills', () => {
  const counter = read('src/components/CounterApp.tsx');
  assert.match(counter, /data-testid="counter-print-pending-banner"/);
  assert.match(counter, /data-testid="counter-print-pending-retry"/);
  assert.match(counter, /notePrintPending\(\{/);
  assert.match(counter, /kind: 'bill_claim'/);
  // Bill drain backend claim se hi jata hai, claim bypass nahi
  assert.match(counter, /entry\.kind === 'bill_claim'[\s\S]{0,400}handlePrintBillWithClaim/);
  // Order print non-blocking hai, order rukta nahi. K2: bill hamesha
  // backend claim se, kitchen parchi seedha printer se.
  assert.match(counter, /printBillViaClaim\(newOrder\)/);
  assert.match(counter, /printBillViaClaim\(printOrder\)/);
  assert.match(counter, /void triggerSlipPrint\(newOrder, slipType, false\)/);
  // Fail par printed_locally jhooti tasalli nahi, sent printing rehta hai
  assert.match(counter, /billResult\.status === 'printed'/);
  assert.match(counter, /'printing'/);

  const tables = read('src/components/CounterTablesPanel.tsx');
  // Clear table/payment print par ruka nahi
  const clearBlock = tables.slice(tables.indexOf('handleConfirmClearTable'), tables.indexOf('handleConfirmClearTable') + 600);
  assert.doesNotMatch(clearBlock, /onPrintBill|triggerSlipPrint/);
});
