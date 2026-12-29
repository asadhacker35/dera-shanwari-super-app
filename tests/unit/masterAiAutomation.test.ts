import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  buildCustomerEightStageTracker,
  computePrepRemainingSeconds,
  deriveAutomationPipelineState,
  evaluatePaymentGateForAutomation,
  isReadyForAutoReadyTransition,
  normalizeCanonicalOrderSource,
  rankEligibleRidersForOrder,
  resolveOperationalMode,
  resolveOrderPrepTargetMinutes,
  sanitizeAutomationSettings,
} from '../../src/lib/onlineAutomation';
import type { RiderAssignment, RiderRecord } from '../../src/types';

test('Part 2: Strict dual-mode isolation keeps all local dine-in, waiter, walk-in, and table orders OUT of online automation', () => {
  // Online channels -> ONLINE_AUTOMATED
  assert.equal(
    resolveOperationalMode({ orderSource: 'CUSTOMER_WEBSITE', orderType: 'delivery' }),
    'ONLINE_AUTOMATED',
  );
  assert.equal(
    resolveOperationalMode({ orderSource: 'CUSTOMER_AI_CHATBOT', orderType: 'delivery' }),
    'ONLINE_AUTOMATED',
  );
  assert.equal(
    resolveOperationalMode({ orderSource: 'ONLINE_TAKEAWAY', orderType: 'takeaway' }),
    'ONLINE_AUTOMATED',
  );
  assert.equal(
    resolveOperationalMode({ orderSource: 'WHATSAPP_ORDER', orderType: 'delivery' }),
    'ONLINE_AUTOMATED',
  );
  assert.equal(
    resolveOperationalMode({ channel: 'customer_web', orderType: 'delivery' }),
    'ONLINE_AUTOMATED',
  );

  // Local human channels -> LOCAL_HUMAN (even if explicitMode tries to say otherwise when table/dine_in)
  assert.equal(
    resolveOperationalMode({ orderSource: 'WALK_IN', orderType: 'takeaway' }),
    'LOCAL_HUMAN',
  );
  assert.equal(
    resolveOperationalMode({ orderSource: 'DINE_IN', orderType: 'dine_in' }),
    'LOCAL_HUMAN',
  );
  assert.equal(
    resolveOperationalMode({ orderSource: 'WAITER_ORDER', orderType: 'dine_in' }),
    'LOCAL_HUMAN',
  );
  assert.equal(
    resolveOperationalMode({ channel: 'counter_pos', orderType: 'takeaway' }),
    'LOCAL_HUMAN',
  );
  assert.equal(
    resolveOperationalMode({ channel: 'waiter_app', orderType: 'dine_in' }),
    'LOCAL_HUMAN',
  );
  assert.equal(
    resolveOperationalMode({
      orderSource: 'CUSTOMER_WEBSITE',
      operationalMode: 'ONLINE_AUTOMATED',
      orderType: 'dine_in',
      tableId: 'table_5',
    }),
    'LOCAL_HUMAN',
    'Table-bound QR dine-in must NEVER enter online delivery automation',
  );

  assert.equal(normalizeCanonicalOrderSource('customer_web', 'delivery'), 'CUSTOMER_WEBSITE');
  assert.equal(normalizeCanonicalOrderSource('customer_web', 'takeaway'), 'ONLINE_TAKEAWAY');
  assert.equal(normalizeCanonicalOrderSource('counter_pos', 'takeaway'), 'WALK_IN');
  assert.equal(normalizeCanonicalOrderSource('waiter_app', 'dine_in'), 'WAITER_ORDER');
});

test('Part 5 & 11: Payment verification gate blocks unverified digital wallets and handles rejected/COD verification toggles', () => {
  const unverifiedDigital = evaluatePaymentGateForAutomation(
    { paymentMethod: 'EasyPaisa', paymentStatus: 'unpaid', paymentVerificationStatus: 'pending_verification' },
    DEFAULT_AUTOMATION_SETTINGS,
  );
  assert.equal(unverifiedDigital.allowedToAutoAccept, false);
  assert.equal(unverifiedDigital.exceptionType, undefined);

  const rejectedDigital = evaluatePaymentGateForAutomation(
    { paymentMethod: 'JazzCash', paymentStatus: 'unpaid', paymentVerificationStatus: 'rejected' },
    DEFAULT_AUTOMATION_SETTINGS,
  );
  assert.equal(rejectedDigital.allowedToAutoAccept, false);
  assert.equal(rejectedDigital.exceptionType, 'PAYMENT_VERIFICATION_FAILED');

  const verifiedDigital = evaluatePaymentGateForAutomation(
    { paymentMethod: 'Bank Transfer', paymentStatus: 'paid', paymentVerificationStatus: 'verified' },
    DEFAULT_AUTOMATION_SETTINGS,
  );
  assert.equal(verifiedDigital.allowedToAutoAccept, true);

  const standardCod = evaluatePaymentGateForAutomation(
    { paymentMethod: 'Cash on Delivery', paymentStatus: 'unpaid' },
    { ...DEFAULT_AUTOMATION_SETTINGS, requireCodVerification: false },
  );
  assert.equal(standardCod.allowedToAutoAccept, true);

  const strictCodPending = evaluatePaymentGateForAutomation(
    { paymentMethod: 'Cash on Delivery', paymentStatus: 'unpaid', paymentVerificationStatus: 'unverified' },
    { ...DEFAULT_AUTOMATION_SETTINGS, requireCodVerification: true },
  );
  assert.equal(strictCodPending.allowedToAutoAccept, false);
});

test('Part 6 & 11: Prep timer & auto-ready transition block on print failures, exceptions, emergency stop, or local orders', () => {
  const nowMs = Date.parse('2026-12-25T12:25:00.000Z');
  const started25MinAgo = '2026-12-25T12:00:00.000Z';

  // Default prep 20 minute hai (DEFAULT_AUTOMATION_SETTINGS.prepDefaultMinutes
  // aur CustomerApp settings dono 20), 15 sirf prepMinMinutes hai. Aik item
  // par default, 4 quantity par batch extra +2 minute, kul 22.
  assert.equal(DEFAULT_AUTOMATION_SETTINGS.prepDefaultMinutes, 20);
  assert.equal(
    resolveOrderPrepTargetMinutes({ items: [{ quantity: 1 }] }, DEFAULT_AUTOMATION_SETTINGS),
    20,
  );
  assert.equal(
    resolveOrderPrepTargetMinutes({ items: [{ quantity: 4 }] }, DEFAULT_AUTOMATION_SETTINGS),
    22,
  );
  assert.equal(
    resolveOrderPrepTargetMinutes(
      { prepTargetMinutes: 20, prepExtendedMinutes: 10 },
      DEFAULT_AUTOMATION_SETTINGS,
    ),
    30,
  );

  const timer = computePrepRemainingSeconds({
    prepStartedAt: started25MinAgo,
    prepTargetMinutes: 20,
    prepExtendedMinutes: 0,
    nowMs,
  });
  assert.equal(timer.elapsedSeconds, 1500);
  assert.equal(timer.remainingSeconds, 0);
  assert.equal(timer.isElapsed, true);

  // Ready when elapsed & healthy online order
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepStartedAt: started25MinAgo,
      prepTargetMinutes: 20,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs,
    }),
    true,
  );

  // Blocked by print failure
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepStartedAt: started25MinAgo,
      prepTargetMinutes: 20,
      printFailed: true,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs,
    }),
    false,
  );

  // Blocked by +10m extension
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepStartedAt: started25MinAgo,
      prepTargetMinutes: 20,
      prepExtendedMinutes: 10,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs,
    }),
    false,
  );

  // Blocked by emergency stop & local human mode
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepStartedAt: started25MinAgo,
      prepTargetMinutes: 20,
      autoReadyEnabled: true,
      emergencyStopAutomation: true,
      nowMs,
    }),
    false,
  );
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'LOCAL_HUMAN',
      prepStartedAt: started25MinAgo,
      prepTargetMinutes: 20,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs,
    }),
    false,
  );
});

test('Part 7: Rider ranking enforces approval, online status, active load cap, and round-robin + distance priority', () => {
  const riders: Array<Partial<RiderRecord> & { id: string; lastAssignedAt?: string; deliveryZones?: string[] }> = [
    {
      id: 'rider_unapproved',
      name: 'Unapproved',
      status: 'pending',
      isOnline: true,
      totalDeliveries: 0,
    },
    {
      id: 'rider_offline',
      name: 'Offline',
      status: 'approved',
      isOnline: false,
      totalDeliveries: 0,
    },
    {
      id: 'rider_busy',
      name: 'Busy',
      status: 'approved',
      isOnline: true,
      totalDeliveries: 1,
      lastLat: 31.5205,
      lastLng: 74.3588,
    },
    {
      id: 'rider_recent',
      name: 'Recent',
      status: 'approved',
      isOnline: true,
      totalDeliveries: 10,
      lastAssignedAt: '2026-12-25T11:55:00.000Z',
      lastLat: 31.5206,
      lastLng: 74.3589,
    },
    {
      id: 'rider_fair_oldest',
      name: 'Fair Oldest',
      status: 'approved',
      isOnline: true,
      totalDeliveries: 5,
      lastAssignedAt: '2026-12-25T10:00:00.000Z',
      lastLat: 31.5300,
      lastLng: 74.3650,
    },
  ];

  const activeAssignments: Array<Partial<RiderAssignment>> = [
    { id: 'asg_1', riderId: 'rider_busy', orderId: 'ord_1', status: 'picked_up' },
  ];

  const ranked = rankEligibleRidersForOrder({
    riders,
    activeAssignments,
    restaurantLat: 31.5204,
    restaurantLng: 74.3587,
    maxActiveOrdersPerRider: 1,
  });

  assert.deepEqual(
    ranked.map((r) => r.id),
    ['rider_fair_oldest', 'rider_recent'],
  );

  // If maxActiveOrdersPerRider is 2, idle riders (0 active) still rank ahead of rider_busy (1 active)
  const rankedMax2 = rankEligibleRidersForOrder({
    riders,
    activeAssignments,
    restaurantLat: 31.5204,
    restaurantLng: 74.3587,
    maxActiveOrdersPerRider: 2,
  });
  assert.deepEqual(
    rankedMax2.map((r) => r.id),
    ['rider_fair_oldest', 'rider_recent', 'rider_busy'],
  );

  // None eligible case
  const none = rankEligibleRidersForOrder({
    riders: [riders[0], riders[1]],
    activeAssignments,
    maxActiveOrdersPerRider: 1,
  });
  assert.equal(none.length, 0);
});

test('Part 8 & 13: Customer 8-stage tracker, settings sanitization, and pipeline state derivation', () => {
  const steps = buildCustomerEightStageTracker({
    status: 'dispatched',
    paymentMethod: 'EasyPaisa',
    paymentStatus: 'paid',
    paymentVerificationStatus: 'verified',
    riderId: 'rider_1',
    autoAcceptedAt: '2026-12-25T12:01:00.000Z',
  });
  assert.equal(steps.length, 8);
  assert.equal(steps[1].label, 'Payment OK');
  assert.equal(steps[5].completed, true); // Rider Set
  assert.equal(steps[6].completed, true); // On Way (supports dispatched alias)
  assert.equal(steps[7].completed, false); // Delivered

  const safeCfg = sanitizeAutomationSettings({
    prep_min_minutes: 1, // clamped to >= 5
    prep_default_minutes: 25,
    prep_max_minutes: 500, // clamped to <= 180
    rider_max_active_orders: 99, // clamped to <= 5
    emergency_stop_automation: true,
  });
  assert.equal(safeCfg.prepMinMinutes, 5);
  assert.equal(safeCfg.prepMaxMinutes, 180);
  assert.equal(safeCfg.riderMaxActiveOrders, 5);
  assert.equal(safeCfg.emergencyStopAutomation, true);

  assert.equal(
    deriveAutomationPipelineState({
      orderSource: 'DINE_IN',
      orderType: 'dine_in',
      status: 'preparing',
    }),
    'LOCAL_MANUAL',
  );
  assert.equal(
    deriveAutomationPipelineState({
      orderSource: 'CUSTOMER_AI_CHATBOT',
      orderType: 'delivery',
      status: 'preparing',
      automationException: 'PREP_DELAYED',
    }),
    'PREP_DELAYED',
  );
});

test('Part 2, 5, 7 & 13: Portal role isolation & architecture wiring contract check', () => {
  const root = process.cwd();
  const waiterSrc = fs.readFileSync(path.join(root, 'src/components/WaiterApp.tsx'), 'utf8');
  assert.ok(waiterSrc.includes("orderSource: 'WAITER_ORDER'"));
  assert.ok(waiterSrc.includes("operationalMode: 'LOCAL_HUMAN'"));
  assert.ok(!waiterSrc.includes('freeTableOnlyTx'), 'Waiter must never call freeTableOnlyTx');
  assert.ok(!waiterSrc.includes('settleAndFreeTableTx'), 'Waiter must never call settleAndFreeTableTx');

  const riderSrc = fs.readFileSync(path.join(root, 'src/components/RiderApp.tsx'), 'utf8');
  assert.ok(riderSrc.includes('/api/automation/riders/heartbeat'));
  assert.ok(!riderSrc.includes('totalPkr'), 'Rider JSX/logic must not display order monetary totals');
  assert.ok(!riderSrc.includes('subtotalPkr'), 'Rider JSX/logic must not display order subtotals');

  const counterSrc = fs.readFileSync(path.join(root, 'src/components/CounterApp.tsx'), 'utf8');
  assert.ok(counterSrc.includes('/api/automation/orders/'));
  assert.ok(counterSrc.includes('report_print_result'));
  assert.ok(counterSrc.includes("operationalMode: 'LOCAL_HUMAN'"));

  const adminMonSrc = fs.readFileSync(path.join(root, 'src/components/OperationsMonitoringView.tsx'), 'utf8');
  assert.ok(adminMonSrc.includes('Emergency Stop'));
  assert.ok(adminMonSrc.includes('Online Automation Control Center'));
  assert.ok(adminMonSrc.includes('Mode 2 · LOCAL_HUMAN'));
});
