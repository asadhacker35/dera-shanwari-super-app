import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {riderCodDuePkr, riderNextStep} from '../../src/lib/riderNextStep';
import {getRiderPaymentDisplay} from '../../src/lib/riderDeliveryFlow';

const read = (rel: string) => readFileSync(path.resolve(rel), 'utf8');

// J3, 27 Dec: Rider sirf agla kaam bara aik button pata call raasta,
// baqi COD sirf baqi paisa, English/Urdu. Waiter table clear nahi sirf KOT.
// Kitchen read-only oversight. Suite 475/475 todna nahi, ye izafa hai.

test('rider COD sirf baqi paisa hai, partial paid par total nahi mangta', () => {
  assert.equal(
    riderCodDuePkr({paymentStatus: 'partial', totalPkr: 2000, paidPkr: 1500}),
    500,
  );
  assert.equal(
    riderCodDuePkr({paymentStatus: 'partial', totalPkr: 2000, codDuePkr: 500, paidPkr: 0}),
    500,
  );
  assert.equal(
    riderCodDuePkr({paymentStatus: 'unpaid', totalPkr: 2000, remainingBalancePkr: 700}),
    700,
  );
  assert.equal(riderCodDuePkr({paymentStatus: 'paid', totalPkr: 2000}), 0);
  const display = getRiderPaymentDisplay({
    paymentStatus: 'partial',
    paymentMethod: 'Cash on Delivery',
    totalPkr: 2000,
    codDuePkr: 500,
    remainingBalancePkr: 500,
    paidPkr: 1500,
  });
  assert.equal(display.codAmountPkr, 500);
  assert.equal(display.isCod, true);
});

test('rider agla kaam: pickup phir delivered, aik bara button, English aur Urdu script', () => {
  const pickup = riderNextStep(
    {status: 'assigned', paymentStatus: 'unpaid', totalPkr: 1200},
    'en',
  );
  assert.equal(pickup.action, 'pickup');
  assert.equal(pickup.codLabel, 'Collect Rs 1,200 cash');

  const deliver = riderNextStep(
    {status: 'picked_up', paymentStatus: 'partial', totalPkr: 2000, paidPkr: 1500},
    'ur',
  );
  assert.equal(deliver.action, 'delivered');
  assert.equal(deliver.codDuePkr, 500);
  // Urdu script lazmi, Roman Urdu nahi
  assert.match(deliver.headline, /[\u0600-\u06FF]/);
  assert.match(deliver.buttonLabel, /[\u0600-\u06FF]/);
  assert.match(deliver.codLabel, /500/);
  assert.doesNotMatch(deliver.codLabel, /2,000/);

  const paid = riderNextStep({status: 'picked_up', paymentStatus: 'paid', totalPkr: 2000}, 'en');
  assert.equal(paid.codDuePkr, 0);
  assert.match(paid.codLabel, /Do not collect cash/);

  const done = riderNextStep({status: 'delivered', paymentStatus: 'unpaid', totalPkr: 900}, 'en');
  assert.equal(done.action, 'done');
});

test('rider screen: agla kaam card, pata call raasta, bara button, history nahi', () => {
  const rider = read('src/components/RiderApp.tsx');
  assert.equal(rider.includes('data-testid="rider-next-step"'), true);
  assert.equal(rider.includes('data-testid="rider-next-step-button"'), true);
  assert.equal(rider.includes('min-h-[72px]'), true, 'aik bara button 72px');
  assert.equal(rider.includes('tel:${normalizePkPhone(assignment.customerPhone)}'), true);
  assert.equal(rider.includes('buildGoogleMapsUrl('), true, 'raasta maps se khulta hai');
  assert.equal(rider.includes('step.codLabel'), true);
  assert.equal(rider.includes('Delivery History'), false);
  assert.equal(rider.includes('Total Sale'), false);
});

test('waiter table clear nahi karta, sirf Kitchen Ticket KOT print karta hai', () => {
  const waiter = read('src/components/WaiterApp.tsx');
  assert.equal(waiter.includes("jobType: 'kitchen_ticket'"), true);
  assert.equal(waiter.includes('Print Kitchen Ticket via RawBT'), true);
  for (const banned of [
    'customer_receipt',
    'customer_bill',
    'table_bill',
    'Print Table Bill',
    'Print Bill',
    'View Bill',
    'collectOrderPayment',
    'canReleaseOccupiedTables',
    'handleRelease',
    'Paid and Free Table',
  ]) {
    assert.equal(waiter.includes(banned), false, `Waiter par ${banned} nahi hona chahiye`);
  }
  assert.equal(waiter.includes('Only Counter/Admin can release'), true);
  // Release button disabled hai, onClick nahi
  const releaseIdx = waiter.indexOf('Only Counter/Admin can release occupied tables');
  assert.ok(releaseIdx > 0);
  const releaseBlock = waiter.slice(Math.max(0, releaseIdx - 400), releaseIdx);
  assert.match(releaseBlock, /disabled/);
  assert.doesNotMatch(releaseBlock, /onClick/);
});

test('kitchen portal sirf chal raha ticket, paisa aur purana order nahi', () => {
  const kitchen = read('src/components/KitchenDisplayView.tsx');
  assert.match(kitchen, /'new', 'pending', 'accepted', 'confirmed', 'preparing'/);
  assert.equal(kitchen.includes('!o.deletedAt'), true);
  for (const banned of [
    'totalPkr',
    'paymentStatus',
    'Total Sale',
    'collectOrderPayment',
    'customer_receipt',
    'deleteDoc',
    'safeDeleteDoc',
  ]) {
    assert.equal(kitchen.includes(banned), false, `Kitchen par ${banned} nahi hona chahiye`);
  }
});

test('admin kitchen oversight read-only hai, printed bill dobara retry nahi hota', () => {
  const kds = read('src/components/KdsAndPrintView.tsx');
  assert.equal(kds.includes('Read-only Oversight Footer'), true);
  assert.equal(kds.includes('Managed in Counter'), true);
  assert.equal(kds.includes('transitionOrderStage('), false);
  assert.equal(kds.includes('assignRiderToOrder('), false);
  // J3 fix: Retry sirf failed/queued, printed/sent par duplicate band
  assert.equal(
    kds.includes("if (job.status !== 'failed' && job.status !== 'queued')"),
    true,
    'retryPrintJob printed job par rukna chahiye',
  );
  assert.equal(
    kds.includes("{job.status === 'failed' || job.status === 'queued' ? ("),
    true,
    'Retry button sirf failed/queued job par dikhe',
  );
});
