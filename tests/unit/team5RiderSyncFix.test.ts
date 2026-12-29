import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {planRiderOutboxReplay, riderReplayWrite} from '../../src/lib/riderOutboxReplay.ts';
import {buildRiderTransitionPatches} from '../../src/lib/riderDeliveryFlow.ts';
import type {DurableOutboxItem} from '../../src/lib/offlineOutbox.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const item = (over: Partial<DurableOutboxItem>): DurableOutboxItem =>
  ({
    operationId: 'op1',
    entityId: 'e1',
    collectionName: 'orders',
    type: 'update',
    payload: {status: 'delivered'},
    createdAt: '2026-12-29T00:00:00.000Z',
    deviceId: 'd1',
    sourcePortal: 'rider',
    userId: 'rider-uid',
    syncState: 'pending',
    retryCount: 0,
    ...over,
  }) as DurableOutboxItem;

test('offline replay har collection poora payload bhejta hai, cash field samet', () => {
  for (const col of ['riderAssignments', 'orders', 'publicOrderTracking', 'notifications', 'riders']) {
    const w = riderReplayWrite(
      item({collectionName: col, payload: {status: 'delivered', collectedCashPkr: 850, orderId: 'o1'}}),
    );
    assert.equal(w.collectionName, col);
    assert.equal(w.payload.collectedCashPkr, 850);
    assert.equal(w.payload.orderId, 'o1');
  }
});

test('na-maloom collection delete nahi hoti, error banti hai', () => {
  assert.throws(() => riderReplayWrite(item({collectionName: 'payments'})), /queue mein mehfooz/);
});

test('replay plan: doosra rider aur dead letter skip, manual retry par dead wapas', () => {
  const items = [
    item({operationId: 'a'}),
    item({operationId: 'b', userId: 'doosra'}),
    item({operationId: 'c', syncState: 'dead_letter'}),
    item({operationId: 'd', nextRetryAt: '2999-01-01T00:00:00.000Z'}),
  ];
  const plan = planRiderOutboxReplay(items, 'rider-uid', {nowMs: Date.now()});
  assert.deepEqual(plan.ready.map((i) => i.operationId), ['a']);
  assert.equal(plan.skippedOtherUser, 1);
  assert.equal(plan.skippedDeadLetter, 1);
  assert.equal(plan.skippedBackoff, 1);
  const manual = planRiderOutboxReplay(items, 'rider-uid', {
    forceRetry: true,
    includeDeadLetter: true,
  });
  assert.deepEqual(manual.ready.map((i) => i.operationId), ['a', 'c', 'd']);
});

test('delivered COD patch Counter COD pane aur customer tracking dono ko jata hai', () => {
  const built = buildRiderTransitionPatches({
    assignment: {
      id: 'a1', orderId: 'o1', orderNumber: 'DS-1', paymentStatus: 'unpaid',
      paymentMethod: 'Cash on Delivery', totalPkr: 1000, remainingBalancePkr: 850, paidPkr: 150,
    } as never,
    nextStatus: 'delivered',
    nowIso: '2026-12-29T10:00:00.000Z',
    riderActor: 'rider@test',
    eventId: 'evt1',
  });
  assert.equal(built.assignmentPatch.cashHandoverStatus, 'with_rider');
  assert.equal(built.assignmentPatch.collectedCashPkr, 850);
  assert.equal(built.orderPatch?.status, 'delivered');
  assert.equal(built.orderPatch?.operationalState, 'DELIVERED_PENDING_HANDOVER');
  assert.equal(built.trackingPatch?.status, 'delivered');
});

test('toast save ke baad hai aur transition mein khamosh catch nahi', () => {
  const s = read('src/components/RiderApp.tsx');
  const seg = s.slice(s.indexOf('const handleTransitionStatus'), s.indexOf('// Rider-easy:'));
  assert.ok(!seg.includes('.catch(() => {})'), 'khamosh catch baqi hai');
  const saveIdx = seg.indexOf('await Promise.allSettled([');
  const toastIdx = seg.indexOf("'Delivery completed! Status updated in Admin.'");
  assert.ok(saveIdx > 0 && toastIdx > saveIdx, 'success toast save se pehle hai');
  assert.match(seg, /collectionName: 'publicOrderTracking'/);
  assert.match(seg, /payload: \{\.\.\.assignPatch, orderId: assignment\.orderId/);
  assert.match(s, /listOutboxItems\('rider', user\.uid\)/);
  assert.match(s, /riderReplayWrite\(item\)/);
});

test('accept aur decline bhi toast save ke baad, fail par queue', () => {
  const s = read('src/components/RiderApp.tsx');
  const accept = s.slice(s.indexOf('const handleAcceptAssignment'), s.indexOf('const handleDeclineAssignment'));
  assert.ok(!accept.includes('.catch(() => {})'));
  assert.ok(accept.indexOf('await Promise.allSettled') < accept.indexOf("'Order accepted!"));
  const decline = s.slice(s.indexOf('const handleDeclineAssignment'), s.indexOf('const handleTransitionStatus'));
  assert.ok(!decline.includes('.catch(() => {})'));
  assert.match(decline, /rider_decline_/);
});
