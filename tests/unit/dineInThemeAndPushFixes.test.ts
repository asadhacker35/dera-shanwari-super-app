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
import {canPerformTableAction, resolveCounterStaffRecord, resolveTableState} from '../../src/lib/tableOperations';
import {getOccupiedTablesForBumpStrip, isTableCurrentlyOccupied} from '../../src/lib/counterOperations';
import {isRecordActive, resolveEffectivePermissions} from '../../src/lib/staffRoles';
import type {AuthorizedStaffEmail, DiningTable, OrderRecord} from '../../src/types';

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
  // Naya hukum 27 Dec: Waiter View Bill / customer receipt band, bill sirf
  // Counter PRINT BILL se aik dafa. Waiter preview sirf Kitchen Ticket hai.
  assert.equal(
    waiterSrc.includes('customer_receipt'),
    false,
    'Waiter must never dispatch customer_receipt, bill print is Counter only',
  );
  assert.ok(
    waiterSrc.includes("jobType: 'kitchen_ticket'"),
    'Waiter preview modal must dispatch kitchen_ticket only',
  );
  assert.ok(
    waiterSrc.includes('Print Kitchen Ticket via RawBT'),
    'Waiter preview print button must be Kitchen Ticket only',
  );
  assert.ok(
    waiterSrc.includes('handleDirectPrintOrder(ord, true)'),
    'Waiter KOT reprint must pass explicitReprint=true so RawBT print is never silently duplicate-blocked',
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

test('non-owner Counter staff Gmail resolves live currentAuthRecord and can settle/release occupied tables', () => {
  const counterStaffDoc: AuthorizedStaffEmail = {
    id: 'alihassan724466@gmail.com',
    email: 'alihassan724466@gmail.com',
    name: 'Azan ali',
    role: 'counter',
    roles: ['counter', 'waiter'],
    canReleaseTables: true,
    status: 'active',
    active: true,
    createdBy: 'derashanwariresturantfastfood@gmail.com',
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
  };

  // Non-owner Counter staff do not receive the admin-only authorizedEmails[] collection list
  const resolved = resolveCounterStaffRecord({
    currentAuthRecord: counterStaffDoc,
    authorizedEmails: [],
    userEmail: 'alihassan724466@gmail.com',
    adminProfile: null,
  });
  assert.ok(resolved);
  assert.equal(canPerformTableAction(resolved, 'settle', false), true);
  assert.equal(canPerformTableAction(resolved, 'force_free', false), true);
  assert.equal(canPerformTableAction(resolved, 'free_orphan', false), true);
  assert.equal(canPerformTableAction(resolved, 'repair_orphans', false), true);
  assert.equal(canPerformTableAction(resolved, 'merge', false), true);
  assert.equal(canPerformTableAction(resolved, 'split_bill', false), true);

  // Even a Counter account WITHOUT explicit canReleaseTables override can settle & release tables
  const plainCounter: AuthorizedStaffEmail = {
    ...counterStaffDoc,
    roles: ['counter'],
    canReleaseTables: false,
  };
  assert.equal(canPerformTableAction(plainCounter, 'settle', false), true);
  assert.equal(canPerformTableAction(plainCounter, 'force_free', false), true);
  assert.equal(canPerformTableAction(plainCounter, 'free_orphan', false), true);

  // Legacy active staff doc without explicit status field remains active
  const legacyCounter = {...plainCounter, status: undefined as unknown as 'active'};
  assert.equal(isRecordActive(legacyCounter), true);
  assert.equal(canPerformTableAction(legacyCounter, 'settle', false), true);

  // Standard Waiter without release override cannot settle or force-free,
  // while Waiter WITH canReleaseTables=true gets releaseTables + forceFreeTable
  const standardWaiter: AuthorizedStaffEmail = {
    ...counterStaffDoc,
    role: 'waiter',
    roles: ['waiter'],
    canReleaseTables: false,
  };
  assert.equal(canPerformTableAction(standardWaiter, 'settle', false), false);
  assert.equal(canPerformTableAction(standardWaiter, 'force_free', false), false);
  assert.equal(canPerformTableAction(standardWaiter, 'free_orphan', false), false);

  const overrideWaiter: AuthorizedStaffEmail = {
    ...standardWaiter,
    canReleaseTables: true,
  };
  const perms = resolveEffectivePermissions(overrideWaiter, false);
  assert.equal(perms.releaseTables, true);
  assert.equal(perms.forceFreeTable, true);
  assert.equal(canPerformTableAction(overrideWaiter, 'force_free', false), true);
  assert.equal(canPerformTableAction(overrideWaiter, 'free_orphan', false), true);

  // Verify CounterApp & WaiterApp wire currentAuthRecord rather than relying only on admin-only authorizedEmails
  const counterSrc = fs.readFileSync(path.join(rootDir, 'src/components/CounterApp.tsx'), 'utf8');
  assert.ok(counterSrc.includes('resolveCounterStaffRecord({'));
  assert.ok(counterSrc.includes('currentAuthRecord,'));

  const waiterSrc = fs.readFileSync(path.join(rootDir, 'src/components/WaiterApp.tsx'), 'utf8');
  // Naya hukum 27 Dec: Waiter ke paas release button/handler hai hi nahi,
  // CLEAR TABLE sirf Counter teen action se. Screen par saaf note hai.
  assert.ok(waiterSrc.includes('Only Counter/Admin can release'));
  assert.equal(waiterSrc.includes('canReleaseOccupiedTables'), false);
  assert.equal(waiterSrc.includes('handleRelease'), false);
});

test('QR Dine-In checkout requires no customer name and immediately marks table occupied across Counter, Waiter, and Admin', () => {
  const table8Free: DiningTable = {
    id: 'table_8',
    floorId: 'second_floor',
    floorName: '2nd Floor',
    number: '8',
    label: 'Table 8',
    shape: 'square',
    seats: 4,
    status: 'free',
  };

  const qrDineInOrder: OrderRecord = {
    id: 'web_qr_table_8',
    orderNumber: 'DS-8808',
    channel: 'customer_web',
    orderType: 'dine_in',
    status: 'pending',
    operationalState: 'NEW',
    customerName: 'Table 8 Guest',
    customerPhone: 'Table-8',
    tableId: 'table_8',
    tableLabel: 'Table 8',
    guestCount: 3,
    qrVerifiedTable: true,
    items: [
      {
        lineId: 'l1',
        itemId: 'm1',
        name: 'Beef Kabab',
        unitPricePkr: 900,
        quantity: 1,
        lineTotalPkr: 900,
      },
    ],
    subtotalPkr: 900,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 900,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    createdAt: '2026-12-22T11:00:00.000Z',
    updatedAt: '2026-12-22T11:00:00.000Z',
  };

  // Even before Firestore tables/table_8 flips from 'free' to 'occupied', all resolvers treat it as OCCUPIED
  assert.equal(isTableCurrentlyOccupied(table8Free, [qrDineInOrder]), true);
  assert.equal(resolveTableState(table8Free, [qrDineInOrder]).visualStatus, 'occupied');
  const bumpEntries = getOccupiedTablesForBumpStrip([table8Free], [qrDineInOrder]);
  assert.equal(bumpEntries.length, 1);
  assert.equal(bumpEntries[0].tableId, 'table_8');
  assert.equal(bumpEntries[0].guestCount, 3);

  // Once settled/completed, table is free again
  const completedQrOrder: OrderRecord = {...qrDineInOrder, status: 'completed', operationalState: 'COMPLETED'};
  assert.equal(isTableCurrentlyOccupied(table8Free, [completedQrOrder]), false);
  assert.equal(getOccupiedTablesForBumpStrip([table8Free], [completedQrOrder]).length, 0);

  // Static checks: CustomerApp hides Name/Phone/Address form during dine_in, and AdminDataContext auto-syncs tables
  const customerSrc = fs.readFileSync(path.join(rootDir, 'src/components/CustomerApp.tsx'), 'utf8');
  assert.ok(customerSrc.includes('No name or phone required — order goes straight to your table.'));
  assert.ok(customerSrc.includes("{orderType === 'dine_in' ? ("));
  assert.ok(customerSrc.includes('data-testid="cart-address-toggle"'));

  const adminCtxSrc = fs.readFileSync(path.join(rootDir, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.ok(adminCtxSrc.includes('syncedDineInTableKeysRef'));
  assert.ok(adminCtxSrc.includes('isAuthorizedAdmin || isCounterStaff || isWaiterStaff'));
});


