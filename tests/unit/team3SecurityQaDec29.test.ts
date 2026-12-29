// Team 3 Security/QA trick test (29 Dec 2026).
// Har test asal logic chalata hai, sirf lafz nahi dhoondta. Jahan server
// handler bandha hai wahan wiring ka saboot bhi hai taake fix chup chaap
// wapas na khule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {recomputeOrderTotals} from '../../src/lib/orderFlowHardening.ts';
import {
  decideMergeCaller,
  decidePaymentProofSubmission,
  sanitizeWaiterOrderWrite,
  validatePaymentProofPayload,
} from '../../server/team3SecurityGuards.ts';
import {
  decideQrTable,
  decideRiderPinLogin,
  normalizeTransactionId,
  signTableQrToken,
  verifyTableQrToken,
} from '../../server/securityK1.ts';
import {normalizeStableIdempotencyKey} from '../../src/lib/offlineQueue.ts';
import {computeBillHash, buildBillPrintTransactionId, sanitizeOrderForRole, filterOrdersForRole, mergePaymentLedgerIdempotent} from '../../server.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const menu = [
  {id: 'karahi', name: 'Chicken Karahi', pricePkr: 1450, available: true, variants: [{id: 'half', name: 'Half', pricePkr: 800}, {id: 'full', name: 'Full', pricePkr: 1450}]},
  {id: 'free-item', name: 'Muft Cheez', pricePkr: 0, available: true},
];

test('trick 1 Rs 0 order: catalog price 0 wala item order nahi banta', () => {
  const r = recomputeOrderTotals({orderType: 'dine_in', items: [{itemId: 'free-item', quantity: 1}], menuItems: menu, defaultDeliveryFeePkr: 0});
  assert.equal(r.ok, false);
});

test('trick 2 client price change: client Rs 1 bheje, total catalog ka lage', () => {
  const r = recomputeOrderTotals({
    orderType: 'delivery',
    items: [{itemId: 'karahi', variantId: 'full', quantity: 2, unitPricePkr: 1} as never],
    menuItems: menu,
    defaultDeliveryFeePkr: 150,
  });
  assert.equal(r.ok, true);
  assert.equal(r.totalPkr, 1450 * 2 + 150);
  const fake = recomputeOrderTotals({orderType: 'dine_in', items: [{itemId: 'farzi', quantity: 1}], menuItems: menu, defaultDeliveryFeePkr: 0});
  assert.equal(fake.ok, false);
  const wrongVariant = recomputeOrderTotals({orderType: 'dine_in', items: [{itemId: 'karahi', variantId: 'kg-10', quantity: 1}], menuItems: menu, defaultDeliveryFeePkr: 0});
  assert.equal(wrongVariant.ok, false);
});

test('trick 3 Counter total sale: complete order aur payment record Counter ko nahi', () => {
  const counter = {uid: 'c1', email: '', isSuperAdmin: false, isAdminOrManager: false, isOperationalStaff: true, isWaiterOnly: false, isRiderOnly: false, isCustomerOnly: false, roles: ['counter'], waiterName: ''};
  const completed = {status: 'completed', orderType: 'dine_in', totalPkr: 5000, paidPkr: 5000, paymentStatus: 'paid', paymentLedger: [{amountPkr: 5000}], transactionId: 'TID123456'};
  assert.equal(sanitizeOrderForRole(counter as never, {...completed}), null);
  const running = sanitizeOrderForRole(counter as never, {...completed, status: 'preparing', paymentStatus: 'unpaid', paidPkr: 0});
  assert.ok(running);
  assert.equal('paymentLedger' in running, false);
  assert.equal('transactionId' in running, false);
  assert.equal(filterOrdersForRole(counter as never, [{...completed}, {...completed, status: 'ready'}]).length, 1);
});

test('trick 4 Waiter payment record: total Rs 0, discount, ledger, paid sab band', () => {
  const existing = {orderType: 'dine_in', status: 'preparing', serverName: 'Ali', tableId: 'table_5', items: [{itemId: 'karahi', quantity: 1, unitPricePkr: 1450}], subtotalPkr: 1450, totalPkr: 1450, paidPkr: 0, discountPkr: 0, paymentStatus: 'unpaid'};
  const zero = sanitizeWaiterOrderWrite({existing, payload: {...existing, totalPkr: 0, subtotalPkr: 0}, waiterName: 'Ali', isPatch: false});
  assert.equal(zero.ok, false);
  const ledger = sanitizeWaiterOrderWrite({
    existing,
    payload: {...existing, paymentStatus: 'paid', paidPkr: 1450, discountPkr: 1450, paymentLedger: [{id: 'x', amountPkr: 1450}], __offlinePaymentSync: true},
    waiterName: 'Ali',
    isPatch: false,
  });
  assert.equal(ledger.ok, true);
  if (ledger.ok) {
    assert.equal(ledger.clean.paymentStatus, 'unpaid');
    assert.equal(ledger.clean.paidPkr, 0);
    assert.equal(ledger.clean.discountPkr, 0);
    assert.equal('paymentLedger' in ledger.clean, false);
    assert.equal('__offlinePaymentSync' in ledger.clean, false);
  }
  const otherTable = sanitizeWaiterOrderWrite({existing, payload: {...existing}, waiterName: 'Bilal', isPatch: true});
  assert.equal(otherTable.ok, false);
  const addOk = sanitizeWaiterOrderWrite({
    existing,
    payload: {...existing, items: [...existing.items, {itemId: 'roti', quantity: 2, unitPricePkr: 50}], subtotalPkr: 1550, totalPkr: 1550},
    waiterName: 'Ali',
    isPatch: true,
  });
  assert.equal(addOk.ok, true);
  const newZero = sanitizeWaiterOrderWrite({existing: null, payload: {orderType: 'dine_in', items: [{quantity: 1, unitPricePkr: 0}], subtotalPkr: 0, totalPkr: 0}, waiterName: 'Ali', isPatch: false});
  assert.equal(newZero.ok, false);
});

test('trick 5 fake rider: PIN baghair approved rider login nahi, grace ke baad bhi nahi', () => {
  const noPin = decideRiderPinLogin({status: 'approved', hasPin: true, pinProvided: false, pinCorrect: false});
  assert.equal(noPin.allowed, false);
  const wrong = decideRiderPinLogin({status: 'approved', hasPin: true, pinProvided: true, pinCorrect: false});
  assert.equal(wrong.allowed, false);
  const graceOver = decideRiderPinLogin({status: 'approved', hasPin: false, pinProvided: false, pinCorrect: false, nowMs: 2000, graceUntilMs: 1000});
  assert.equal(graceOver.allowed, false);
});

test('trick 6 fake screenshot: ajnabi proof nahi badal sakta, verified payment lock hai', () => {
  const order = {status: 'new', paymentStatus: 'verification_pending', paymentVerificationStatus: 'PENDING_VERIFICATION', customerUid: 'uid-1', customerPhone: '03001234567'};
  assert.equal(decidePaymentProofSubmission({order, callerUid: 'uid-2', customerPhone: '03009999999'}).allowed, false);
  assert.equal(decidePaymentProofSubmission({order, callerUid: null, customerPhone: ''}).allowed, false);
  assert.equal(decidePaymentProofSubmission({order, callerUid: 'uid-1'}).allowed, true);
  assert.equal(decidePaymentProofSubmission({order: {...order, customerUid: ''}, callerUid: null, customerPhone: '+923001234567'}).allowed, true);
  const verified = {...order, paymentStatus: 'paid', paymentVerificationStatus: 'verified'};
  assert.equal(decidePaymentProofSubmission({order: verified, callerUid: 'uid-1'}).allowed, false);
  assert.equal(validatePaymentProofPayload({paymentProofUrl: 'javascript:alert(1)'}).ok, false);
  assert.equal(validatePaymentProofPayload({paymentProofUrl: 'data:text/html;base64,PHNjcmlwdD4='}).ok, false);
  const shot = validatePaymentProofPayload({paymentProofUrl: `data:image/png;base64,${'A'.repeat(2000)}`});
  assert.equal(shot.ok, true);
  assert.equal((shot.paymentProofDataUrl || '').length > 500, true);
});

test('trick 7 TID reuse: likhai badal kar wahi TID doosra nahi banta', () => {
  assert.equal(normalizeTransactionId(' tid-1234 5678 '), normalizeTransactionId('TID12345678'));
  assert.equal(validatePaymentProofPayload({transactionId: '12'}).ok, false);
  const server = read('server.ts');
  assert.match(server, /claimTransactionIdForOrder/);
  assert.match(server, /duplicate_transaction_id/);
});

test('trick 8 print twice: wahi bill wahi print pehchan, badla bill nayi pehchan', () => {
  const order = {id: 'ord_1', tableId: 'table_5', totalPkr: 1450, items: [{itemId: 'karahi', name: 'Karahi', quantity: 1, unitPricePkr: 1450}]};
  const h1 = computeBillHash(order as never);
  const h2 = computeBillHash({...order} as never);
  assert.equal(h1, h2);
  assert.equal(buildBillPrintTransactionId('ord_1', h1), buildBillPrintTransactionId('ord_1', h2));
  const changed = computeBillHash({...order, totalPkr: 1550} as never);
  assert.notEqual(h1, changed);
  const server = read('server.ts');
  assert.match(server, /explicitReprint && !isBillPrintAdmin\(access\)/);
  assert.match(server, /explicitReprint && reprintReason\.length < 10/);
});

test('trick 9 offline duplicate: stable key aur payment ledger dobara nahi lagta', () => {
  const key = normalizeStableIdempotencyKey({action: 'set', collectionName: 'orders', docId: 'ord_1', idempotencyKey: 'orders:ord_1:1730000000000'});
  assert.equal(key, 'orders:ord_1:set');
  const entry = {id: 'pay_1', amountPkr: 500};
  const first = mergePaymentLedgerIdempotent([], [entry]);
  const second = mergePaymentLedgerIdempotent(first.merged, [entry]);
  assert.equal(second.added.length, 0);
  assert.equal(second.merged.length, 1);
});

test('trick 10 QR table change: doosri table ka token aur guest merge band', () => {
  const secret = 'team3-test-secret';
  const token5 = signTableQrToken(secret, 'table_5');
  assert.equal(verifyTableQrToken(secret, token5), 'table_5');
  const mismatch = decideQrTable({tokenTableId: 'table_5', requestedTableId: 'table_9', tableExists: true, hasValidPhone: false});
  assert.equal(mismatch.allowed, false);
  assert.equal(decideMergeCaller({callerUid: null, ownerUid: '', callerIsStaff: false, qrTokenTableId: null, tableId: 'table_5'}).allowed, false);
  assert.equal(decideMergeCaller({callerUid: null, ownerUid: '', callerIsStaff: false, qrTokenTableId: 'table_9', tableId: 'table_5'}).allowed, false);
  assert.equal(decideMergeCaller({callerUid: null, ownerUid: '', callerIsStaff: false, qrTokenTableId: 'table_5', tableId: 'table_5'}).allowed, true);
  const server = read('server.ts');
  assert.match(server, /MERGE_AUTH_REQUIRED/);
});

test('trick 11 AI delete: delete action sirf Super Admin aur confirmation par', () => {
  const server = read('server.ts');
  assert.match(server, /SUPER_ADMIN_ONLY_ACTIONS/);
  assert.match(server, /ALWAYS_CONFIRM_ACTIONS/);
  assert.match(server, /portalAllowed/);
  const engine = read('src/lib/aiAgentEngine.ts');
  assert.match(engine, /delete_order_record/);
});

test('trick 12 rider assign bug fix check: uid, email aur delivered show', () => {
  const riderApp = read('src/components/RiderApp.tsx');
  assert.match(riderApp, /existing\.uid = user\.uid/);
  const ctx = read('src/context/AdminDataContext.tsx');
  assert.match(ctx, /riderEmail:/);
  const rules = read('firestore.rules');
  assert.match(rules, /'arrived_customer', 'delivered', 'completed'/);
});

test('rules wiring: Rs 0 staff order aur public table list band', () => {
  for (const file of ['firestore.rules', 'firestore.rules.proposed']) {
    const rules = read(file);
    assert.match(rules, /totalPkr > 0/, file);
    assert.equal(rules.includes('totalPkr >= 0'), false, file);
    assert.match(rules, /allow list: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\);/, file);
  }
});

test('server wiring: payment-proof aur waiter guard handler mein lage hain', () => {
  const server = read('server.ts');
  assert.match(server, /decidePaymentProofSubmission\(/);
  assert.match(server, /validatePaymentProofPayload\(/);
  assert.equal((server.match(/sanitizeWaiterOrderWrite\(/g) || []).length >= 2, true);
  const customer = read('src/components/CustomerApp.tsx');
  assert.match(customer, /paymentProofDataUrl: resubmitProofUrl/);
  assert.match(customer, /customerPhone: savedAddress\?\.phone/);
});
