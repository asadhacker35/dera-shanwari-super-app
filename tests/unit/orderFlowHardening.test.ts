import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCodHandoverOutcome,
  computeStartPreparingPatch,
  CUSTOMER_TRACKING_STEPS,
  deriveRiderNextStep,
  formatSequentialOrderNumber,
  getKarachiCounterDateKey,
  isDemoEnabled,
  isPhoneBlocked,
  isValidPkPhone,
  normalizePhoneDigits,
  recomputeOrderTotals,
  resolveBestAvailableRider,
  resolveCustomerTrackingStep,
} from '../../src/lib/orderFlowHardening.ts';
import type {RiderRecord} from '../../src/types.ts';

test('isDemoEnabled defaults false in prod and allows DEV or explicit flag', () => {
  assert.equal(isDemoEnabled({DEV: false, VITE_ENABLE_DEMO: ''}), false);
  assert.equal(isDemoEnabled({DEV: false, VITE_ENABLE_DEMO: 'false'}), false);
  assert.equal(isDemoEnabled({DEV: false, VITE_ENABLE_DEMO: 'true'}), true);
  assert.equal(isDemoEnabled({DEV: true, VITE_ENABLE_DEMO: 'false'}), true);
});

test('phone normalization, Pakistan validation, and blocklist check', () => {
  assert.equal(normalizePhoneDigits('+92 300-1234567'), '03001234567');
  assert.equal(isValidPkPhone('03001234567'), true);
  assert.equal(isValidPkPhone('+923119876543'), true);
  assert.equal(isValidPkPhone('02134567890'), true);
  assert.equal(isValidPkPhone('12345'), false);
  assert.equal(isValidPkPhone('9999999999'), false);
  assert.equal(isPhoneBlocked('+92 300 1234567', ['0300-1234567']), true);
  assert.equal(isPhoneBlocked('03119998888', ['03001234567']), false);
});

test('Karachi daily sequential order numbers format cleanly as #0001..#9999', () => {
  assert.equal(formatSequentialOrderNumber(1), '#0001');
  assert.equal(formatSequentialOrderNumber(142), '#0142');
  assert.equal(formatSequentialOrderNumber(1234), '#1234');
  // 2026-12-21T20:00:00Z is already 2026-12-22 in Asia/Karachi (UTC+5)
  assert.equal(getKarachiCounterDateKey(new Date('2026-12-21T20:00:00Z')), '2026-12-22');
});

test('recomputeOrderTotals ignores tampered client prices and enforces minimum delivery', () => {
  const result = recomputeOrderTotals({
    orderType: 'delivery',
    items: [{itemId: 'karahi', quantity: 2, unitPricePkr: 1}],
    menuItems: [{id: 'karahi', name: 'Mutton Karahi', pricePkr: 2000, available: true}],
    defaultDeliveryFeePkr: 150,
    taxPercent: 0,
    minDeliveryOrderPkr: 1000,
  });
  assert.equal(result.ok, true);
  assert.equal(result.subtotalPkr, 4000);
  assert.equal(result.deliveryFeePkr, 150);
  assert.equal(result.totalPkr, 4150);
  assert.equal(result.items[0].unitPricePkr, 2000);

  const belowMin = recomputeOrderTotals({
    orderType: 'delivery',
    items: [{itemId: 'naan', quantity: 1}],
    menuItems: [{id: 'naan', name: 'Naan', pricePkr: 80, available: true}],
    defaultDeliveryFeePkr: 150,
    minDeliveryOrderPkr: 500,
  });
  assert.equal(belowMin.ok, false);
});

test('computeStartPreparingPatch collapses accept and preparing into a single patch', () => {
  const patch = computeStartPreparingPatch(
    {status: 'new'},
    'counter@derashanwari.com',
    '2026-12-21T10:00:00.000Z',
  );
  assert.equal(patch.status, 'preparing');
  assert.equal(patch.operationalState, 'PREPARING');
  assert.equal(patch.acceptedAt, '2026-12-21T10:00:00.000Z');
  assert.equal(patch.preparingStartedAt, '2026-12-21T10:00:00.000Z');
  assert.equal(patch.updatedBy, 'counter@derashanwari.com');
});

test('resolveBestAvailableRider prefers online approved rider with fewest active orders', () => {
  const riders = [
    {id: 'r1', name: 'Ali', status: 'approved', isOnline: false} as RiderRecord,
    {id: 'r2', name: 'Bilal', status: 'approved', isOnline: true} as RiderRecord,
    {id: 'r3', name: 'Usman', status: 'approved', isOnline: true} as RiderRecord,
    {id: 'r4', name: 'Zain', status: 'pending', isOnline: true} as RiderRecord,
  ];
  const best = resolveBestAvailableRider(riders, {r2: 3, r3: 1});
  assert.equal(best?.id, 'r3');
});

test('deriveRiderNextStep powers 2-tap Picked up -> Delivered -> Done flow', () => {
  assert.equal(deriveRiderNextStep('ready'), 'picked_up');
  assert.equal(deriveRiderNextStep('assigned'), 'picked_up');
  assert.equal(deriveRiderNextStep('out_for_delivery'), 'delivered');
  assert.equal(deriveRiderNextStep('picked_up'), 'delivered');
  assert.equal(deriveRiderNextStep('delivered'), 'done');
  assert.equal(deriveRiderNextStep('completed'), 'done');
  assert.equal(deriveRiderNextStep('cancelled'), 'done');
});

test('computeCodHandoverOutcome flags shortages for Admin and allows exact match', () => {
  const exact = computeCodHandoverOutcome(2500, 2500);
  assert.equal(exact.status, 'exact');
  assert.equal(exact.flagForAdmin, false);
  assert.equal(exact.requiresNote, false);

  const short = computeCodHandoverOutcome(2500, 2000);
  assert.equal(short.status, 'shortage');
  assert.equal(short.variancePkr, -500);
  assert.equal(short.flagForAdmin, true);
  assert.equal(short.requiresNote, true);
});

test('customer 5-step tracking timeline maps every state cleanly', () => {
  assert.equal(CUSTOMER_TRACKING_STEPS.length, 5);
  assert.equal(resolveCustomerTrackingStep('new'), 0);
  assert.equal(resolveCustomerTrackingStep('preparing'), 1);
  assert.equal(resolveCustomerTrackingStep('ready'), 2);
  assert.equal(resolveCustomerTrackingStep('out_for_delivery'), 3);
  assert.equal(resolveCustomerTrackingStep('delivered'), 4);
  assert.equal(resolveCustomerTrackingStep('cancelled'), -1);
});
