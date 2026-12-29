import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  acquireInFlightPrintLock,
  hasRevisedOrderSincePrint,
  isInFlightPrintLock,
  isOrderSlipPrinted,
  releaseInFlightPrintLock,
} from '../../src/lib/printOnceGuard.ts';
import {formatThermalCustomerReceipt} from '../../src/lib/rawbtPrint.ts';
import {
  evaluateBillPrintClaimRow,
  normalizeBillPrinterChannel,
} from '../../server/supabaseAdmin.ts';
import type {OrderRecord, RestaurantSettings} from '../../src/types.ts';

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

test('in-flight bill print lock prevents concurrent clicks and releases cleanly', () => {
  const key = 'ord-inflight-1:bill:r1';
  releaseInFlightPrintLock(key);

  assert.equal(isInFlightPrintLock(key), false);
  assert.equal(acquireInFlightPrintLock(key), true);
  assert.equal(isInFlightPrintLock(key), true);
  assert.equal(acquireInFlightPrintLock(key), false);

  releaseInFlightPrintLock(key);
  assert.equal(isInFlightPrintLock(key), false);
  assert.equal(acquireInFlightPrintLock(key), true);
  releaseInFlightPrintLock(key);
});

test('hasRevisedOrderSincePrint detects items added after bill was already printed', () => {
  assert.equal(
    hasRevisedOrderSincePrint({
      orderRevision: 1,
      customerPrintedRevision: 1,
      customerPrintCount: 1,
    }),
    false,
  );
  assert.equal(
    hasRevisedOrderSincePrint({
      orderRevision: 2,
      customerPrintedRevision: 1,
      customerPrintCount: 1,
    }),
    true,
  );
  assert.equal(
    hasRevisedOrderSincePrint({
      orderRevision: 2,
      customerPrintedRevision: 2,
      customerPrintCount: 2,
    }),
    false,
  );
  // Adding items increments orderRevision and unlocks isOrderSlipPrinted for revised bill
  const storage = createMemoryStorage();
  assert.equal(
    isOrderSlipPrinted({
      orderId: 'ord-rev-check',
      slipType: 'bill',
      orderRevision: 2,
      customerPrintCount: 1,
      customerPrintedRevision: 1,
      storage,
    }),
    false,
  );
});

test('evaluateBillPrintClaimRow blocks duplicate printed/active jobs and allows failed/stale/reprint', () => {
  const now = Date.parse('2026-12-27T12:00:00.000Z');

  assert.equal(evaluateBillPrintClaimRow(null, {nowMs: now}).canClaim, true);

  const printedBlock = evaluateBillPrintClaimRow(
    {id: 'pj-1', status: 'printed', printed_at: '2026-12-27T11:59:00.000Z'},
    {nowMs: now},
  );
  assert.equal(printedBlock.canClaim, false);
  assert.equal(printedBlock.reason, 'already_printed');

  const activePrintingBlock = evaluateBillPrintClaimRow(
    {
      id: 'pj-2',
      status: 'printing',
      created_at: '2026-12-27T11:59:50.000Z',
      payload: {claimedAt: '2026-12-27T11:59:50.000Z'},
    },
    {nowMs: now},
  );
  assert.equal(activePrintingBlock.canClaim, false);
  assert.equal(activePrintingBlock.reason, 'in_flight');

  // Stale printing lock (>25s) recovers safely so staff are never stuck permanently
  const stalePrintingAllow = evaluateBillPrintClaimRow(
    {
      id: 'pj-3',
      status: 'printing',
      created_at: '2026-12-27T11:58:00.000Z',
      payload: {claimedAt: '2026-12-27T11:58:00.000Z'},
    },
    {nowMs: now},
  );
  assert.equal(stalePrintingAllow.canClaim, true);

  // Failed print job stays unlocked and retryable
  const failedRetry = evaluateBillPrintClaimRow(
    {id: 'pj-4', status: 'failed'},
    {nowMs: now},
  );
  assert.equal(failedRetry.canClaim, true);

  // Explicit reprint override is allowed when authorized
  const reprintAllow = evaluateBillPrintClaimRow(
    {id: 'pj-5', status: 'printed'},
    {allowReprint: true, nowMs: now},
  );
  assert.equal(reprintAllow.canClaim, true);
});

test('normalizeBillPrinterChannel maps all printer channels to canonical print_jobs enum', () => {
  assert.equal(normalizeBillPrinterChannel('rawbt'), 'rawbt');
  assert.equal(normalizeBillPrinterChannel('bluetooth_ble'), 'bluetooth');
  assert.equal(normalizeBillPrinterChannel('wifi_lan_tcp'), 'wifi_tcp');
  assert.equal(normalizeBillPrinterChannel('browser'), 'browser_print');
  assert.equal(normalizeBillPrinterChannel('usb_serial'), 'usb_serial');
  assert.equal(normalizeBillPrinterChannel('unknown_channel'), 'rawbt');
});

test('formatThermalCustomerReceipt includes restaurant name, table, order ID, date, time, unit prices, and revised header', () => {
  const sampleOrder = {
    id: 'ord-bill-900',
    orderNumber: 'DS-900',
    orderType: 'dine_in',
    channel: 'counter_app',
    status: 'preparing',
    tableId: 't5',
    tableLabel: 'Table T5',
    guestCount: 4,
    orderRevision: 2,
    items: [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Shanwari Mutton Karahi Full',
        quantity: 1,
        unitPricePkr: 3600,
        lineTotalPkr: 3600,
      },
      {
        lineId: 'l2',
        itemId: 'i2',
        name: 'Roghni Naan',
        quantity: 4,
        unitPricePkr: 80,
        lineTotalPkr: 320,
      },
    ],
    subtotalPkr: 3920,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 3920,
    paidPkr: 0,
    remainingBalancePkr: 3920,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    createdAt: '2026-12-27T14:30:00.000Z',
    updatedAt: '2026-12-27T14:35:00.000Z',
  } as OrderRecord;

  const settings = {
    id: 'default',
    name: 'Dera Shanwari',
    phone: '0300-1234567',
    defaultDeliveryFeePkr: 150,
    taxPercent: 0,
    prepTargetMinutes: 20,
    printerPaperWidth: '80mm',
    receiptFooter: 'Thank you!',
  } as RestaurantSettings;

  const receipt = formatThermalCustomerReceipt(sampleOrder, settings);
  assert.equal(receipt.includes('DERA SHANWARI'), true);
  assert.equal(receipt.includes('CUSTOMER BILL (REVISED Rev #2)'), true);
  assert.equal(receipt.includes('#DS-900'), true);
  assert.equal(receipt.includes('Table:  Table T5'), true);
  assert.equal(receipt.includes('Date:'), true);
  assert.equal(receipt.includes('Time:'), true);
  assert.equal(receipt.includes('3,600 unit'), true);
  assert.equal(receipt.includes('80 each'), true);
  assert.equal(receipt.includes('TOTAL BILL'), true);
  assert.equal(receipt.includes('Rs 3,920'), true);
});

test('CounterTablesPanel occupied table sheet exposes ONLY ADD ITEM, CLEAR TABLE, and PRINT BILL actions', () => {
  const panelPath = path.resolve(process.cwd(), 'src/components/CounterTablesPanel.tsx');
  const source = fs.readFileSync(panelPath, 'utf8');

  const sheetStart = source.indexOf('data-testid="occupied-table-simple-sheet"');
  const sheetEnd = source.indexOf('Baqi feature ghayab nahi'); // primary sheet sirf 3 action, Admin collapsed alag hai
  assert.equal(sheetStart > 0, true);
  assert.equal(sheetEnd > sheetStart, true);

  const occupiedSheet = source.slice(sheetStart, sheetEnd);
  assert.equal(occupiedSheet.includes('data-testid="table-action-add-item"'), true);
  assert.equal(occupiedSheet.includes('data-testid="table-action-clear-table"'), true);
  assert.equal(occupiedSheet.includes('data-testid="table-action-print-bill"'), true);

  // Cluttered extra buttons removed from the occupied-table quick sheet
  assert.equal(occupiedSheet.includes('More Table Actions'), false);
  assert.equal(occupiedSheet.includes('Kitchen KOT'), false);
  assert.equal(occupiedSheet.includes('Split Bill'), false);
  assert.equal(occupiedSheet.includes('Force Free'), false);

  // Clear table confirmation dialog preserves historical orders and enforces settlement permission
  assert.equal(source.includes('data-testid="clear-table-confirm-dialog"'), true);
  assert.equal(source.includes('data-testid="confirm-clear-table-btn"'), true);
  assert.equal(source.includes('data-testid="cancel-and-clear-table-btn"'), true);
  assert.equal(source.includes('Historical orders and Admin financial records are preserved.'), true);
  assert.equal(source.includes("Only Counter staff have permission to clear tables."), true);
});

test('server mounts authenticated SQL bill print claim/finalize endpoints and CustomerApp preserves tracking + motion polish', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverSource = fs.readFileSync(serverPath, 'utf8');
  assert.equal(serverSource.includes("'/api/sql/print-jobs/claim-bill'"), true);
  assert.equal(serverSource.includes("'/api/sql/print-jobs/finalize-bill'"), true);
  assert.equal(serverSource.includes('claimSupabaseBillPrintJob'), true);
  assert.equal(serverSource.includes('finalizeSupabaseBillPrintJob'), true);

  const customerPath = path.resolve(process.cwd(), 'src/components/CustomerApp.tsx');
  const customerSource = fs.readFileSync(customerPath, 'utf8');
  assert.equal(customerSource.includes('<MotionConfig reducedMotion="user">'), true);
  assert.equal(customerSource.includes('FoodCardImage'), true);
  assert.equal(customerSource.includes('customer-menu-section'), true);
  assert.equal(customerSource.includes('Order Placed · Live Tracker'), true);
  assert.equal(customerSource.includes('sqlFetchPublicOrderTracking'), true);
});

test('Counter Orders Pipeline strictly shows online orders only while clicking occupied tables opens Table Bill / Free / Print / Add Item', async () => {
  const {filterOnlineOrdersForCounterPipeline, isOnlinePipelineOrderForCounter} = await import(
    '../../src/lib/counterOperations.ts'
  );

  const now = '2026-12-28T10:00:00.000Z';
  const baseOrder = {
    status: 'ready',
    operationalState: 'READY',
    items: [],
    subtotalPkr: 1200,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1200,
    paidPkr: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    createdAt: now,
    updatedAt: now,
  } as unknown as OrderRecord;

  const onlineWebDelivery = {
    ...baseOrder,
    id: 'onl_1',
    orderNumber: 'WEB-1',
    channel: 'customer_web',
    orderSource: 'CUSTOMER_WEBSITE',
    operationalMode: 'ONLINE_AUTOMATED',
    orderType: 'delivery',
  } as OrderRecord;

  const onlineWhatsappTakeaway = {
    ...baseOrder,
    id: 'onl_2',
    orderNumber: 'WA-2',
    channel: 'whatsapp',
    orderSource: 'WHATSAPP_ORDER',
    operationalMode: 'ONLINE_AUTOMATED',
    orderType: 'takeaway',
  } as OrderRecord;

  const localPosWalkIn = {
    ...baseOrder,
    id: 'loc_1',
    orderNumber: 'DS-1',
    channel: 'counter_app',
    orderSource: 'WALK_IN',
    operationalMode: 'LOCAL_HUMAN',
    orderType: 'takeaway',
  } as OrderRecord;

  const localTableOrder = {
    ...baseOrder,
    id: 'tbl_1',
    orderNumber: 'DS-2',
    channel: 'counter_app',
    orderSource: 'DINE_IN',
    operationalMode: 'LOCAL_HUMAN',
    orderType: 'dine_in',
    tableId: 'table_5',
  } as OrderRecord;

  const qrDineInOrder = {
    ...baseOrder,
    id: 'qr_1',
    orderNumber: 'QR-3',
    channel: 'qr_dine_in',
    orderType: 'dine_in',
    tableId: 'table_2',
  } as unknown as OrderRecord;

  assert.equal(isOnlinePipelineOrderForCounter(onlineWebDelivery), true);
  assert.equal(isOnlinePipelineOrderForCounter(onlineWhatsappTakeaway), true);
  assert.equal(isOnlinePipelineOrderForCounter(localPosWalkIn), false);
  assert.equal(isOnlinePipelineOrderForCounter(localTableOrder), false);
  assert.equal(isOnlinePipelineOrderForCounter(qrDineInOrder), false);

  const filtered = filterOnlineOrdersForCounterPipeline([
    onlineWebDelivery,
    localPosWalkIn,
    localTableOrder,
    onlineWhatsappTakeaway,
    qrDineInOrder,
  ]);
  assert.deepEqual(
    filtered.map((o) => o.id),
    ['onl_1', 'onl_2'],
  );

  const counterSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CounterApp.tsx'),
    'utf8',
  );
  assert.equal(counterSrc.includes('filterOnlineOrdersForCounterPipeline(effectiveOrders)'), true);
  assert.equal(counterSrc.includes("setPosSheet('table_bill')"), true);

  const sheetsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CounterPosSheets.tsx'),
    'utf8',
  );
  assert.equal(sheetsSrc.includes("view === 'table_bill'"), true);
  assert.equal(sheetsSrc.includes('Table Order Items'), true);
  assert.equal(sheetsSrc.includes('ADD ITEM'), true);
  assert.equal(sheetsSrc.includes('FREE / CLEAR TABLE'), true);
  assert.equal(sheetsSrc.includes('PRINT BILL'), true);
  assert.equal(sheetsSrc.includes('Make Green'), true);
});
