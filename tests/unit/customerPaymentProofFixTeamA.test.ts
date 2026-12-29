// Fix Team A (29 Dec 2026): POST /api/orders/customer-payment-proof purana
// raasta TID registry se nahi guzarta tha. Ab doosre payment-proof raaste
// (POST /api/orders/:orderId/payment-proof) wali bandish lazmi hai: ajnabi
// band, verified/paid/band order band, TID reuse registry se band,
// screenshot sirf asal image. Customer client /:orderId/payment-proof
// istemal karta hai, woh raasta nahi toota.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  decidePaymentProofSubmission,
  validatePaymentProofPayload,
} from '../../server/team3SecurityGuards.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

function customerProofRouteBlock(): string {
  const server = read('server.ts');
  const start = server.indexOf("app.post('/api/orders/customer-payment-proof'");
  assert.notEqual(start, -1, 'customer-payment-proof route maujood hai');
  const end = server.indexOf("app.post('/api/orders/cancel'", start);
  assert.notEqual(end, -1);
  return server.slice(start, end);
}

test('wiring: customer-payment-proof registry, owner aur image jaanch se guzarta hai', () => {
  const block = customerProofRouteBlock();
  assert.match(block, /createRateLimiter\(10, 60_000\)/);
  assert.match(block, /validatePaymentProofPayload\(body\)/);
  assert.match(block, /decidePaymentProofSubmission\(\{/);
  assert.match(block, /claimTransactionIdForOrder\(\{/);
  assert.match(block, /duplicate_transaction_id/);
  assert.match(block, /tid_check_unavailable/);
  assert.match(block, /transactionIdNormalized: normalized/);
  assert.match(block, /paymentProofDataUrl: proof\.paymentProofDataUrl/);
  // Purani khaami wapas na aaye: baghair jaanch 500k slice par save.
  assert.equal(block.includes('slice(0, 500_000)'), false);
  // Sirf ownerUid ho to token wali purani shart (guest order khula) gayi.
  assert.equal(block.includes('if (ownerUid)'), false);
});

test('customer client wala raasta nahi toota aur woh ye purana raasta istemal nahi karta', () => {
  const customer = read('src/components/CustomerApp.tsx');
  assert.match(customer, /\/api\/orders\/\$\{encodeURIComponent\(orderId\)\}\/payment-proof/);
  assert.equal(customer.includes('customer-payment-proof'), false);
  const server = read('server.ts');
  // Order create + dono payment-proof raaste, teeno TID registry claim karte hain.
  assert.equal((server.match(/claimTransactionIdForOrder\(\{/g) || []).length >= 3, true);
});

test('ajnabi band: guest order par bhi baghair phone/uid proof nahi', () => {
  const guestOrder = {status: 'preparing', paymentStatus: 'unpaid', customerPhone: '03001234567'};
  const stranger = decidePaymentProofSubmission({order: guestOrder, callerUid: null});
  assert.equal(stranger.allowed, false);
  if (!stranger.allowed) assert.equal(stranger.status, 403);
  const wrongPhone = decidePaymentProofSubmission({
    order: guestOrder,
    callerUid: null,
    customerPhone: '03009999999',
  });
  assert.equal(wrongPhone.allowed, false);
  const ownerPhone = decidePaymentProofSubmission({
    order: guestOrder,
    callerUid: null,
    customerPhone: '+92 300 1234567',
  });
  assert.equal(ownerPhone.allowed, true);
  const ownerUid = decidePaymentProofSubmission({
    order: {...guestOrder, customerUid: 'uid-1'},
    callerUid: 'uid-1',
  });
  assert.equal(ownerUid.allowed, true);
  const otherUid = decidePaymentProofSubmission({
    order: {...guestOrder, customerUid: 'uid-1'},
    callerUid: 'uid-2',
  });
  assert.equal(otherUid.allowed, false);
});

test('verified/paid/band order par proof change band', () => {
  const base = {status: 'preparing', customerUid: 'uid-1'};
  for (const order of [
    {...base, paymentStatus: 'paid'},
    {...base, paymentStatus: 'unpaid', paymentVerificationStatus: 'VERIFIED'},
    {...base, paymentStatus: 'unpaid', paymentVerificationStatus: 'approved'},
    {...base, status: 'completed', paymentStatus: 'unpaid'},
    {...base, status: 'delivered', paymentStatus: 'unpaid'},
    {...base, status: 'cancelled', paymentStatus: 'unpaid'},
  ]) {
    const d = decidePaymentProofSubmission({order, callerUid: 'uid-1'});
    assert.equal(d.allowed, false, JSON.stringify(order));
    if (!d.allowed) assert.equal(d.status, 409);
  }
  const pending = decidePaymentProofSubmission({
    order: {...base, paymentStatus: 'verification_pending', paymentVerificationStatus: 'PENDING_VERIFICATION'},
    callerUid: 'uid-1',
  });
  assert.equal(pending.allowed, true);
});

test('screenshot image check: nakli band, asal image data URL poora', () => {
  assert.equal(validatePaymentProofPayload({paymentProofUrl: 'javascript:alert(1)'}).ok, false);
  assert.equal(validatePaymentProofPayload({paymentProofUrl: 'data:text/html;base64,PHNjcmlwdD4='}).ok, false);
  assert.equal(validatePaymentProofPayload({paymentProofUrl: 'http://example.com/proof.png'}).ok, false);
  assert.equal(validatePaymentProofPayload({paymentProofDataUrl: 'data:image/gif;base64,R0lGODlh'}).ok, false);
  const shot = validatePaymentProofPayload({
    paymentProofUrl: `data:image/png;base64,${'A'.repeat(2000)}`,
  });
  assert.equal(shot.ok, true);
  assert.equal((shot.paymentProofDataUrl || '').length > 2000, true);
  assert.equal(shot.paymentProofUrl, undefined);
  const link = validatePaymentProofPayload({paymentProofUrl: 'https://example.com/proof.png'});
  assert.equal(link.ok, true);
  assert.equal(link.paymentProofUrl, 'https://example.com/proof.png');
});

test('TID check: chhoti TID band, normalize hokar registry ke liye tayyar', () => {
  assert.equal(validatePaymentProofPayload({transactionId: '123'}).ok, false);
  const tid = validatePaymentProofPayload({transactionId: ' tid-123 456 '});
  assert.equal(tid.ok, true);
  assert.equal(tid.transactionIdNormalized, 'TID123456');
  assert.equal(validatePaymentProofPayload({}).ok, false);
});
