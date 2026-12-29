import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hasSlipPrintedOnce,
  markSlipPrintedOnce,
  shouldBlockDuplicatePrint,
} from '../../src/lib/printOnceGuard.ts';

// QA Developer, 27 Dec 2026. Counter teen action round ke test.
// Code saboot test hain: asal file parh kar contract check hota hai.
// Jo feature backend team se abhi nahi aaya, us ka test sach mein fail hoga,
// jhoota pass nahi banaya gaya.

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(root, rel));

const panel = read('src/components/CounterTablesPanel.tsx');
const counterApp = read('src/components/CounterApp.tsx');
const customerApp = read('src/components/CustomerApp.tsx');
const server = read('server.ts');
const appTsx = read('src/App.tsx');
const indexCss = read('src/index.css');
const indexHtml = read('index.html');

function sliceBetween(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.notEqual(a, -1, `start marker nahi mila: ${start}`);
  const b = src.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `end marker nahi mila: ${end}`);
  return src.slice(a, b);
}

test('counter occupied table: sirf teen primary action ADD ITEM, PRINT BILL, CLEAR TABLE', () => {
  const main = sliceBetween(panel, "Teen primary action", 'Admin actions');
  assert.match(main, /ADD ITEM/);
  assert.match(main, /PRINT BILL/);
  assert.match(main, /CLEAR TABLE/);
  // Teenon bare touch target hain, kamzor phone par bhi asan tap
  assert.equal((main.match(/min-h-\[54px\]/g) || []).length >= 3, true);
  // Baqi feature ghayab nahi, collapsed Admin Actions ke peeche hain
  assert.match(panel, /showMoreActions && \(/);
  const adminSlice = sliceBetween(panel, 'showMoreActions && (', "subMode === 'add_item'");
  assert.match(adminSlice, /Kitchen KOT/);
  assert.match(adminSlice, /Transfer/);
});

test('add item: purane order mein merge, duplicate order nahi, price client se nahi', () => {
  const handler = sliceBetween(
    counterApp,
    'const handleAddItemsToTableOrder',
    'const billPrintInFlightRef',
  );
  // Purana orderId hi jata hai, naya order banane wala raasta nahi
  assert.match(handler, /sqlMergeCustomerTableItems\(\{/);
  assert.match(handler, /orderId: orderDocId/);
  assert.doesNotMatch(handler, /sqlUpsertOrder|createOrder|setDoc\(doc\(db, 'orders'/);
  // Client sirf itemId/variantId/variantLabel/quantity bhejta hai
  assert.match(handler, /itemId: sel\.itemId/);
  assert.match(handler, /quantity: sel\.quantity/);
  assert.doesNotMatch(handler, /unitPricePkr: sel|pricePkr: sel/);
  // Idempotency key panel se aati hai aur fail par wahi rehti hai
  assert.match(handler, /idempotencyKey,/);
  const confirm = sliceBetween(panel, 'const handleConfirmAddItems', 'const printStateKey');
  assert.match(confirm, /addIdempotencyKeyRef\.current/);
  const catchAt = confirm.indexOf('} catch');
  assert.equal(confirm.slice(catchAt).includes("addIdempotencyKeyRef.current = ''"), false);
  // Multiple item aur quantity panel mein hai
  assert.match(panel, /setAddQty/);
  assert.match(panel, /addSelectedCount/);
});

test('add item Rs 0 rok: panel aur CounterApp dono price 0 par add rokte hain', () => {
  assert.match(panel, /addSelectionRows\.some\(\(r\) => r\.unitPricePkr <= 0\)/);
  const handler = sliceBetween(
    counterApp,
    'const handleAddItemsToTableOrder',
    'const billPrintInFlightRef',
  );
  assert.match(handler, /if \(unitPricePkr <= 0\)/);
  assert.match(handler, /item\.available === false/);
  assert.match(handler, /sel\.quantity < 1 \|\| sel\.quantity > 99/);
  // Backend fail ho to client-price fallback nahi, add rukta hai
  assert.match(handler, /if \(!mergeRes\.ok\)/);
  assert.doesNotMatch(handler, /fallbackUnitPrice/);
});

test('server add item: catalog price lazmi, client price aur Rs 0 qabool nahi, idempotency lazmi', () => {
  const endpoint = sliceBetween(
    server,
    "app.post('/api/orders/merge-table-items'",
    "app.post('/api/orders/cancel'",
  );
  // Client ki bheji price kabhi istemal na ho
  assert.doesNotMatch(
    endpoint,
    /Number\(it\.unitPricePkr|it\.unitPricePkr \?\?|it\.fallbackUnitPricePkr \?\?|body\.unitPricePkr/,
    'merge-table-items abhi client price leta hai, Rs 0 surakh khula hai',
  );
  // Catalog se price aur na mile to reject
  assert.match(endpoint, /catalog|menuItems|loadMenu|recompute/i);
  assert.match(endpoint, /unitPrice\w* <= 0|price\w* <= 0|!\(it\.unitPricePkr > 0\)/);
  // Duplicate add rok: idempotency key server par check ho
  assert.match(endpoint, /idempotencyKey/);
});

test('clear table: confirmation, settle permission, history delete nahi', () => {
  assert.match(panel, /subMode === 'clear_confirm'/);
  assert.match(panel, /CONFIRM CLEAR TABLE/);
  assert.match(panel, /history aur paisa record delete nahi hoga/);
  // Permission gate primary button aur confirm button dono par
  assert.match(panel, /const canClear = can\('settle'\)/);
  assert.match(panel, /disabled=\{busyAction \|\| !can\('settle'\)\}/);
  assert.match(panel, /Table clear karne ki Counter permission is account ko nahi hai/);
  // Settle raasta payment record rakhta hai, order delete nahi karta
  const settle = sliceBetween(counterApp, 'const handleSettleTableUnified', 'onSettleTable={handleSettleTableUnified}');
  assert.match(settle, /collectOrderPayment/);
  assert.match(settle, /completeOrderAfter: true/);
  assert.doesNotMatch(settle, /deleteDoc|deleteOrder|hardDelete/);
});

test('print duplicate rok: BILL PRINTED band, double click guard, claim pehle printer baad mein', () => {
  assert.match(panel, /'BILL PRINTED'/);
  assert.match(
    panel,
    /disabled=\{pStatus === 'printing' \|\| pStatus === 'printed' \|\| pStatus === 'sent'/,
  );
  assert.match(panel, /printBusyRef\.current/);
  const handler = sliceBetween(
    counterApp,
    'const handlePrintBillWithClaim',
    '// Submit Counter Order',
  );
  assert.match(handler, /billPrintInFlightRef\.current\.has\(flightKey\)/);
  const claimAt = handler.indexOf('claimBillPrint({');
  const printerAt = handler.indexOf("triggerSlipPrint(ord, 'bill'");
  assert.notEqual(claimAt, -1);
  assert.notEqual(printerAt, -1);
  assert.equal(claimAt < printerAt, true, 'claim printer se pehle hona chahiye');
  // Already printed par printer nahi chalta
  const alreadyAt = handler.indexOf('claim.alreadyPrinted');
  assert.equal(alreadyAt !== -1 && alreadyAt < printerAt, true);
  // Claim ke baghair print nahi: client na mile to failed, printer nahi
  assert.match(handler, /claim ke baghair|Print backend tayyar nahi/);
});

test('print fail retry: RETRY PRINT khula, fail record, guard finally mein saaf', () => {
  assert.match(panel, /'RETRY PRINT'/);
  assert.match(panel, /pStatus === 'failed'/);
  const handler = sliceBetween(
    counterApp,
    'const handlePrintBillWithClaim',
    '// Submit Counter Order',
  );
  assert.match(handler, /failBillPrint\(\{printId: claim\.printId/);
  assert.match(handler, /confirmBillPrint\(\{printId: claim\.printId/);
  assert.match(handler, /finally \{[^}]*billPrintInFlightRef\.current\.delete\(flightKey\)/s);
  // Sent ko printed nahi kaha gaya, alag haalat hai
  assert.match(panel, /'BILL SENT TO PRINTER'/);
});

test('print backend contract: billPrintClient aur server claim endpoint asal maujood hon', () => {
  assert.equal(
    exists('src/lib/billPrintClient.ts'),
    true,
    'src/lib/billPrintClient.ts abhi nahi bana, print claim ke baghair ruka rahega',
  );
  const client = read('src/lib/billPrintClient.ts');
  assert.match(client, /export (async )?function claimBillPrint|export const claimBillPrint/);
  assert.match(client, /export (async )?function confirmBillPrint|export const confirmBillPrint/);
  assert.match(client, /export (async )?function failBillPrint|export const failBillPrint/);
  assert.match(server, /print.*claim|claim.*print/i);
  assert.match(server, /billPrintTransactionId|bill_print_transaction_id/);
  // CounterApp aur billPrintClient ka contract aik ho, warna claim hamesha fail
  const counterUsesPrintId = /claim\.printId/.test(counterApp);
  const clientReturnsPrintId = /\bprintId\b/.test(client);
  assert.equal(
    counterUsesPrintId && !clientReturnsPrintId,
    false,
    'CounterApp claim.printId parhta hai lekin billPrintClient printId deta hi nahi, PRINT BILL hamesha fail hoga',
  );
  const counterUsesOk = /claim\.ok/.test(counterApp);
  const clientReturnsOk = /\bok: boolean|\bok\?: boolean/.test(client.slice(0, client.indexOf('BillPrintConfirmResult')));
  assert.equal(
    counterUsesOk && !clientReturnsOk,
    false,
    'CounterApp claim.ok parhta hai lekin claim jawab mein ok field nahi',
  );
});

test('revised bill: revision badle to naya print, wahi revision dobara band', () => {
  // Panel ki print haalat revision se bandhi hai
  assert.match(panel, /printStateKey = \(ord: OrderRecord\) =>\s*`\$\{ord\.firestoreDocId \|\| ord\.id\}:\$\{Math\.max\(1, Math\.floor\(Number\(ord\.orderRevision/);
  assert.match(panel, /customerPrintedRevision \|\| 0\) >= rev/);
  // Local guard: wahi revision duplicate band, nayi revision (revised bill) khuli
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  const rev1 = {orderId: 'qa-ord-1', slipType: 'bill' as const, orderRevision: 1};
  const rev2 = {orderId: 'qa-ord-1', slipType: 'bill' as const, orderRevision: 2};
  markSlipPrintedOnce(rev1, storage);
  assert.equal(hasSlipPrintedOnce(rev1, storage), true);
  assert.equal(shouldBlockDuplicatePrint({target: rev1, customerPrintCount: 1, storage}), true);
  assert.equal(shouldBlockDuplicatePrint({target: rev2, customerPrintCount: 1, storage}), false);
  // Backend revised pehchan: hash ya revised flag claim jawab mein
  const handler = sliceBetween(
    counterApp,
    'const handlePrintBillWithClaim',
    '// Submit Counter Order',
  );
  assert.match(handler, /revised\?: boolean/);
});

test('customer cart: persist, quantity zero par line hat ti hai, variant alag line', () => {
  assert.match(customerApp, /dera_customer_cart_v1/);
  assert.match(customerApp, /readPersistedCustomerCart/);
  const adjust = sliceBetween(customerApp, 'const adjustCart', 'const addDishSelectionToCart');
  assert.match(adjust, /Math\.max\(0, curr \+ delta\)/);
  assert.match(adjust, /if \(nextQty === 0\)/);
  assert.match(customerApp, /const cartKey = `\$\{item\.id\}/);
  assert.match(customerApp, /if \(qty <= 0\) return;/);
});

test('customer checkout: server authoritative order, error saaf, offline queue', () => {
  assert.match(customerApp, /submitCustomerOrderToServer/);
  assert.match(customerApp, /Server-authoritative POST \/api\/orders\/create/);
  assert.match(customerApp, /setCheckoutError/);
  assert.match(customerApp, /offline during checkout, queueing locally/);
  // Duplicate jawab par bhi order number server se aata hai
  assert.match(customerApp, /serverRes\.duplicate/);
});

test('mobile responsive code saboot: viewport, responsive grid, reduced motion, touch target', () => {
  assert.match(indexHtml, /name="viewport" content="width=device-width, initial-scale=1\.0, viewport-fit=cover"/);
  assert.match(customerApp, /grid-cols-1 sm:grid-cols-2/);
  assert.match(customerApp, /grid-cols-1 md:grid-cols-2 xl:grid-cols-3/);
  assert.match(indexCss, /@media \(prefers-reduced-motion: reduce\)/);
  // Counter sheet mobile par bottom sheet, bari screen par center
  assert.match(panel, /items-end sm:items-center/);
  assert.match(panel, /max-h-\[92vh\]/);
  assert.match(panel, /rounded-t-\[24px\] sm:rounded-\[24px\]/);
});

test('paanchon portal regression: customer, counter, waiter, rider, admin sab jude hain', () => {
  for (const name of ['CustomerApp', 'CounterApp', 'WaiterApp', 'RiderApp', 'AdminPortalShell']) {
    assert.match(appTsx, new RegExp(name), `${name} App.tsx mein nahi mila`);
  }
  for (const portal of ['customer', 'counter', 'waiter', 'rider', 'admin']) {
    assert.equal(
      exists(`public/manifests/${portal}.webmanifest`),
      true,
      `${portal} manifest ghayab hai`,
    );
  }
  for (const file of [
    'src/components/CustomerApp.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
    'src/components/AdminPortalShell.tsx',
  ]) {
    assert.equal(exists(file), true, `${file} ghayab hai`);
  }
});
