import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPrintOnceKey,
  hasSlipPrintedOnce,
  isOrderSlipPrinted,
  markSlipPrintedOnce,
  shouldBlockDuplicatePrint,
} from '../../src/lib/printOnceGuard.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('printOnceGuard allows first kitchen & bill print and blocks duplicates', () => {
  const storage = createMemoryStorage();
  const kitchenTarget = {orderId: 'ord-101', slipType: 'kitchen' as const, orderRevision: 1};
  const billTarget = {orderId: 'ord-101', slipType: 'bill' as const, orderRevision: 1};

  assert.equal(hasSlipPrintedOnce(kitchenTarget, storage), false);
  assert.equal(shouldBlockDuplicatePrint({target: kitchenTarget, kitchenPrintCount: 0, storage}), false);

  markSlipPrintedOnce(kitchenTarget, storage);
  assert.equal(hasSlipPrintedOnce(kitchenTarget, storage), true);
  assert.equal(shouldBlockDuplicatePrint({target: kitchenTarget, kitchenPrintCount: 0, storage}), true);

  // Bill is independent of kitchen slip
  assert.equal(shouldBlockDuplicatePrint({target: billTarget, customerPrintCount: 0, storage}), false);
  markSlipPrintedOnce(billTarget, storage);
  assert.equal(shouldBlockDuplicatePrint({target: billTarget, customerPrintCount: 0, storage}), true);
});

test('printOnceGuard allows new orderRevision and unique addOnId only once', () => {
  const storage = createMemoryStorage();
  const rev1 = {orderId: 'ord-202', slipType: 'kitchen' as const, orderRevision: 1};
  const rev2 = {orderId: 'ord-202', slipType: 'kitchen' as const, orderRevision: 2};
  const addOnA = {orderId: 'ord-202', slipType: 'kitchen' as const, addOnId: 'addon-A'};
  const addOnB = {orderId: 'ord-202', slipType: 'kitchen' as const, addOnId: 'addon-B'};

  markSlipPrintedOnce(rev1, storage);
  assert.equal(shouldBlockDuplicatePrint({target: rev1, kitchenPrintCount: 1, storage}), true);
  // Higher revision is allowed even if server count is > 0
  assert.equal(shouldBlockDuplicatePrint({target: rev2, kitchenPrintCount: 1, storage}), false);

  // Unique add-on KOTs each print once
  assert.equal(buildPrintOnceKey(addOnA).includes('addon-A'), true);
  assert.equal(shouldBlockDuplicatePrint({target: addOnA, kitchenPrintCount: 2, storage}), false);
  markSlipPrintedOnce(addOnA, storage);
  assert.equal(shouldBlockDuplicatePrint({target: addOnA, kitchenPrintCount: 2, storage}), true);
  assert.equal(shouldBlockDuplicatePrint({target: addOnB, kitchenPrintCount: 2, storage}), false);
});

test('printOnceGuard blocks rev 1 reprint when customerPrintCount > 0 unless explicitReprint', () => {
  const storage = createMemoryStorage();
  const target = {orderId: 'ord-303', slipType: 'bill' as const, orderRevision: 1};

  assert.equal(shouldBlockDuplicatePrint({target, customerPrintCount: 1, storage}), true);
  assert.equal(
    shouldBlockDuplicatePrint({target, customerPrintCount: 1, explicitReprint: true, storage}),
    false,
  );
});

test('isOrderSlipPrinted unlocks Bill Printed and KOT Printed immediately when new items bump orderRevision', () => {
  const storage = createMemoryStorage();
  const orderId = 'ord-table-4';

  // Rev 1: both slips printed
  markSlipPrintedOnce({orderId, slipType: 'kitchen', orderRevision: 1}, storage);
  markSlipPrintedOnce({orderId, slipType: 'bill', orderRevision: 1}, storage);

  assert.equal(
    isOrderSlipPrinted({
      orderId,
      slipType: 'kitchen',
      orderRevision: 1,
      kitchenPrintCount: 1,
      kitchenPrintedRevision: 1,
      storage,
    }),
    true,
  );
  assert.equal(
    isOrderSlipPrinted({
      orderId,
      slipType: 'bill',
      orderRevision: 1,
      customerPrintCount: 1,
      customerPrintedRevision: 1,
      storage,
    }),
    true,
  );

  // Add new item -> orderRevision increments to 2 -> BOTH Kitchen KOT and Print Bill unlock!
  assert.equal(
    isOrderSlipPrinted({
      orderId,
      slipType: 'kitchen',
      orderRevision: 2,
      kitchenPrintCount: 1,
      kitchenPrintedRevision: 1,
      storage,
    }),
    false,
  );
  assert.equal(
    isOrderSlipPrinted({
      orderId,
      slipType: 'bill',
      orderRevision: 2,
      customerPrintCount: 1,
      customerPrintedRevision: 1,
      storage,
    }),
    false,
  );

  // Even without printedRevision fields, printOnceGuard unlocks rev 2 despite count=1
  assert.equal(
    isOrderSlipPrinted({
      orderId,
      slipType: 'bill',
      orderRevision: 2,
      customerPrintCount: 1,
      storage,
    }),
    false,
  );
});

test('dual-mode App wires optional switcher props consistently and Customer keeps Staff portals', () => {
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const kitchenStart = appSrc.indexOf("if (appMode === 'kitchen')");
  const customerStart = appSrc.indexOf("if (appMode === 'customer')");
  assert.ok(kitchenStart > 0 && customerStart > kitchenStart);

  const staffPortalsBlock = appSrc.slice(kitchenStart, customerStart);
  const adminBlock = appSrc.slice(appSrc.indexOf('<AdminAppShell'));

  // Standalone portal builds must omit switcher/exit props entirely; the
  // unified (dual) build may pass them only behind the ENV_APP_MODE guard,
  // so a standalone Counter/Waiter/Rider/Kitchen/Admin app cannot switch
  // portals or exit to Customer. Every switcher prop occurrence in staff
  // and Admin blocks must carry that guard (no unconditional passing).
  const switcherProps = [
    'onSwitchPortal',
    'onOpenCounterApp',
    'onOpenRiderApp',
    'onOpenAdminPortal',
    'onOpenCustomerMenu',
    'onBackToCustomer',
    'onOpenCustomerStorefront',
    'onOpenPortal',
  ];
  for (const block of [staffPortalsBlock, adminBlock]) {
    for (const line of block.split('\n')) {
      for (const prop of switcherProps) {
        if (line.includes(`${prop}={`)) {
          assert.equal(
            line.includes("ENV_APP_MODE === 'dual' ?") && line.includes(': undefined'),
            true,
            `Standalone staff/Admin portals must omit ${prop}; dual-only guard missing: ${line.trim()}`,
          );
        }
      }
    }
  }
  assert.equal(
    (staffPortalsBlock.match(/ENV_APP_MODE === 'dual' \?/g) || []).length >= 8,
    true,
    'Staff portals keep dual-mode switcher only behind the standalone guard',
  );
  assert.match(staffPortalsBlock, /onSwitchPortal=/);
  assert.match(appSrc, /<AdminAppShell/);

  // Customer website keeps onOpenPortal & Staff portals section
  assert.match(
    appSrc,
    /<CustomerApp[\s\S]{0,160}onOpenPortal=\{\(portal\) => switchMode\(portal\)\}/,
    'CustomerApp must keep onOpenPortal so Staff portals work inside Customer settings',
  );
  const settingsSrc = fs.readFileSync(path.resolve('src/components/CustomerSettingsPanel.tsx'), 'utf8');
  assert.equal(
    settingsSrc.includes('data-testid="customer-staff-portals-section"'),
    true,
    'CustomerSettingsPanel must keep customer-staff-portals-section',
  );
  assert.equal(
    settingsSrc.includes('{(onOpenPortal || onOpenAdminPortal) && ('),
    false,
    'CustomerSettingsPanel must always render customer-staff-portals-section (collapsed by default)',
  );

  // Mobile Back button returns to main Customer website
  assert.equal(
    appSrc.includes('backToCustomerSeeded'),
    true,
    'App.tsx must seed a customer history entry so mobile Back opens Customer website',
  );
  assert.equal(
    appSrc.includes("if (state?.mode === 'customer')"),
    true,
    'popstate handler must honor customer state and not bounce back to lastUsedPortal',
  );
});

test('tables are strictly responsive Grid only (no 3D Hall) with Table Number at top and full add-on print', () => {
  const floorPlanSrc = fs.readFileSync(path.resolve('src/components/tables/TableFloorPlan.tsx'), 'utf8');
  assert.equal(floorPlanSrc.includes('data-testid="table-floor-grid"'), true);
  assert.equal(floorPlanSrc.includes('table-hall-floor-'), false, '3D Hall canvas must be removed');
  assert.equal(floorPlanSrc.includes('3D Hall'), false, '3D Hall toggle must be removed');
  assert.equal(floorPlanSrc.includes('grid-cols-2 sm:grid-cols-3 md:grid-cols-4'), true);

  const tableCardSrc = fs.readFileSync(path.resolve('src/components/tables/RestaurantTable3D.tsx'), 'utf8');
  const gridCardBlock = tableCardSrc.slice(tableCardSrc.indexOf('// Clean Responsive Grid Card'));
  assert.equal(gridCardBlock.includes('Table3DRenderer'), true, 'Grid card must render 3D table & angled chairs model');
  assert.equal(gridCardBlock.includes('{shortCode}'), true, 'Grid card must display Table Number at top');
  assert.equal(gridCardBlock.includes('formatPkr(activeOrder.totalPkr)'), true, 'Grid card must keep live bill total');

  const counterSrc = fs.readFileSync(path.resolve('src/components/CounterApp.tsx'), 'utf8');
  assert.equal(counterSrc.includes('items: updatedItems,'), true, 'Table add-on slip must print full combined items');
  assert.equal(counterSrc.includes('items: addOnLines,'), false, 'Kitchen add-on print must not omit existing items');
  assert.equal(counterSrc.includes('shouldBlockDuplicatePrint'), true);
  assert.equal(counterSrc.includes('setActiveDeskTab'), false);

  const ctxSrc = fs.readFileSync(path.resolve('src/context/AdminDataContext.tsx'), 'utf8');
  assert.equal(ctxSrc.includes('hasCachedCounterSession'), true);
});

test('Counter Takeaway & Delivery land directly in READY and optimistic updates apply instantaneously', async () => {
  const {
    buildOptimisticStagePatch,
    classifyCounterPipelineStage,
    mergeOptimisticCounterOrders,
    resolveCounterInitialOrderStage,
  } = await import('../../src/lib/counterOperations.ts');

  assert.deepEqual(resolveCounterInitialOrderStage('takeaway'), {
    status: 'ready',
    operationalState: 'READY',
  });
  assert.deepEqual(resolveCounterInitialOrderStage('delivery'), {
    status: 'ready',
    operationalState: 'READY',
  });
  assert.deepEqual(resolveCounterInitialOrderStage('dine_in'), {
    status: 'preparing',
    operationalState: 'PREPARING',
  });

  const now = '2026-12-24T12:00:00.000Z';
  const localNew = {
    id: 'ctr_takeaway_1',
    firestoreDocId: 'ctr_takeaway_1',
    orderNumber: 'DS-1001',
    channel: 'counter_app' as const,
    orderType: 'takeaway' as const,
    status: 'ready' as const,
    operationalState: 'READY' as const,
    paymentStatus: 'unpaid' as const,
    paymentMethod: 'Cash' as const,
    paidPkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1500,
    subtotalPkr: 1500,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    items: [],
    createdAt: now,
    updatedAt: now,
  };

  // Appears instantly in Ready bucket even before Firestore snapshot arrives
  const merged1 = mergeOptimisticCounterOrders([], {}, [localNew]);
  assert.equal(merged1.length, 1);
  assert.equal(classifyCounterPipelineStage(merged1[0]), 'ready');

  // Instant move from Ready -> Cash Pending (unpaid takeaway handover)
  const merged2 = mergeOptimisticCounterOrders(
    merged1,
    {ctr_takeaway_1: {status: 'delivered', operationalState: 'DELIVERED_PENDING_HANDOVER', paymentStatus: 'unpaid'}},
    [],
  );
  assert.equal(classifyCounterPipelineStage(merged2[0]), 'cod_unpaid');

  // Instant Ready & Completed patches
  const readyPatch = buildOptimisticStagePatch('READY', now);
  assert.equal(readyPatch.status, 'ready');
  assert.equal(readyPatch.operationalState, 'READY');
  const donePatch = buildOptimisticStagePatch('COMPLETED', now);
  const merged3 = mergeOptimisticCounterOrders(merged2, {ctr_takeaway_1: donePatch}, []);
  assert.equal(classifyCounterPipelineStage(merged3[0]), null);
});

test('Firestore quota circuit-breaker halts secondary listeners and Admin dashboard provides mobile hub', () => {
  const ctxSrc = fs.readFileSync(path.resolve('src/context/AdminDataContext.tsx'), 'utf8');
  assert.equal(ctxSrc.includes('tripQuotaBreaker'), true);
  assert.equal(ctxSrc.includes('quotaExceeded'), true);
  assert.equal(ctxSrc.includes('sqlFetchOrders'), true, 'Orders should sync via Cloud SQL PostgreSQL');
  assert.equal(ctxSrc.includes('sqlFetchPrintJobs'), true, 'Print jobs should sync via Cloud SQL PostgreSQL');
  assert.equal(ctxSrc.includes("query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(100))"), false, 'Orders should no longer burn Firestore listener quota');
  assert.equal(ctxSrc.includes('limit(300)'), false, 'Legacy 300-doc listeners should be reduced to protect daily quota');

  const custSrc = fs.readFileSync(path.resolve('src/components/CustomerApp.tsx'), 'utf8');
  assert.equal(custSrc.includes('sqlFetchPublicOrderTracking'), true);
  const riderSrc = fs.readFileSync(path.resolve('src/components/RiderApp.tsx'), 'utf8');
  assert.equal(riderSrc.includes('sqlFetchRiderAssignments'), true);
  const srvSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.equal(srvSrc.includes("app.get('/api/sql/orders', requireAuth"), true);

  const fbSrc = fs.readFileSync(path.resolve('src/firebase.ts'), 'utf8');
  assert.equal(fbSrc.includes("lower.includes('resource-exhausted')"), true);

  const dashSrc = fs.readFileSync(path.resolve('src/components/DashboardView.tsx'), 'utf8');
  assert.equal(dashSrc.includes('data-testid="admin-mobile-hub"'), true);
  assert.equal(dashSrc.includes('← Back to Admin Home'), true);
});


