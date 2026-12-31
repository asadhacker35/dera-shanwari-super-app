import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEMO_STORAGE_KEY,
  buildDemoReceiptPreviewText,
  computeDemoOrderTotals,
  createInitialDemoState,
  demoAssignRider,
  demoCollectPayment,
  demoConfirmRiderCodHandover,
  demoCreateOrder,
  demoLogSimulatedContact,
  demoRiderCollectCod,
  demoSettleAndReleaseTable,
  demoSyncOfflineWaiterQueue,
  demoToggleRiderOnline,
  demoToggleStaffPermission,
  demoToggleStaffStatus,
  demoUpdateOrderStatus,
} from '../../src/lib/demoStore.ts';

test('demo initial state uses strictly isolated fictional data', () => {
  const state = createInitialDemoState();
  assert.equal(DEMO_STORAGE_KEY, 'dera_shanwari_isolated_demo_v1');
  assert.ok(state.orders.length >= 7);
  assert.ok(state.tables.length >= 8);
  assert.ok(state.riders.length >= 3);
  assert.ok(state.menu.length >= 10);

  for (const order of state.orders) {
    assert.equal(order.isDemo, true);
    assert.match(order.orderNumber, /^DEMO-\d+$/);
    assert.match(order.customerName, /\(Demo\)/);
    assert.match(order.customerPhone, /^0300-0000/);
  }
  for (const staff of state.staff) {
    assert.match(staff.email, /@example\.test$/);
  }
});

test('connected 10-step Waiter -> Counter -> Rider -> Admin workflow', () => {
  let state = createInitialDemoState();

  // 1. Waiter creates a dine-in order on free Table T1
  const created = demoCreateOrder(state, {
    portal: 'waiter',
    channel: 'waiter_app',
    orderType: 'dine_in',
    tableId: 'demo-tbl-1',
    guestCount: 3,
    waiterName: 'Sajid Floor Waiter (Demo)',
    items: [
      {
        itemId: 'demo-item-2',
        name: 'Chicken Shanwari Karahi (Half)',
        category: 'Pakistani Food',
        unitPricePkr: 1350,
        quantity: 1,
      },
      {
        itemId: 'demo-item-7',
        name: 'Roghni Naan',
        category: 'Tandoor',
        unitPricePkr: 70,
        quantity: 4,
      },
    ],
    notes: 'Extra ginger on karahi',
  });

  assert.equal(created.queuedOffline, false);
  assert.ok(created.createdOrder);
  const waiterOrderId = created.createdOrder.id;
  assert.equal(created.createdOrder.orderNumber, 'DEMO-1008');
  assert.equal(created.createdOrder.totalPkr, 1630);
  state = created.state;

  // Table T1 immediately becomes occupied in Counter & Admin
  const tbl1 = state.tables.find((t) => t.id === 'demo-tbl-1');
  assert.equal(tbl1?.status, 'occupied');
  assert.equal(tbl1?.activeOrderId, waiterOrderId);

  // Waiter CANNOT release the table by trying to mark completed
  const attemptedByWaiter = demoUpdateOrderStatus(state, waiterOrderId, 'completed', 'waiter');
  assert.equal(
    attemptedByWaiter.tables.find((t) => t.id === 'demo-tbl-1')?.status,
    'occupied',
    'Waiter portal must not release occupied tables',
  );

  // 2. Counter accepts order -> Preparing -> Ready
  state = demoUpdateOrderStatus(state, waiterOrderId, 'preparing', 'counter');
  assert.equal(state.orders.find((o) => o.id === waiterOrderId)?.status, 'preparing');

  state = demoUpdateOrderStatus(state, waiterOrderId, 'ready', 'counter');
  assert.equal(state.orders.find((o) => o.id === waiterOrderId)?.status, 'ready');

  // 3. Counter settles and frees Table T1
  state = demoSettleAndReleaseTable(state, 'demo-tbl-1', 'Cash', 'counter');
  assert.equal(state.tables.find((t) => t.id === 'demo-tbl-1')?.status, 'free');
  const settledOrder = state.orders.find((o) => o.id === waiterOrderId);
  assert.equal(settledOrder?.status, 'completed');
  assert.equal(settledOrder?.paymentStatus, 'paid');
  assert.equal(settledOrder?.paidPkr, 1630);

  // 4. Connected Delivery + Rider + COD Handover flow on DEMO-1001
  state = demoUpdateOrderStatus(state, 'demo-ord-1001', 'preparing', 'counter');
  state = demoUpdateOrderStatus(state, 'demo-ord-1001', 'ready', 'counter');
  state = demoAssignRider(state, 'demo-ord-1001', 'demo-rider-2', 'counter');

  let deliveryOrder = state.orders.find((o) => o.id === 'demo-ord-1001')!;
  assert.equal(deliveryOrder.riderId, 'demo-rider-2');
  assert.equal(deliveryOrder.riderAccepted, false);
  assert.equal(deliveryOrder.codStatus, 'pending_collection');

  // Rider starts delivery (dispatched)
  state = demoUpdateOrderStatus(state, 'demo-ord-1001', 'dispatched', 'rider');
  deliveryOrder = state.orders.find((o) => o.id === 'demo-ord-1001')!;
  assert.equal(deliveryOrder.status, 'dispatched');
  assert.equal(deliveryOrder.riderAccepted, true);

  // Rider logs simulated WhatsApp contact (no external trigger)
  state = demoLogSimulatedContact(state, 'DEMO-1001', 'whatsapp');
  assert.match(state.activityLog[0].summary, /no external message sent/i);

  // Rider marks delivered and collects COD cash
  state = demoUpdateOrderStatus(state, 'demo-ord-1001', 'delivered', 'rider');
  state = demoRiderCollectCod(state, 'demo-ord-1001', 2260);
  deliveryOrder = state.orders.find((o) => o.id === 'demo-ord-1001')!;
  assert.equal(deliveryOrder.status, 'delivered');
  assert.equal(deliveryOrder.codStatus, 'collected_by_rider');
  assert.equal(deliveryOrder.codCollectedPkr, 2260);

  // Counter confirms full COD handover -> Completed & Paid -> Reflected in Admin
  state = demoConfirmRiderCodHandover(state, 'demo-ord-1001', 2260);
  deliveryOrder = state.orders.find((o) => o.id === 'demo-ord-1001')!;
  assert.equal(deliveryOrder.status, 'completed');
  assert.equal(deliveryOrder.paymentStatus, 'paid');
  assert.equal(deliveryOrder.codStatus, 'handed_to_counter');
  assert.equal(deliveryOrder.codDiscrepancyPkr, 0);
});

test('waiter offline simulation queues orders locally and syncs to Counter/Admin', () => {
  let state = createInitialDemoState();
  state = {...state, waiterSimulatedOffline: true};

  const res = demoCreateOrder(state, {
    portal: 'waiter',
    channel: 'waiter_app',
    orderType: 'dine_in',
    tableId: 'demo-tbl-3',
    guestCount: 4,
    waiterName: 'Adeel Waiter (Demo)',
    items: [
      {
        itemId: 'demo-item-5',
        name: 'Beef Seekh Kabab (4 pcs)',
        category: 'BBQ',
        unitPricePkr: 720,
        quantity: 2,
      },
    ],
  });

  assert.equal(res.queuedOffline, true);
  assert.equal(res.createdOrder, null);
  assert.equal(res.state.offlineWaiterQueue.length, 1);

  const synced = demoSyncOfflineWaiterQueue(res.state);
  assert.equal(synced.syncedCount, 1);
  assert.equal(synced.state.waiterSimulatedOffline, false);
  assert.equal(synced.state.offlineWaiterQueue.length, 0);
  assert.equal(synced.state.tables.find((t) => t.id === 'demo-tbl-3')?.status, 'occupied');
  assert.equal(synced.state.orders[0].orderNumber, 'DEMO-1008');
  assert.equal(synced.state.orders[0].totalPkr, 1440);
});

test('COD discrepancy detection, partial payments, and order total calculations', () => {
  const totals = computeDemoOrderTotals(
    [
      {itemId: 'a', name: 'Item A', category: 'BBQ', unitPricePkr: 500, quantity: 2},
      {itemId: 'b', name: 'Item B', category: 'Tandoor', unitPricePkr: 100, quantity: 3},
    ],
    'delivery',
    200,
  );
  assert.equal(totals.subtotalPkr, 1300);
  assert.equal(totals.deliveryFeePkr, 150);
  assert.equal(totals.discountPkr, 200);
  assert.equal(totals.totalPkr, 1250);

  // Short COD handover triggers discrepancy & disputed status
  let state = createInitialDemoState();
  state = demoConfirmRiderCodHandover(state, 'demo-ord-1005', 1500); // expected 1800
  const disputed = state.orders.find((o) => o.id === 'demo-ord-1005')!;
  assert.equal(disputed.codStatus, 'disputed');
  assert.equal(disputed.codDiscrepancyPkr, 300);
  assert.equal(disputed.paymentStatus, 'partial');
  assert.equal(disputed.paidPkr, 1500);

  // Partial payment followed by final balance collection
  state = demoCollectPayment(state, {
    orderId: 'demo-ord-1005',
    amountPkr: 300,
    method: 'JazzCash',
    actorPortal: 'counter',
  });
  const fullyPaid = state.orders.find((o) => o.id === 'demo-ord-1005')!;
  assert.equal(fullyPaid.paymentStatus, 'paid');
  assert.equal(fullyPaid.paidPkr, 1800);
  assert.equal(fullyPaid.codStatus, 'handed_to_counter');
});

test('staff permissions, rider availability toggle, and safe demo receipt preview', () => {
  let state = createInitialDemoState();

  // Owner cannot be suspended or stripped of permissions
  const ownerAfterToggle = demoToggleStaffStatus(state, 'demo-staff-1');
  assert.equal(ownerAfterToggle.staff.find((s) => s.id === 'demo-staff-1')?.status, 'active');

  // Counter staff can be suspended and have permissions toggled
  state = demoToggleStaffStatus(state, 'demo-staff-2');
  assert.equal(state.staff.find((s) => s.id === 'demo-staff-2')?.status, 'suspended');

  state = demoToggleStaffPermission(state, 'demo-staff-2', 'releaseTables');
  assert.equal(
    state.staff.find((s) => s.id === 'demo-staff-2')?.permissions.releaseTables,
    false,
  );

  // Rider availability toggles cleanly
  const wasOnline = state.riders.find((r) => r.id === 'demo-rider-1')!.isOnline;
  state = demoToggleRiderOnline(state, 'demo-rider-1');
  assert.equal(state.riders.find((r) => r.id === 'demo-rider-1')!.isOnline, !wasOnline);

  // Receipt preview text clearly states DEMO / NO PRINTER SENT
  const customerBill = buildDemoReceiptPreviewText(state.orders[0], 'customer');
  assert.match(customerBill, /DEMO PREVIEW ONLY — NO PRINTER SENT/);
  assert.match(customerBill, /DEMO-1001/);

  const kitchenTicket = buildDemoReceiptPreviewText(state.orders[0], 'kitchen');
  assert.match(kitchenTicket, /KITCHEN TICKET \(DEMO\)/);
  assert.match(kitchenTicket, /NO RAWBT/);
});
