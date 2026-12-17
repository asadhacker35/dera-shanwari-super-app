import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPaymentLedgerEntry,
  buildReversalLedgerEntry,
  computeOrderPaymentSummary,
  validatePaymentEntries,
} from '../../src/lib/paymentLedger';
import {formatReceiptText} from '../../src/lib/printer';
import {formatThermalCustomerReceipt, formatThermalKitchenTicket} from '../../src/lib/rawbtPrint';
import type {OrderRecord, RestaurantSettings} from '../../src/types';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_pay_1',
    orderNumber: 'DS-3001',
    channel: 'counter_app',
    orderType: 'takeaway',
    status: 'preparing',
    operationalState: 'PREPARING',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    items: [
      {
        lineId: 'l1',
        itemId: 'm1',
        name: 'Chicken Karahi Half',
        quantity: 1,
        unitPricePkr: 850,
        lineTotalPkr: 850,
      },
    ],
    subtotalPkr: 850,
    taxPkr: 0,
    deliveryFeePkr: 0,
    discountPkr: 0,
    extraChargesPkr: 0,
    totalPkr: 850,
    paidPkr: 0,
    customerName: 'Bilal Ahmed',
    customerPhone: '03001112233',
    createdAt: '2026-12-14T11:00:00.000Z',
    updatedAt: '2026-12-14T11:00:00.000Z',
    ...overrides,
  };
}

const sampleSettings = {
  id: 'default',
  name: 'Dera Shanwari Restaurant & Fast Food',
  phone: '0300-0000000',
  address: 'Main Boulevard, Rawalpindi',
  prepTargetMinutes: 20,
  alarmSoundEnabled: true,
  printerPaperWidth: '80mm',
  autoPrintCustomerReceipt: false,
  autoPrintKitchenTicket: true,
  officialWhatsApp: '923000000000',
  riderCanAcceptDecline: true,
  receiptFooter: 'Thank you for dining with Dera Shanwari!',
} as unknown as RestaurantSettings;

test('Unpaid order computes full remaining balance and UNPAID normalized status', () => {
  const ord = makeOrder({totalPkr: 850, paidPkr: 0, paymentStatus: 'unpaid'});
  const summary = computeOrderPaymentSummary(ord);
  assert.equal(summary.totalBillPkr, 850);
  assert.equal(summary.totalValidPaidPkr, 0);
  assert.equal(summary.remainingBalancePkr, 850);
  assert.equal(summary.paymentStatusNormalized, 'UNPAID');
  assert.equal(summary.legacyPaymentStatus, 'unpaid');
});

test('Rs 850 order with Rs 500 collected records Rs 350 remaining and PARTIALLY_PAID status', () => {
  const entry = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'Cash',
    amountPkr: 500,
    receivedBy: 'counter@gmail.com',
  });
  const ord = makeOrder({
    totalPkr: 850,
    paymentLedger: [entry],
  });
  const summary = computeOrderPaymentSummary(ord);
  assert.equal(summary.totalBillPkr, 850);
  assert.equal(summary.totalValidPaidPkr, 500);
  assert.equal(summary.remainingBalancePkr, 350);
  assert.equal(summary.paymentStatusNormalized, 'PARTIALLY_PAID');
  assert.equal(summary.legacyPaymentStatus, 'partial');
});

test('Multiple installments and split methods (Cash + EasyPaisa) settle remaining balance cleanly to PAID', () => {
  const e1 = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'Cash',
    amountPkr: 500,
    receivedBy: 'counter@gmail.com',
  });
  const e2 = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'EasyPaisa',
    amountPkr: 350,
    transactionId: 'EP-991122',
    receivedBy: 'counter@gmail.com',
  });
  const ord = makeOrder({
    totalPkr: 850,
    paymentLedger: [e1, e2],
  });
  const summary = computeOrderPaymentSummary(ord);
  assert.equal(summary.totalValidPaidPkr, 850);
  assert.equal(summary.remainingBalancePkr, 0);
  assert.equal(summary.paymentStatusNormalized, 'PAID');
  assert.equal(summary.methodBreakdown.length, 2);
  assert.deepEqual(
    summary.methodBreakdown.map((m) => [m.method, m.amountPkr]),
    [
      ['Cash', 500],
      ['EasyPaisa', 350],
    ],
  );
});

test('validatePaymentEntries rejects zero/negative and overpayment unless explicitly authorized', () => {
  const ord = makeOrder({
    totalPkr: 850,
    paymentLedger: [
      buildPaymentLedgerEntry({
        orderId: 'ord_pay_1',
        method: 'Cash',
        amountPkr: 500,
        receivedBy: 'counter@gmail.com',
      }),
    ],
  });

  const zeroCheck = validatePaymentEntries({
    order: ord,
    payments: [{method: 'Cash', amountPkr: 0}],
  });
  assert.equal(zeroCheck.valid, false);

  const overCheck = validatePaymentEntries({
    order: ord,
    payments: [{method: 'Cash', amountPkr: 400}],
  });
  assert.equal(overCheck.valid, false);
  assert.match(overCheck.error || '', /exceeds remaining balance/i);

  const validFinal = validatePaymentEntries({
    order: ord,
    payments: [{method: 'Cash', amountPkr: 350}],
  });
  assert.equal(validFinal.valid, true);
  assert.equal(validFinal.projectedRemainingBalancePkr, 0);
  assert.equal(validFinal.projectedStatusNormalized, 'PAID');
});

test('PIN reversal and refund ledger entries append negative/reversal records and update balance accurately', () => {
  const e1 = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'Cash',
    amountPkr: 500,
    receivedBy: 'counter@gmail.com',
  });
  const e2 = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'Card',
    amountPkr: 350,
    receivedBy: 'counter@gmail.com',
  });
  const rev = buildReversalLedgerEntry({
    orderId: 'ord_pay_1',
    targetEntry: e2,
    actor: 'owner@gmail.com',
    reason: 'Wrong card amount entered',
    isRefund: false,
  });

  const afterReversal = computeOrderPaymentSummary(
    makeOrder({
      totalPkr: 850,
      paymentLedger: [e1, e2, rev],
    }),
  );
  assert.equal(afterReversal.totalValidPaidPkr, 500);
  assert.equal(afterReversal.remainingBalancePkr, 350);
  assert.equal(afterReversal.paymentStatusNormalized, 'PARTIALLY_PAID');
  assert.equal(afterReversal.reversedEntryIds.includes(e2.id), true);

  const refundEntry = buildReversalLedgerEntry({
    orderId: 'ord_pay_1',
    targetEntry: e1,
    actor: 'owner@gmail.com',
    reason: 'Order refunded to customer',
    isRefund: true,
  });
  const afterFullRefund = computeOrderPaymentSummary(
    makeOrder({
      totalPkr: 850,
      paymentStatus: 'refunded',
      paymentLedger: [e1, refundEntry],
    }),
  );
  assert.equal(afterFullRefund.totalValidPaidPkr, 0);
  assert.equal(afterFullRefund.totalRefundedPkr, 500);
  assert.equal(afterFullRefund.paymentStatusNormalized, 'REFUNDED');
});

test('Payment status remains independent from order fulfillment status', () => {
  const readyUnpaid = makeOrder({status: 'ready', operationalState: 'READY', paidPkr: 0, paymentStatus: 'unpaid'});
  const summary = computeOrderPaymentSummary(readyUnpaid);
  assert.equal(readyUnpaid.operationalState, 'READY');
  assert.equal(summary.paymentStatusNormalized, 'UNPAID');
  assert.equal(summary.remainingBalancePkr, 850);
});

test('Thermal Customer Receipt prints payment breakdown & remaining balance while KOT hides prices and customer PII', () => {
  const e1 = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'Cash',
    amountPkr: 500,
    receivedBy: 'counter@gmail.com',
  });
  const e2 = buildPaymentLedgerEntry({
    orderId: 'ord_pay_1',
    method: 'EasyPaisa',
    amountPkr: 200,
    receivedBy: 'counter@gmail.com',
  });
  const ord = makeOrder({
    totalPkr: 850,
    creditTransferredPkr: 150,
    paymentLedger: [e1, e2],
    customerPhone: '03005559999',
  });

  const receipt = formatReceiptText(ord, sampleSettings, 'customer_receipt');
  assert.match(receipt, /TOTAL BILL/);
  assert.match(receipt, /Amount Received/);
  assert.match(receipt, /700/);
  assert.match(receipt, /Transferred to Khata/);
  assert.match(receipt, /150/);
  assert.match(receipt, /Remaining Balance/);

  const rawbtReceipt = formatThermalCustomerReceipt(ord, sampleSettings);
  assert.match(rawbtReceipt, /Amount Received/);
  assert.match(rawbtReceipt, /Remaining Balance/);

  const kot = formatThermalKitchenTicket(ord, '80mm');
  assert.equal(kot.includes('03005559999'), false);
  assert.equal(kot.includes('Amount Received'), false);
  assert.equal(kot.includes('Remaining Balance'), false);
  assert.equal(kot.includes('Chicken Karahi Half'), true);
});
