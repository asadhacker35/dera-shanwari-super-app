import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  classifyCounterPipelineStage,
  getActiveOrdersByStage,
} from '../../src/lib/counterOperations.ts';
import {
  buildRiderTransitionPatches,
  getRiderPaymentDisplay,
  isRiderAssignmentOnlinePaid,
} from '../../src/lib/riderDeliveryFlow.ts';
import {canPerformTableAction} from '../../src/lib/tableOperations.ts';
import type {AuthorizedStaffEmail, OrderRecord, RiderAssignment} from '../../src/types.ts';

const ROOT = process.cwd();

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_test_1',
    firestoreDocId: 'ord_test_1',
    orderNumber: 'DS-9001',
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'ready',
    operationalState: 'READY',
    customerName: 'Usman Ali',
    customerPhone: '03001234567',
    deliveryAddress: 'Sector F-10, Islamabad',
    items: [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Mutton Karahi',
        quantity: 1,
        unitPricePkr: 2400,
        lineTotalPkr: 2400,
      },
    ],
    subtotalPkr: 2400,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 2550,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    createdAt: '2026-12-22T10:00:00.000Z',
    updatedAt: '2026-12-22T10:00:00.000Z',
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<RiderAssignment> = {}): RiderAssignment {
  return {
    id: 'assign_ord_test_1',
    orderId: 'ord_test_1',
    orderNumber: 'DS-9001',
    riderId: 'rider_uid_1',
    riderName: 'Tariq Rider',
    riderPhone: '03111234567',
    customerName: 'Usman Ali',
    customerPhone: '03001234567',
    deliveryAddress: 'Sector F-10, Islamabad',
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    totalPkr: 2550,
    status: 'assigned',
    assignedAt: '2026-12-22T10:15:00.000Z',
    updatedAt: '2026-12-22T10:15:00.000Z',
    ...overrides,
  };
}

function makeStaff(overrides: Partial<AuthorizedStaffEmail> = {}): AuthorizedStaffEmail {
  return {
    id: 'counter@example.com',
    email: 'counter@example.com',
    name: 'Counter Staff',
    role: 'counter',
    roles: ['counter'],
    active: true,
    status: 'active',
    createdBy: 'owner@example.com',
    createdAt: '2026-12-22T09:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    ...overrides,
  };
}

test('Counter pipeline: Preparing -> Ready -> Rider Assigned stays in Ready until Rider picks up -> On Way', () => {
  const preparing = makeOrder({id: 'o1', status: 'preparing', operationalState: 'PREPARING'});
  const readyUnassigned = makeOrder({id: 'o2', status: 'ready', operationalState: 'READY'});
  const readyAssignedWaitingPickup = makeOrder({
    id: 'o3',
    status: 'ready',
    operationalState: 'ASSIGNED_TO_RIDER',
    riderId: 'rider_uid_1',
    riderName: 'Tariq Rider',
  });
  const pickedUpOnWay = makeOrder({
    id: 'o4',
    status: 'dispatched',
    operationalState: 'OUT_FOR_DELIVERY',
    riderId: 'rider_uid_1',
    riderName: 'Tariq Rider',
  });

  assert.equal(classifyCounterPipelineStage(preparing), 'preparing');
  assert.equal(classifyCounterPipelineStage(readyUnassigned), 'ready');
  assert.equal(classifyCounterPipelineStage(readyAssignedWaitingPickup), 'ready');
  assert.equal(classifyCounterPipelineStage(pickedUpOnWay), 'on_way');
});

test('Rider flow: Picked up moves order to dispatched/OUT_FOR_DELIVERY (On Way)', () => {
  const assignment = makeAssignment({status: 'assigned'});
  const res = buildRiderTransitionPatches({
    assignment,
    nextStatus: 'picked_up',
    nowIso: '2026-12-22T10:20:00.000Z',
    riderActor: 'rider@example.com',
    eventId: 'evt_1',
  });

  assert.equal(res.assignmentPatch.status, 'picked_up');
  assert.equal(res.orderPatch?.status, 'dispatched');
  assert.equal(res.orderPatch?.operationalState, 'OUT_FOR_DELIVERY');
  assert.equal(res.trackingPatch?.status, 'dispatched');
  assert.equal(res.clearActiveOrderOnRider, false);

  const updatedOrder = makeOrder({
    status: res.orderPatch?.status as OrderRecord['status'],
    operationalState: res.orderPatch?.operationalState as OrderRecord['operationalState'],
  });
  assert.equal(classifyCounterPipelineStage(updatedOrder), 'on_way');
});

test('Rider flow: COD delivered routes to Counter COD Cash Pending with exact cash amount', () => {
  const codAssignment = makeAssignment({
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    totalPkr: 2550,
    status: 'picked_up',
  });

  const display = getRiderPaymentDisplay(codAssignment);
  assert.equal(display.isCod, true);
  assert.equal(display.isOnlinePaid, false);
  assert.equal(display.codAmountPkr, 2550);

  const res = buildRiderTransitionPatches({
    assignment: codAssignment,
    nextStatus: 'delivered',
    nowIso: '2026-12-22T10:40:00.000Z',
    riderActor: 'rider@example.com',
    eventId: 'evt_2',
  });

  assert.equal(res.clearActiveOrderOnRider, true);
  assert.equal(res.assignmentPatch.status, 'delivered');
  assert.equal(res.assignmentPatch.collectedCashPkr, 2550);
  assert.equal(res.assignmentPatch.cashHandoverStatus, 'with_rider');

  assert.equal(res.orderPatch?.status, 'delivered');
  assert.equal(res.orderPatch?.operationalState, 'DELIVERED_PENDING_HANDOVER');
  assert.equal(res.orderPatch?.codCollectedPkr, 2550);
  assert.equal(res.orderPatch?.codCollectedByRiderPkr, 2550);
  assert.equal(res.orderPatch?.codCollectionStatus, 'collected_by_rider');

  const deliveredCodOrder = makeOrder({
    status: res.orderPatch?.status as OrderRecord['status'],
    operationalState: res.orderPatch?.operationalState as OrderRecord['operationalState'],
    paymentStatus: 'unpaid',
  });
  assert.equal(classifyCounterPipelineStage(deliveredCodOrder), 'cod_unpaid');
});

test('Rider flow: Online Paid (EasyPaisa/JazzCash) shows DO NOT COLLECT CASH and completes directly to Admin skipping COD Pending', () => {
  const onlineAssignment = makeAssignment({
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'paid',
    totalPkr: 3200,
    status: 'picked_up',
  });

  assert.equal(isRiderAssignmentOnlinePaid(onlineAssignment), true);
  const display = getRiderPaymentDisplay(onlineAssignment);
  assert.equal(display.isOnlinePaid, true);
  assert.equal(display.isCod, false);
  assert.equal(display.codAmountPkr, 0);
  assert.match(display.riderInstruction, /ONLINE PAID.*DO NOT COLLECT CASH/i);

  const res = buildRiderTransitionPatches({
    assignment: onlineAssignment,
    nextStatus: 'delivered',
    nowIso: '2026-12-22T10:45:00.000Z',
    riderActor: 'rider@example.com',
    eventId: 'evt_3',
  });

  assert.equal(res.clearActiveOrderOnRider, true);
  assert.equal(res.assignmentPatch.status, 'delivered');
  assert.equal(res.assignmentPatch.collectedCashPkr, 0);
  assert.equal(res.assignmentPatch.cashHandoverStatus, 'not_required');

  // Direct completion to Admin — NEVER enters Counter COD Cash Pending
  assert.equal(res.orderPatch?.status, 'completed');
  assert.equal(res.orderPatch?.operationalState, 'COMPLETED');
  assert.equal(res.orderPatch?.completedAt, '2026-12-22T10:45:00.000Z');
  assert.equal(res.orderPatch?.completedBy, 'rider@example.com');
  assert.equal(res.trackingPatch?.status, 'completed');

  const completedOnlineOrder = makeOrder({
    status: res.orderPatch?.status as OrderRecord['status'],
    operationalState: res.orderPatch?.operationalState as OrderRecord['operationalState'],
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'paid',
    totalPkr: 3200,
  });
  const buckets = getActiveOrdersByStage([completedOnlineOrder]);
  assert.equal(buckets.cod_unpaid.length, 0);
  assert.equal(classifyCounterPipelineStage(completedOnlineOrder), null);
});

test('Counter Tables Paid & Clear permissions allow Counter/Cashier/Manager/canReleaseTables and keep Waiter blocked', () => {
  const counterStaff = makeStaff({role: 'counter', roles: ['counter']});
  const cashierStaff = makeStaff({role: 'cashier', roles: ['cashier']});
  const managerStaff = makeStaff({role: 'manager', roles: ['manager']});
  const counterWithReleaseOnly = makeStaff({
    role: 'kitchen',
    roles: ['kitchen'],
    canReleaseTables: true,
  });
  const standardWaiter = makeStaff({
    role: 'waiter',
    roles: ['waiter'],
    canReleaseTables: false,
  });

  assert.equal(canPerformTableAction(counterStaff, 'settle', false), true);
  assert.equal(canPerformTableAction(cashierStaff, 'settle', false), true);
  assert.equal(canPerformTableAction(managerStaff, 'settle', false), true);
  assert.equal(canPerformTableAction(counterWithReleaseOnly, 'settle', false), true);
  assert.equal(canPerformTableAction(standardWaiter, 'settle', false), false);
});

test('Admin Portal chunk stability, Counter Paid & Clear authoritative resolution, and Public GitHub security hygiene', () => {
  // 1. No private AI Studio screenshots or prompt attachments left inside public/
  const aistudioDir = path.join(ROOT, 'public/assets/aistudio');
  assert.equal(fs.existsSync(aistudioDir), false, 'public/assets/aistudio must be deleted before public GitHub push');

  // 2. .gitignore blocks private uploads, secrets, and archives
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /public\/assets\/aistudio\//);
  assert.match(gitignore, /\*service-account\*\.json/);
  assert.match(gitignore, /\*firebase-adminsdk\*\.json/);

  // 3. vite.config.ts pre-bundles all portal entries and runtime deps to prevent React dispatcher split
  const viteConfig = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  assert.match(viteConfig, /AdminPortalShell\.tsx/);
  assert.match(viteConfig, /holdUntilCrawlEnd:\s*true/);
  assert.match(viteConfig, /'firebase\/firestore'/);

  // 4. ErrorBoundary auto-recovers once if a stale bundle mismatch ever occurs
  const errorBoundary = fs.readFileSync(path.join(ROOT, 'src/components/ErrorBoundary.tsx'), 'utf8');
  assert.match(errorBoundary, /dera_bundle_auto_recovered_at/);

  // 5. firestore.rules prevents Riders from marking unpaid COD orders directly as completed
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.match(rules, /staffHasRole\('manager'\)/);
  assert.match(rules, /request\.resource\.data\.status != 'completed'[\s\S]*?resource\.data\.paymentStatus == 'paid'/);

  // 6. Ordering sach (ORDERING-TRUTH.md): Supabase operational asal malik,
  // Firestore sirf mirror. collectOrderPayment authoritative order Supabase
  // se parhta hai, wahi resolved id par patch karta hai, Firestore
  // authoritative ref wala purana raasta ab nahi chalega.
  const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(ctxSrc, /let rawLiveOrder = await sqlGetOrder\(orderDocId\);/);
  assert.match(ctxSrc, /const resolvedDocId = resolveOrderDocId\(rawLiveOrder\) \|\| orderDocId;/);
  assert.match(ctxSrc, /await sqlPatchOrder\(resolvedDocId, patch\)/);
  assert.doesNotMatch(ctxSrc, /resolveAuthoritativeOrderRef\(db, params\.order\)/);
  // 6. AdminDataContext resolves authoritative orders via Supabase in collectOrderPayment and updates optimistic state in transitionOrderStage
  const ctxSrc2 = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(ctxSrc2, /resolveOrderDocId\(params\.order\)/);
  assert.match(ctxSrc2, /applyOptimisticMutation\('orders', verifiedDocId, 'update'/);
});
