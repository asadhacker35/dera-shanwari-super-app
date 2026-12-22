import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DINE_IN_STATUS_STEPS,
  buildKitchenPrintTrackingPatch,
  buildMarkServedPatches,
  formatDineInTrackingStatusLabel,
  resolveDineInTrackingStepIndex,
  shouldPromoteOrderToPreparingOnKitchenPrint,
} from '../../src/lib/dineInTracking';
import {isJsonPushApiResponse} from '../../src/lib/pushNotifications';
import {isAllowedCorsOrigin} from '../../server';

const rootDir = process.cwd();

test('dine-in customer tracker exposes only NEW -> PREPARING -> SERVED steps', () => {
  assert.deepEqual(
    DINE_IN_STATUS_STEPS.map((s) => s.label),
    ['NEW', 'PREPARING', 'SERVED'],
  );
  assert.equal(resolveDineInTrackingStepIndex({status: 'pending'}), 0);
  assert.equal(resolveDineInTrackingStepIndex({status: 'new'}), 0);
  assert.equal(resolveDineInTrackingStepIndex({status: 'preparing'}), 1);
  assert.equal(resolveDineInTrackingStepIndex({status: 'ready'}), 1);
  assert.equal(resolveDineInTrackingStepIndex({status: 'served'}), 2);
  assert.equal(resolveDineInTrackingStepIndex({status: 'preparing', isServed: true}), 2);
  assert.equal(resolveDineInTrackingStepIndex({status: 'completed'}), 2);
  assert.equal(formatDineInTrackingStatusLabel({status: 'preparing'}), 'PREPARING');
  assert.equal(formatDineInTrackingStatusLabel({status: 'served', isServed: true}), 'SERVED');
  assert.equal(formatDineInTrackingStatusLabel({status: 'cancelled'}), 'CANCELLED');
});

test('printing Kitchen KOT on NEW/PENDING dine-in order auto-promotes order and publicOrderTracking to PREPARING', () => {
  const nowIso = '2026-12-22T09:00:00.000Z';
  const order = {
    id: 'ord_dine_101',
    orderNumber: 'DS-7463-586',
    orderType: 'dine_in' as const,
    status: 'pending' as const,
    operationalState: 'NEW' as const,
    totalPkr: 1250,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid' as const,
    tableId: 'table_8',
    tableLabel: 'Table 8',
    guestCount: 2,
  };

  assert.equal(shouldPromoteOrderToPreparingOnKitchenPrint(order), true);
  const res = buildKitchenPrintTrackingPatch(order, order.id, nowIso);
  assert.equal(res.shouldPromote, true);
  assert.equal(res.orderPatch.status, 'preparing');
  assert.equal(res.orderPatch.operationalState, 'PREPARING');
  assert.equal(res.orderPatch.preparationStartedAt, nowIso);
  assert.ok(res.trackingPatch);
  assert.equal(res.trackingPatch?.status, 'preparing');
  assert.equal(res.trackingPatch?.orderNumber, 'DS-7463-586');
  assert.equal(res.trackingPatch?.tableLabel, 'Table 8');

  // Must not downgrade already-preparing or ready orders
  const alreadyPrep = buildKitchenPrintTrackingPatch(
    {...order, status: 'preparing', operationalState: 'PREPARING'},
    order.id,
    nowIso,
  );
  assert.equal(alreadyPrep.shouldPromote, false);
  assert.equal(alreadyPrep.trackingPatch, null);
});

test('Mark Served updates both orders and publicOrderTracking with SERVED status', () => {
  const nowIso = '2026-12-22T09:12:00.000Z';
  const order = {
    id: 'ord_dine_101',
    orderNumber: 'DS-7463-586',
    orderType: 'dine_in' as const,
    status: 'preparing' as const,
    operationalState: 'PREPARING' as const,
    totalPkr: 1250,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid' as const,
    tableId: 'table_8',
    tableLabel: 'Table 8',
    guestCount: 2,
  };

  const {orderPatch, trackingPatch} = buildMarkServedPatches(order, order.id, 'counter@dera.pk', nowIso);
  assert.equal(orderPatch.isServed, true);
  assert.equal(orderPatch.servedAt, nowIso);
  assert.equal(orderPatch.servedBy, 'counter@dera.pk');
  assert.equal(trackingPatch.status, 'served');
  assert.equal(trackingPatch.isServed, true);
  assert.equal(trackingPatch.servedAt, nowIso);
});

test('CounterApp and WaiterApp avoid invisible light-mode white-on-white controls and fix View Bill print', () => {
  const counterSrc = fs.readFileSync(path.join(rootDir, 'src/components/CounterApp.tsx'), 'utf8');
  assert.equal(
    counterSrc.includes("bg-[var(--ds-surface)] dark:bg-teal-600 border-transparent text-white"),
    false,
    'Counter Tables button must not render white text on light --ds-surface background',
  );
  assert.equal(
    counterSrc.includes("bg-[var(--ds-surface)] border-[var(--ds-accent)] text-white"),
    false,
    'Counter toast banner must not render white text on light --ds-surface background',
  );

  const waiterSrc = fs.readFileSync(path.join(rootDir, 'src/components/WaiterApp.tsx'), 'utf8');
  assert.ok(
    waiterSrc.includes('whitespace-pre leading-snug'),
    'Waiter bill preview <pre> should preserve thermal column alignment with whitespace-pre',
  );
  assert.ok(
    waiterSrc.includes("isBillTab ? 'customer_receipt' : 'kitchen_ticket'"),
    'Waiter preview modal must dispatch customer_receipt for Active Bill tab',
  );
  assert.equal(
    waiterSrc.includes('isBillTab ? (ord.customerPrintCount || 0) > 0 : (ord.kitchenPrintCount || 0) > 0'),
    false,
    'Waiter preview print button must pass explicitReprint=true so RawBT print is never silently duplicate-blocked',
  );
});

test('CORS allows derashanwariss.cc.cd and pushNotifications detects static HTML 404 responses', () => {
  assert.equal(isAllowedCorsOrigin('https://derashanwariss.cc.cd'), true);
  assert.equal(isAllowedCorsOrigin('https://www.derashanwariss.cc.cd'), true);
  assert.equal(isAllowedCorsOrigin('https://evil.example.com'), false);

  const htmlResp = {headers: new Headers({'content-type': 'text/html; charset=utf-8'})};
  const jsonResp = {headers: new Headers({'content-type': 'application/json; charset=utf-8'})};
  assert.equal(isJsonPushApiResponse(htmlResp), false);
  assert.equal(isJsonPushApiResponse(jsonResp), true);
});
