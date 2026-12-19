import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildTableTransferPayloads,
  getAvailableTransferTargets,
  validateTableTransfer,
} from '../../src/lib/tableTransfer';
import type {DiningTable, OrderRecord} from '../../src/types';

function makeTable(id: string, number: string, status: DiningTable['status'], floorName = 'Hall', activeOrderId = ''): DiningTable {
  return {
    id,
    floorId: floorName === 'Hall' ? 'hall' : 'second_floor',
    floorName,
    number,
    shape: 'square',
    seats: 4,
    status,
    activeOrderId,
  };
}

function makeDineInOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_t1',
    firestoreDocId: 'ord_t1',
    orderNumber: 'DS-1001',
    channel: 'waiter_app',
    orderType: 'dine_in',
    status: 'preparing',
    tableId: 'table_1',
    tableLabel: 'Table 1',
    guestCount: 4,
    serverName: 'Ali',
    items: [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Chicken Karahi',
        unitPricePkr: 1800,
        quantity: 1,
        lineTotalPkr: 1800,
      },
    ],
    subtotalPkr: 1800,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1800,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    orderRevision: 2,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    ...overrides,
  };
}

test('getAvailableTransferTargets excludes source table, occupied tables, and tables with active bills', () => {
  const t1 = makeTable('table_1', '1', 'occupied', 'Hall', 'ord_t1');
  const t2 = makeTable('table_2', '2', 'free', 'Hall');
  const t3 = makeTable('table_3', '3', 'occupied', 'Hall', 'ord_t3');
  const t4 = makeTable('table_4', '4', 'free', '2nd Floor'); // actually has live order even though table status says free
  const t10 = makeTable('table_10', '10', 'free', 'Hall');

  const orders: OrderRecord[] = [
    makeDineInOrder({id: 'ord_t1', tableId: 'table_1', tableLabel: 'Table 1'}),
    makeDineInOrder({id: 'ord_t3', tableId: 'table_3', tableLabel: 'Table 3'}),
    makeDineInOrder({id: 'ord_t4', tableId: 'table_4', tableLabel: 'Table 4'}),
  ];

  const targets = getAvailableTransferTargets([t1, t10, t3, t4, t2], orders, t1);
  assert.deepEqual(
    targets.map((t) => t.id),
    ['table_2', 'table_10'],
  );
});

test('validateTableTransfer blocks invalid transfers and permits active unpaid dine-in move to free table', () => {
  const t1 = makeTable('table_1', '1', 'occupied', 'Hall', 'ord_t1');
  const t2 = makeTable('table_2', '2', 'free', 'Hall');
  const t3 = makeTable('table_3', '3', 'occupied', 'Hall', 'ord_t3');
  const order = makeDineInOrder();

  assert.equal(validateTableTransfer({order, sourceTable: t1, targetTable: t2, orders: [order]}).allowed, true);
  assert.equal(validateTableTransfer({order: null, sourceTable: t1, targetTable: t2, orders: [order]}).allowed, false);
  assert.equal(validateTableTransfer({order: makeDineInOrder({orderType: 'delivery'}), sourceTable: t1, targetTable: t2, orders: [order]}).allowed, false);
  assert.equal(validateTableTransfer({order: makeDineInOrder({status: 'completed'}), sourceTable: t1, targetTable: t2, orders: [order]}).allowed, false);
  assert.equal(validateTableTransfer({order: makeDineInOrder({status: 'cancelled'}), sourceTable: t1, targetTable: t2, orders: [order]}).allowed, false);
  assert.equal(validateTableTransfer({order: makeDineInOrder({paymentStatus: 'paid'}), sourceTable: t1, targetTable: t2, orders: [order]}).allowed, false);
  assert.equal(validateTableTransfer({order, sourceTable: t1, targetTable: t1, orders: [order]}).allowed, false);
  assert.equal(validateTableTransfer({order, sourceTable: t1, targetTable: t3, orders: [order]}).allowed, false);
});

test('buildTableTransferPayloads generates synchronized order, source table, target table, tracking, and event updates', () => {
  const t1 = makeTable('table_1', '1', 'occupied', 'Hall', 'ord_t1');
  const t5 = makeTable('table_5', '5', 'free', '2nd Floor');
  const order = makeDineInOrder({notes: '[Spice: Medium]'});
  const nowIso = '2026-12-19T12:00:00.000Z';

  const payloads = buildTableTransferPayloads({
    order,
    orderDocId: 'ord_t1',
    sourceTable: t1,
    targetTable: t5,
    actorEmail: 'Waiter@Example.com ',
    actorName: 'Bilal',
    note: 'Family moved upstairs',
    nowIso,
    guestCount: 6,
  });

  assert.equal(payloads.orderPatch.tableId, 'table_5');
  assert.equal(payloads.orderPatch.tableLabel, 'Table 5');
  assert.equal(payloads.orderPatch.guestCount, 6);
  assert.equal(payloads.orderPatch.orderRevision, 3);
  assert.equal(payloads.orderPatch.lastTableTransferFrom, 'Table 1');
  assert.equal(payloads.orderPatch.lastTableTransferTo, 'Table 5');
  assert.equal(payloads.orderPatch.lastTableTransferAt, nowIso);
  assert.equal(payloads.orderPatch.lastTableTransferBy, 'waiter@example.com');
  assert.match(payloads.orderPatch.notes || '', /\[Moved Table 1 -> Table 5: Family moved upstairs\]/);

  assert.equal(payloads.targetTableDoc.status, 'occupied');
  assert.equal(payloads.targetTableDoc.activeOrderId, 'ord_t1');
  assert.equal(payloads.targetTableDoc.guestCount, 6);

  assert.equal(payloads.sourceTablePatch.status, 'free');
  assert.equal(payloads.sourceTablePatch.activeOrderId, '');
  assert.equal(payloads.sourceTablePatch.guestCount, 0);

  assert.equal(payloads.trackingPatch.tableId, 'table_5');
  assert.equal(payloads.trackingPatch.tableLabel, 'Table 5');
  assert.equal(payloads.eventDoc.action, 'waiter_table_transferred');
  assert.equal(payloads.eventDoc.actorEmail, 'waiter@example.com');
});

test('Security & Rules regressions: Bank Transfer, Counter 4-branch affectedKeys().hasOnly(), atomic Waiter table transfer, decoupled tracking, and no hardcoded 1755 PIN', () => {
  const rootRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const dbRules = fs.readFileSync(path.resolve(process.cwd(), 'database/firestore.rules'), 'utf8');
  assert.equal(rootRules, dbRules, 'firestore.rules and database/firestore.rules must stay in sync');

  // Bank Transfer allowed for customer web orders
  assert.match(
    rootRules,
    /data\.paymentMethod in \['Cash on Delivery', 'EasyPaisa', 'JazzCash', 'Bank Transfer', 'Cash'\]/,
  );

  // Explicit Counter staff affectedKeys().hasOnly() boundaries on orders
  assert.match(rootRules, /1\) Normal Counter order operations/);
  assert.match(rootRules, /2\) Counter payment collection/);
  assert.match(rootRules, /3\) Counter rider assignment/);
  assert.match(rootRules, /4\) Counter COD handover confirmation/);
  assert.match(rootRules, /incoming\(\)\.get\('refundedPkr', 0\) == existing\(\)\.get\('refundedPkr', 0\)/);
  assert.match(rootRules, /incoming\(\)\.get\('paymentVerifiedBy', ''\) == existing\(\)\.get\('paymentVerifiedBy', ''\)/);

  // Atomic Waiter table transfer source release requires getAfter validation
  assert.match(rootRules, /Atomic table transfer: Waiter may free source table ONLY when moving its active dine-in order/);
  assert.match(rootRules, /getAfter\(\/databases\/\$\(database\)\/documents\/orders\/\$\(existing\(\)\.activeOrderId\)\)\.data\.get\('tableId', ''\) != tableId/);

  // CustomerApp decouples publicOrderTracking writes and supports orders/{id} fallback listener
  const customerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CustomerApp.tsx'), 'utf8');
  assert.match(customerSrc, /PENDING_TRACKING_QUEUE_KEY/);
  assert.match(customerSrc, /attachFallbackOrderListener/);
  assert.match(customerSrc, /enqueuePendingTrackingDoc\(trackingDoc\)/);

  // No hardcoded 1755 default PIN in active source files
  for (const rel of [
    'src/components/DeleteOrderPinModal.tsx',
    'src/components/OrdersView.tsx',
    'src/components/SettingsView.tsx',
    'src/context/AdminDataContext.tsx',
    'src/types.ts',
  ]) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(src, /1755/, `${rel} must not contain hardcoded fallback PIN 1755`);
  }

  // WaiterApp exposes Transfer Table UI & atomic transaction
  const waiterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/WaiterApp.tsx'), 'utf8');
  assert.match(waiterSrc, /Transfer Table/);
  assert.match(waiterSrc, /handleConfirmTransferTable/);
  assert.match(waiterSrc, /waiter-transfer-modal-title/);
});
