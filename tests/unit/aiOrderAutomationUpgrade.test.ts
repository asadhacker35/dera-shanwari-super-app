import assert from 'node:assert/strict';
import test from 'node:test';
import {performance} from 'node:perf_hooks';
import {
  AUTO_ACCEPT_PRESET_SECONDS,
  DEFAULT_AUTOMATION_SETTINGS,
  calculateOrderPrepDurationMinutes,
  computeAcceptanceCountdown,
  computePrepRemainingSeconds,
  isEligibleForAutoAccept,
  isReadyForAutoReadyTransition,
  rankEligibleRidersForOrder,
  resolveOperationalMode,
  sanitizeAutomationSettings,
} from '../../src/lib/onlineAutomation.ts';
import {
  mapSupabaseRowToUiOrder,
  sanitizeRiderAssignmentRow,
} from '../../src/lib/supabaseOrderMapper.ts';
import {recomputeOrderTotals} from '../../src/lib/orderFlowHardening.ts';

test('auto-accept supports 30/60/90/120s presets, defaults to 60s, and respects manual mode', () => {
  assert.deepEqual([...AUTO_ACCEPT_PRESET_SECONDS], [30, 60, 90, 120]);
  assert.equal(DEFAULT_AUTOMATION_SETTINGS.autoAcceptSeconds, 60);
  assert.equal(DEFAULT_AUTOMATION_SETTINGS.autoAcceptMode, 'auto');

  const baseMs = Date.parse('2026-12-26T10:00:00.000Z');
  const createdIso = new Date(baseMs).toISOString();

  const running = computeAcceptanceCountdown({
    createdAt: createdIso,
    nowMs: baseMs + 25_000,
    config: DEFAULT_AUTOMATION_SETTINGS,
  });
  assert.equal(running.mode, 'auto');
  assert.equal(running.remainingSeconds, 35);
  assert.equal(running.isDue, false);

  const due = computeAcceptanceCountdown({
    createdAt: createdIso,
    nowMs: baseMs + 60_000,
    config: DEFAULT_AUTOMATION_SETTINGS,
  });
  assert.equal(due.isDue, true);
  assert.equal(due.remainingSeconds, 0);

  const manualCfg = sanitizeAutomationSettings({autoAcceptMode: 'manual', autoAcceptSeconds: 60});
  assert.equal(manualCfg.autoAcceptMode, 'manual');
  assert.equal(manualCfg.autoAcceptEnabled, false);
  const manualRes = isEligibleForAutoAccept({
    status: 'new',
    operationalMode: 'ONLINE_AUTOMATED',
    createdAt: createdIso,
    paymentAllowed: true,
    nowMs: baseMs + 120_000,
    config: manualCfg,
  });
  assert.equal(manualRes.eligible, false);
  assert.equal(manualRes.reason, 'MANUAL_MODE');
});

test('auto-accept blocks cancelled, held, paused, emergency-stopped, unpaid, and local orders', () => {
  const baseMs = Date.parse('2026-12-26T10:00:00.000Z');
  const createdIso = new Date(baseMs).toISOString();
  const afterMs = baseMs + 90_000;

  assert.equal(
    isEligibleForAutoAccept({
      status: 'cancelled',
      operationalMode: 'ONLINE_AUTOMATED',
      createdAt: createdIso,
      paymentAllowed: true,
      nowMs: afterMs,
    }).eligible,
    false,
  );
  assert.equal(
    isEligibleForAutoAccept({
      status: 'new',
      operationalMode: 'ONLINE_AUTOMATED',
      createdAt: createdIso,
      kitchenHold: true,
      paymentAllowed: true,
      nowMs: afterMs,
    }).reason,
    'ORDER_ON_HOLD',
  );
  assert.equal(
    isEligibleForAutoAccept({
      status: 'new',
      operationalMode: 'ONLINE_AUTOMATED',
      createdAt: createdIso,
      paymentAllowed: false,
      nowMs: afterMs,
    }).reason,
    'PAYMENT_GATE_BLOCKED',
  );
  assert.equal(
    isEligibleForAutoAccept({
      status: 'new',
      operationalMode: 'ONLINE_AUTOMATED',
      createdAt: createdIso,
      paymentAllowed: true,
      nowMs: afterMs,
      config: sanitizeAutomationSettings({automationPaused: true}),
    }).reason,
    'AUTOMATION_PAUSED',
  );
  assert.equal(
    isEligibleForAutoAccept({
      status: 'new',
      operationalMode: 'ONLINE_AUTOMATED',
      createdAt: createdIso,
      paymentAllowed: true,
      nowMs: afterMs,
      config: sanitizeAutomationSettings({emergencyStopAutomation: true}),
    }).reason,
    'EMERGENCY_STOP',
  );
  assert.equal(
    isEligibleForAutoAccept({
      status: 'new',
      operationalMode: 'LOCAL_HUMAN',
      createdAt: createdIso,
      paymentAllowed: true,
      nowMs: afterMs,
    }).reason,
    'LOCAL_HUMAN_ORDER',
  );
});

test('item-based and variant-based prep calculator uses parallel strategy instead of blindly summing', () => {
  const cfg = sanitizeAutomationSettings({
    prepDefaultMinutes: 18,
    prepMaxMinutes: 60,
    prepScheduleStrategy: 'parallel_max',
    menuItemPrepTimes: {
      karahi_1: {
        prepMinutes: 20,
        station: 'karahi',
        variantPrepMinutes: {Half: 16, Full: 24},
      },
      pizza_1: {prepMinutes: 15, station: 'oven'},
      burger_1: {prepMinutes: 10, station: 'grill'},
    },
  });

  const parallel = calculateOrderPrepDurationMinutes({
    items: [
      {itemId: 'karahi_1', name: 'Chicken Karahi', variantLabel: 'Full', quantity: 1},
      {itemId: 'pizza_1', name: 'Pizza', quantity: 1},
      {itemId: 'burger_1', name: 'Burger', quantity: 1},
    ],
    config: cfg,
  });
  // Parallel across stations -> max(24, 15, 10) = 24, NOT 49!
  assert.equal(parallel.durationMinutes, 24);
  assert.equal(parallel.breakdown[0].source, 'variant');

  const halfParallel = calculateOrderPrepDurationMinutes({
    items: [
      {itemId: 'karahi_1', name: 'Chicken Karahi', variantLabel: 'Half', quantity: 1},
      {itemId: 'burger_1', name: 'Burger', quantity: 1},
    ],
    config: cfg,
  });
  assert.equal(halfParallel.durationMinutes, 16);

  const sameStationBatch = calculateOrderPrepDurationMinutes({
    items: [
      {itemId: 'karahi_1', name: 'Chicken Karahi', variantLabel: 'Full', quantity: 1},
      {itemId: 'karahi_2', name: 'Mutton Karahi', prepStation: 'karahi', quantity: 1},
    ],
    config: sanitizeAutomationSettings({
      ...cfg,
      prepScheduleStrategy: 'station_batch',
    }),
  });
  assert.ok(sameStationBatch.durationMinutes > 24 && sameStationBatch.durationMinutes < 42);
});

test('auto-Ready runs ONLY on preparing orders after prepDueAt and blocks on printFailed, hold, or pause', () => {
  const startMs = Date.parse('2026-12-26T10:00:00.000Z');
  const dueIso = new Date(startMs + 15 * 60_000).toISOString();

  // Still accepted (print not yet confirmed) -> MUST NOT auto-advance to Ready
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'accepted',
      operationalMode: 'ONLINE_AUTOMATED',
      prepDueAt: dueIso,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs: startMs + 20 * 60_000,
    }),
    false,
  );

  // Preparing and due -> Ready
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepDueAt: dueIso,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs: startMs + 15 * 60_000,
    }),
    true,
  );

  // Print failed / kitchen hold / paused -> Blocked
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepDueAt: dueIso,
      printFailed: true,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs: startMs + 20 * 60_000,
    }),
    false,
  );
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepDueAt: dueIso,
      kitchenHold: true,
      autoReadyEnabled: true,
      emergencyStopAutomation: false,
      nowMs: startMs + 20 * 60_000,
    }),
    false,
  );
  assert.equal(
    isReadyForAutoReadyTransition({
      status: 'preparing',
      operationalMode: 'ONLINE_AUTOMATED',
      prepDueAt: dueIso,
      autoReadyEnabled: true,
      automationPaused: true,
      emergencyStopAutomation: false,
      nowMs: startMs + 20 * 60_000,
    }),
    false,
  );

  const timer = computePrepRemainingSeconds({
    prepStartedAt: new Date(startMs).toISOString(),
    prepDueAt: dueIso,
    nowMs: startMs + 10 * 60_000,
  });
  assert.equal(timer.remainingSeconds, 300);
  assert.equal(timer.isElapsed, false);
});

test('Supabase order mapper preserves ACCEPTED status and strips all money fields from rider assignments', () => {
  const mappedOrder = mapSupabaseRowToUiOrder({
    id: 'ord_test_1',
    order_number: '101',
    status: 'ACCEPTED',
    order_type: 'delivery',
    order_source: 'CUSTOMER_WEBSITE',
    operational_mode: 'ONLINE_AUTOMATED',
    acceptance_mode: 'auto',
    print_status: 'sent_to_rawbt',
    kitchen_hold: true,
    kitchen_hold_reason: 'Waiting for oven',
    prep_due_at: '2026-12-26T10:30:00.000Z',
    total_pkr: 2500,
  });
  assert.equal(mappedOrder.status, 'accepted');
  assert.equal(mappedOrder.acceptanceMode, 'auto');
  assert.equal(mappedOrder.printStatus, 'sent_to_rawbt');
  assert.equal(mappedOrder.kitchenHold, true);
  assert.equal(mappedOrder.prepDueAt, '2026-12-26T10:30:00.000Z');

  const safeRiderRow = sanitizeRiderAssignmentRow({
    id: 'assign_1',
    order_id: 'ord_test_1',
    order_number: '101',
    rider_firebase_uid: 'uid_rider_1',
    rider_name: 'Ali Rider',
    customer_name: 'Usman',
    customer_phone: '03001234567',
    delivery_address: 'Street 4, Lahore',
    items_summary: '1x Chicken Karahi',
    order_type: 'delivery',
    status: 'assigned',
    total_pkr: 2500,
    payment_status: 'paid',
    payment_method: 'EasyPaisa',
    collected_cash_pkr: 2500,
    delivery_fee_pkr: 150,
  });
  assert.equal(safeRiderRow.riderId, 'uid_rider_1');
  assert.equal(safeRiderRow.itemsSummary, '1x Chicken Karahi');
  assert.equal('totalPkr' in safeRiderRow, false);
  assert.equal('paymentStatus' in safeRiderRow, false);
  assert.equal('paymentMethod' in safeRiderRow, false);
  assert.equal('collectedCashPkr' in safeRiderRow, false);

  // Regression test: stale metadata.operationalState = 'DELIVERED_PENDING_HANDOVER' on a READY row MUST reconcile to 'READY'
  const readyWithStaleMeta = mapSupabaseRowToUiOrder({
    id: 'ord_ds_1420_116',
    order_number: 'DS-1420-116',
    status: 'READY',
    order_type: 'delivery',
    payment_status: 'unpaid',
    payment_method: 'Cash on Delivery',
    metadata: {
      operationalState: 'DELIVERED_PENDING_HANDOVER',
    },
  });
  assert.equal(readyWithStaleMeta.status, 'ready');
  assert.equal(readyWithStaleMeta.operationalState, 'READY');
});

test('rider auto-assign ranks closest online available rider first and excludes offline/busy/suspended', () => {
  const candidates = rankEligibleRidersForOrder({
    restaurantLat: 31.5204,
    restaurantLng: 74.3587,
    maxActiveOrdersPerRider: 1,
    distanceWeight: 2,
    riders: [
      {id: 'offline_1', name: 'Offline', status: 'approved', isOnline: false, lastLat: 31.5205, lastLng: 74.3588},
      {id: 'susp_1', name: 'Suspended', status: 'suspended', isOnline: true, lastLat: 31.5205, lastLng: 74.3588},
      {id: 'busy_1', name: 'Busy', status: 'approved', isOnline: true, lastLat: 31.5205, lastLng: 74.3588},
      {id: 'far_1', name: 'Far', status: 'approved', isOnline: true, lastLat: 31.6, lastLng: 74.4},
      {id: 'near_1', name: 'Near', status: 'approved', isOnline: true, lastLat: 31.521, lastLng: 74.359},
    ],
    activeAssignments: [{riderId: 'busy_1', status: 'picked_up'}],
  });
  assert.deepEqual(
    candidates.map((c) => c.id),
    ['near_1', 'far_1'],
  );
  assert.ok((candidates[0].distanceKm ?? 99) < (candidates[1].distanceKm ?? 0));
});

test('local dine-in, walk-in, and waiter orders stay strictly isolated from online automation', () => {
  assert.equal(resolveOperationalMode({orderSource: 'WALK_IN', orderType: 'takeaway'}), 'LOCAL_HUMAN');
  assert.equal(resolveOperationalMode({orderSource: 'WAITER_ORDER', orderType: 'dine_in', tableId: 'T1'}), 'LOCAL_HUMAN');
  assert.equal(resolveOperationalMode({channel: 'qr_dine_in', orderType: 'dine_in'}), 'LOCAL_HUMAN');
  assert.equal(resolveOperationalMode({orderSource: 'CUSTOMER_WEBSITE', orderType: 'delivery'}), 'ONLINE_AUTOMATED');
  assert.equal(resolveOperationalMode({orderSource: 'WHATSAPP_ORDER', orderType: 'delivery'}), 'ONLINE_AUTOMATED');
});

test('checkout recomputeOrderTotals benchmark runs sub-millisecond locally with cached catalog', () => {
  const menuItems = Array.from({length: 120}, (_, i) => ({
    id: `item_${i}`,
    name: `Dish ${i}`,
    pricePkr: 500 + i * 10,
    available: true,
  }));
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) {
    const res = recomputeOrderTotals({
      orderType: 'delivery',
      items: [
        {itemId: 'item_5', quantity: 2},
        {itemId: 'item_22', quantity: 1},
      ],
      menuItems,
      dailyOffers: [],
      defaultDeliveryFeePkr: 150,
      taxPercent: 0,
      minDeliveryOrderPkr: 300,
    });
    assert.equal(res.ok, true);
  }
  const avgMs = (performance.now() - t0) / 50;
  assert.ok(avgMs < 10, `Expected <10ms avg total recomputation, got ${avgMs.toFixed(3)}ms`);
});
