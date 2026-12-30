import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {mergeOptimisticCounterOrders} from '../../src/lib/counterOperations.ts';
import {buildRiderTransitionPatches} from '../../src/lib/riderDeliveryFlow.ts';
import type {OrderRecord} from '../../src/types.ts';

const ROOT = process.cwd();

function makeOrder(overrides: Partial<OrderRecord>): OrderRecord {
  return {
    id: 'ord-1',
    firestoreDocId: 'ord-1',
    orderNumber: 'DS-1001',
    source: 'customer_web',
    orderType: 'delivery',
    status: 'ready',
    operationalState: 'ASSIGNED_TO_RIDER',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    totalPkr: 2400,
    subtotalPkr: 2200,
    deliveryFeePkr: 200,
    discountPkr: 0,
    items: [],
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:05:00.000Z',
    orderRevision: 2,
    ...overrides,
  } as OrderRecord;
}

test('mergeOptimisticCounterOrders lets newer Rider dispatched/delivered/completed orders supersede stale Counter ready patch', () => {
  const stalePatch: Record<string, Partial<OrderRecord>> = {
    'ord-1': {
      status: 'ready',
      operationalState: 'ASSIGNED_TO_RIDER',
      riderName: 'Ali',
      updatedAt: '2026-12-28T10:06:00.000Z',
    },
  };

  const dispatchedLive = makeOrder({
    status: 'dispatched',
    operationalState: 'OUT_FOR_DELIVERY',
    updatedAt: '2026-12-28T10:12:00.000Z',
    orderRevision: 3,
  });
  const [afterPickup] = mergeOptimisticCounterOrders([dispatchedLive], stalePatch, []);
  assert.equal(afterPickup.status, 'dispatched');
  assert.equal(afterPickup.operationalState, 'OUT_FOR_DELIVERY');

  const deliveredLive = makeOrder({
    status: 'delivered',
    operationalState: 'DELIVERED_PENDING_HANDOVER',
    updatedAt: '2026-12-28T10:30:00.000Z',
    orderRevision: 4,
  });
  const [afterDeliver] = mergeOptimisticCounterOrders([deliveredLive], stalePatch, []);
  assert.equal(afterDeliver.status, 'delivered');
  assert.equal(afterDeliver.operationalState, 'DELIVERED_PENDING_HANDOVER');

  const completedLive = makeOrder({
    status: 'completed',
    operationalState: 'COMPLETED',
    updatedAt: '2026-12-28T10:30:00.000Z',
    orderRevision: 5,
  });
  const [afterComplete] = mergeOptimisticCounterOrders([completedLive], stalePatch, []);
  assert.equal(afterComplete.status, 'completed');
  assert.equal(afterComplete.operationalState, 'COMPLETED');
});

test('mergeOptimisticCounterOrders still prefers fresher optimistic patch when server has not progressed yet', () => {
  const serverReady = makeOrder({
    status: 'ready',
    updatedAt: '2026-12-28T10:05:00.000Z',
    orderRevision: 2,
  });
  const freshPatch: Record<string, Partial<OrderRecord>> = {
    'ord-1': {
      status: 'dispatched',
      operationalState: 'OUT_FOR_DELIVERY',
      updatedAt: '2026-12-28T10:10:00.000Z',
      orderRevision: 3,
    },
  };
  const [merged] = mergeOptimisticCounterOrders([serverReady], freshPatch, []);
  assert.equal(merged.status, 'dispatched');
});

test('mergeOptimisticCounterOrders prefers higher orderRevision even if timestamps tie', () => {
  const live = makeOrder({
    status: 'delivered',
    orderRevision: 6,
    updatedAt: '2026-12-28T10:20:00.000Z',
  });
  const stalePatch: Record<string, Partial<OrderRecord>> = {
    'ord-1': {
      status: 'ready',
      orderRevision: 4,
      updatedAt: '2026-12-28T10:20:00.000Z',
    },
  };
  const [merged] = mergeOptimisticCounterOrders([live], stalePatch, []);
  assert.equal(merged.status, 'delivered');
});

test('buildRiderTransitionPatches handles picked_up, COD delivered, online-paid delivered, and failed', () => {
  const nowIso = '2026-12-28T11:00:00.000Z';
  const codAssignment = {
    id: 'asn-cod',
    orderId: 'ord-cod',
    orderNumber: 'DS-2001',
    paymentStatus: 'unpaid' as const,
    paymentMethod: 'cod' as const,
    totalPkr: 1500,
  };

  const pickup = buildRiderTransitionPatches({
    assignment: codAssignment,
    nextStatus: 'picked_up',
    nowIso,
    riderActor: 'rider:ali',
    eventId: 'evt-1',
  });
  assert.equal(pickup.orderPatch?.status, 'dispatched');
  assert.equal(pickup.orderPatch?.operationalState, 'OUT_FOR_DELIVERY');

  const codDelivered = buildRiderTransitionPatches({
    assignment: codAssignment,
    nextStatus: 'delivered',
    nowIso,
    riderActor: 'rider:ali',
    eventId: 'evt-2',
  });
  assert.equal(codDelivered.orderPatch?.status, 'delivered');
  assert.equal(codDelivered.orderPatch?.operationalState, 'DELIVERED_PENDING_HANDOVER');
  assert.equal(codDelivered.assignmentPatch.cashHandoverStatus, 'with_rider');

  const onlinePaidDelivered = buildRiderTransitionPatches({
    assignment: {
      ...codAssignment,
      id: 'asn-online',
      paymentMethod: 'easypaisa',
      paymentStatus: 'paid',
    },
    nextStatus: 'delivered',
    nowIso,
    riderActor: 'rider:ali',
    eventId: 'evt-3',
  });
  assert.equal(onlinePaidDelivered.orderPatch?.status, 'completed');
  assert.equal(onlinePaidDelivered.orderPatch?.operationalState, 'COMPLETED');

  const failed = buildRiderTransitionPatches({
    assignment: codAssignment,
    nextStatus: 'failed',
    nowIso,
    riderActor: 'rider:ali',
    eventId: 'evt-4',
    failureReason: 'Customer unreachable',
  });
  assert.equal(failed.orderPatch?.status, 'ready');
});

test('SQL client uses rider_assignments table and Counter listens to onRiderAssignmentChange', () => {
  const sqlClient = fs.readFileSync(path.join(ROOT, 'src/lib/sqlOrdersClient.ts'), 'utf8');
  assert.ok(!sqlClient.includes("from('rider_delivery_assignments')"));
  assert.ok(sqlClient.includes("from('rider_assignments')"));

  const adminCtx = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.ok(adminCtx.includes('onRiderAssignmentChange'));
});

test('server.ts derives orderPatch on rider assignment PATCH and updates Supabase order tracking', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('function deriveServerOrderPatchFromRiderAssignment'));
  assert.ok(serverSrc.includes('const derivedPatch = deriveServerOrderPatchFromRiderAssignment'));

  const supaSrc = fs.readFileSync(path.join(ROOT, 'server/supabaseAdmin.ts'), 'utf8');
  assert.ok(supaSrc.includes('riderAcceptedAt'));
  assert.ok(supaSrc.includes('dispatchedAt'));
  assert.ok(supaSrc.includes('deliveredAt'));
});

test('Native Android Rider (Kotlin Compose) keeps DeliveryAssignmentEntity free of financials and sends orderPatch', () => {
  const entitySrc = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Rider/app/src/main/java/com/derashanwari/rider/data/local/DeliveryAssignmentEntity.kt',
    ),
    'utf8',
  );
  assert.ok(!entitySrc.includes('paymentStatus'));
  assert.ok(!entitySrc.includes('totalPkr'));
  assert.ok(!entitySrc.includes('collectedCashPkr'));

  const repoSrc = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Rider/app/src/main/java/com/derashanwari/rider/data/repository/RiderRepository.kt',
    ),
    'utf8',
  );
  assert.ok(repoSrc.includes('orderPatch'));
  assert.ok(!repoSrc.includes('latest.paymentStatus'));
  assert.ok(!repoSrc.includes('latest.totalPkr'));
});

test('WaiterApp uses Counter POS theme, printing controls, excludes online delivery pipeline, and restricts table release', () => {
  const waiterSrc = fs.readFileSync(path.join(ROOT, 'src/components/WaiterApp.tsx'), 'utf8');
  assert.ok(waiterSrc.includes('ds-counter-pos'));
  assert.ok(waiterSrc.includes('data-theme={themeMode}'));
  assert.ok(waiterSrc.includes('Print Bill'));
  assert.ok(waiterSrc.includes('View Bill'));
  assert.ok(waiterSrc.includes('Reprint KOT'));
  assert.ok(waiterSrc.includes('canReleaseOccupiedTables = Boolean(isAuthorizedAdmin)'));
  assert.ok(!waiterSrc.includes('COD Collect'));
  assert.ok(!waiterSrc.includes('cpos-pipe'));
});

test('Privacy-stripped COD assignment without totalPkr still routes to DELIVERED_PENDING_HANDOVER', () => {
  const nowIso = '2026-12-30T08:00:00.000Z';
  const strippedCod = {
    id: 'asn-stripped-cod',
    orderId: 'ord-stripped-cod',
    orderNumber: 'DS-9001',
    paymentStatus: 'unpaid' as const,
    paymentMethod: 'Cash on Delivery' as const,
    totalPkr: undefined as unknown as number,
  };
  const res = buildRiderTransitionPatches({
    assignment: strippedCod,
    nextStatus: 'delivered',
    nowIso,
    riderActor: 'rider@example.com',
    eventId: 'evt-stripped-cod',
  });
  assert.equal(res.isCod, true);
  assert.equal(res.isOnlinePaid, false);
  assert.equal(res.orderPatch?.status, 'delivered');
  assert.equal(res.orderPatch?.operationalState, 'DELIVERED_PENDING_HANDOVER');
  assert.equal(res.assignmentPatch.cashHandoverStatus, 'with_rider');

  // Server must also apply derivedPatch with precedence for rider-only callers
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('...(sanitizedClientPatch || {}),\n                ...(derivedPatch || {}),'));
});

test('All PWA manifests define unique id fields for separate Home Screen installation', () => {
  const names = ['customer', 'counter', 'waiter', 'rider', 'admin'];
  const ids = new Set<string>();
  for (const name of names) {
    const raw = fs.readFileSync(path.join(ROOT, `public/manifests/${name}.webmanifest`), 'utf8');
    const parsed = JSON.parse(raw) as {id?: string; start_url?: string};
    assert.ok(parsed.id && parsed.id.trim().length > 0, `${name}.webmanifest must define id`);
    assert.equal(ids.has(parsed.id!), false, `Duplicate manifest id detected: ${parsed.id}`);
    ids.add(parsed.id!);
  }
});

test('isRecordActive accepts approved status only when active is true', async () => {
  const {isRecordActive} = await import('../../src/lib/staffRoles.ts');
  assert.equal(isRecordActive({active: true, status: 'approved' as never}), true);
  assert.equal(isRecordActive({active: false, status: 'approved' as never}), false);
  assert.equal(isRecordActive({active: true, status: 'pending'}), false);
  assert.equal(isRecordActive({active: true, status: 'suspended'}), false);
  assert.equal(isRecordActive({active: true, status: 'revoked'}), false);
});

