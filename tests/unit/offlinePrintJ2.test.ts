import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {guardAgainstStaleOrderSyncPatch} from '../../src/lib/orderDocumentRef.ts';
import {decidePairingSync} from '../../src/lib/devicePairing.ts';
import type {OrderRecord} from '../../src/types.ts';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

// J2: offline sync Admin ko date/time/item ke saath, print aik dafa backend
// claim, printer na ho to POS chalta rahe aur print baqi list mein rahe.

test('stale offline copy purane items/paisa/createdAt se naye order ko nahi harati', () => {
  const live = {
    id: 'ord_1',
    orderNumber: 'DS-2001',
    status: 'ready',
    operationalState: 'READY',
    orderRevision: 4,
    items: [{itemId: 'karahi', name: 'Chicken Karahi', quantity: 2, unitPricePkr: 1800}],
    totalPkr: 3600,
    createdAt: '2026-12-27T18:00:00.000Z',
  } as unknown as OrderRecord;

  const sanitized = guardAgainstStaleOrderSyncPatch(live, {
    id: 'ord_1',
    status: 'accepted',
    operationalState: 'CONFIRMED',
    orderRevision: 2,
    items: [{itemId: 'karahi', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1800}],
    subtotalPkr: 1800,
    totalPkr: 1800,
    paidPkr: 0,
    paymentStatus: 'unpaid',
    createdAt: '2026-12-27T17:30:00.000Z',
    orderNumber: 'DS-2001',
    notes: 'Extra green chutney',
    updatedAt: '2026-12-27T18:05:00.000Z',
  });

  assert.ok(sanitized);
  assert.equal(sanitized.notes, 'Extra green chutney');
  for (const key of [
    'status',
    'operationalState',
    'orderRevision',
    'items',
    'subtotalPkr',
    'totalPkr',
    'paidPkr',
    'paymentStatus',
    'createdAt',
    'orderNumber',
  ]) {
    assert.equal(key in sanitized, false, `${key} stale copy se nahi aana chahiye`);
  }

  // Sirf stale paisa/item ho to kuch bhejna hi nahi, null.
  const nothingSafe = guardAgainstStaleOrderSyncPatch(live, {
    id: 'ord_1',
    orderRevision: 1,
    items: [],
    totalPkr: 0,
    createdAt: '2026-12-27T17:00:00.000Z',
    updatedAt: '2026-12-27T18:06:00.000Z',
  });
  assert.equal(nothingSafe, null);

  // Nayi revision wali op waisi ki waisi jati hai, asal offline order rukta nahi.
  const freshPayload = {
    id: 'ord_2',
    status: 'ready',
    operationalState: 'READY',
    orderRevision: 5,
    items: [{itemId: 'tikka', name: 'Tikka', quantity: 1, unitPricePkr: 450}],
    totalPkr: 450,
    createdAt: '2026-12-27T18:10:00.000Z',
  };
  assert.equal(guardAgainstStaleOrderSyncPatch(live, freshPayload), freshPayload);
});

test('pairing gate: band/pending device sync nahi, approved aur ghair device rukta nahi', () => {
  assert.equal(decidePairingSync('revoked').canSync, false);
  assert.equal(decidePairingSync('pending').canSync, false);
  assert.equal(decidePairingSync('approved').canSync, true);
  assert.equal(decidePairingSync('unpaired').canSync, true);

  const adminContext = read('src/context/AdminDataContext.tsx');
  const gateAt = adminContext.indexOf('assertPairingAllowsSync()');
  const planAt = adminContext.indexOf('planOfflineFlush(ops, user?.uid');
  assert.ok(gateAt > 0, 'flush mein pairing gate lazmi hai');
  assert.ok(planAt > gateAt, 'gate flush plan se pehle chale');
  // Gate par ops dead-letter/delete nahi hoti, sirf saaf ishara aur return.
  const gateBlock = adminContext.slice(gateAt, planAt);
  assert.ok(!gateBlock.includes('markOfflineOpDeadLetter'));
  assert.ok(!gateBlock.includes('removeOfflineOp'));
  assert.ok(gateBlock.includes('safe in the cache'));
});

test('offline order Admin record: asal date/time, items, table, staff, unique id payload mein', () => {
  const counter = read('src/components/CounterApp.tsx');
  assert.ok(counter.includes('createdAt: nowIso'));
  assert.ok(counter.includes('items: cart'));
  assert.ok(counter.includes('createdDeviceId: getOrCreateDeviceId()'));
  assert.ok(counter.includes('offlinePriceSnapshot: !isOnline'));
  assert.ok(counter.includes("syncStatus: isOnline ? 'syncing' : 'waiting_for_internet'")); // synced sirf server confirm ke baad

  const adminContext = read('src/context/AdminDataContext.tsx');
  // Flush tartib createdAt se, add-item server catalog + wahi idempotencyKey,
  // payment ledger duplicate merge, dead-letter par Admin alert date/item ke saath.
  assert.ok(read('src/lib/offlineSyncEngine.ts').includes('Date.parse(a.createdAt')); // flush tartib asal createdAt se
  assert.ok(adminContext.includes('idempotencyKey: op.idempotencyKey'));
  assert.ok(adminContext.includes('offlineCreatedAt: op.createdAt'));
  assert.ok(adminContext.includes("syncStatus: 'synced_to_admin'"));
});

test('print aik dafa: backend claim pehle, server hash aur printed duplicate block', () => {
  const server = read('server.ts');
  assert.ok(server.includes("'/api/orders/bill-print/claim'"));
  assert.ok(server.includes('computeBillHash(order)'));
  assert.ok(server.includes('insertIfAbsent'));
  assert.ok(server.includes("existing.status === 'printed'"));
  assert.ok(server.includes('duplicateBlocked: true'));
  assert.ok(server.includes("'/api/orders/bill-print/confirm'"));
  assert.ok(server.includes("'/api/orders/bill-print/fail'"));

  const counter = read('src/components/CounterApp.tsx');
  const claimAt = counter.indexOf('await client.claimBillPrint({');
  const printAt = counter.indexOf("const ok = await triggerSlipPrint(ord, 'bill', false)");
  assert.ok(claimAt > 0 && printAt > claimAt, 'table bill claim ke baad hi printer chale');
  assert.ok(counter.includes('claim.alreadyPrinted'));

  const client = read('src/lib/billPrintClient.ts');
  // Sent ko printed nahi mana jata, claim printing rehta hai.
  assert.ok(client.includes("params.status === 'sent_to_rawbt'"));
  assert.ok(client.includes("billPrintStatus: 'printing'"));
});

test('printer band/RawBT na mile to POS nahi rukta, print baqi list mein mehfooz', () => {
  const counter = read('src/components/CounterApp.tsx');
  assert.ok(counter.includes('notePrintPending({'));
  assert.ok(counter.includes("kind: 'bill_claim'"));
  assert.ok(counter.includes('Work is not stopped. Orders and payments can continue.'));
  assert.ok(counter.includes('drainPrintPending({'));
  assert.ok(counter.includes('printPendingBannerText(printPendingEntries.length)'));

  const queue = read('src/lib/printPendingQueue.ts');
  assert.ok(queue.includes('buildPrintOnceKey'));
  assert.ok(queue.includes('removePrintPending(entry.key'));
  assert.ok(queue.includes('Work is not stopped'));
});
