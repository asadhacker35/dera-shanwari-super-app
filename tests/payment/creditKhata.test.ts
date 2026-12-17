import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKhataTransactionRecord,
  evaluateCustomerCreditLimit,
} from '../../src/lib/paymentLedger';

test('Customer within credit limit computes exact remaining capacity without Admin PIN override', () => {
  // Limit Rs 5,000, current balance Rs 3,000, new credit Rs 1,500 => projected Rs 4,500, remaining Rs 2,000 before charge
  const evalOk = evaluateCustomerCreditLimit({
    creditLimitPkr: 5000,
    currentBalancePkr: 3000,
    requestedCreditPkr: 1500,
    isIdentifiedCustomer: true,
    isSuspended: false,
  });

  assert.equal(evalOk.creditLimitPkr, 5000);
  assert.equal(evalOk.currentBalancePkr, 3000);
  assert.equal(evalOk.projectedBalancePkr, 4500);
  assert.equal(evalOk.remainingCreditCapacityPkr, 2000);
  assert.equal(evalOk.allowedWithoutOverride, true);
  assert.equal(evalOk.requiresAdminOverride, false);
  assert.equal(evalOk.nextCreditStatus, 'near_limit');
});

test('Over-limit charge blocks standard Counter assignment and requires Owner/Admin PIN override', () => {
  const evalOver = evaluateCustomerCreditLimit({
    creditLimitPkr: 5000,
    currentBalancePkr: 3000,
    requestedCreditPkr: 2500,
    isIdentifiedCustomer: true,
    isSuspended: false,
  });

  assert.equal(evalOver.projectedBalancePkr, 5500);
  assert.equal(evalOver.allowedWithoutOverride, false);
  assert.equal(evalOver.requiresAdminOverride, true);
  assert.equal(evalOver.nextCreditStatus, 'over_limit');
  assert.match(evalOver.reason || '', /Credit limit exceeded/i);
});

test('Unidentified guest or suspended Khata account requires Owner/Admin PIN override', () => {
  const unidentified = evaluateCustomerCreditLimit({
    creditLimitPkr: 5000,
    currentBalancePkr: 0,
    requestedCreditPkr: 500,
    isIdentifiedCustomer: false,
  });
  assert.equal(unidentified.allowedWithoutOverride, false);
  assert.equal(unidentified.requiresAdminOverride, true);

  const suspended = evaluateCustomerCreditLimit({
    creditLimitPkr: 5000,
    currentBalancePkr: 1000,
    requestedCreditPkr: 500,
    isIdentifiedCustomer: true,
    isSuspended: true,
  });
  assert.equal(suspended.allowedWithoutOverride, false);
  assert.equal(suspended.requiresAdminOverride, true);
  assert.equal(suspended.nextCreditStatus, 'suspended');
});

test('Khata credit charge and partial/full repayment build immutable ledger audit records', () => {
  const charge = buildKhataTransactionRecord({
    idempotencyKey: 'khata_chg_1',
    customer: {id: 'cust_1', name: 'Usman Tariq', phone: '03001234567', khataBalancePkr: 3000},
    type: 'credit_charge',
    amountPkr: 1500,
    orderId: 'ord_99',
    orderNumber: 'DS-9901',
    referenceNote: 'Remaining unpaid takeaway balance',
    createdBy: 'counter@gmail.com',
    createdByRole: 'counter',
    deviceId: 'dev_ctr_1',
    createdAt: '2026-12-14T12:00:00.000Z',
  });

  assert.equal(charge.balanceBeforePkr, 3000);
  assert.equal(charge.signedDeltaPkr, 1500);
  assert.equal(charge.balanceAfterPkr, 4500);
  assert.equal(charge.dateKey, '2026-12-14');
  assert.equal(charge.monthKey, '2026-12');

  const partialRepay = buildKhataTransactionRecord({
    idempotencyKey: 'khata_rep_1',
    customer: {id: 'cust_1', name: 'Usman Tariq', phone: '03001234567', khataBalancePkr: charge.balanceAfterPkr},
    type: 'repayment',
    amountPkr: 2000,
    paymentMethod: 'EasyPaisa',
    referenceNote: 'Partial Khata recovery',
    createdBy: 'owner@gmail.com',
    createdByRole: 'owner',
    deviceId: 'dev_adm_1',
    createdAt: '2026-12-14T14:00:00.000Z',
  });

  assert.equal(partialRepay.balanceBeforePkr, 4500);
  assert.equal(partialRepay.signedDeltaPkr, -2000);
  assert.equal(partialRepay.balanceAfterPkr, 2500);

  const fullRepay = buildKhataTransactionRecord({
    idempotencyKey: 'khata_rep_2',
    customer: {id: 'cust_1', name: 'Usman Tariq', phone: '03001234567', khataBalancePkr: partialRepay.balanceAfterPkr},
    type: 'repayment',
    amountPkr: 2500,
    paymentMethod: 'Cash',
    createdBy: 'counter@gmail.com',
    createdByRole: 'counter',
    deviceId: 'dev_ctr_1',
    createdAt: '2026-12-14T16:00:00.000Z',
  });

  assert.equal(fullRepay.balanceBeforePkr, 2500);
  assert.equal(fullRepay.balanceAfterPkr, 0);
});
