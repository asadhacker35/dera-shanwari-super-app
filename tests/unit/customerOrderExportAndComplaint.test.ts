import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildCustomerOrderExportText,
  buildCustomerOrdersBatchExportText,
  buildWhatsAppOrderComplaintMessage,
  computeOrderVerificationCode,
  formatElapsedOrderWait,
  resolveDefaultComplaintReason,
} from '../../src/lib/customerOrderProof.ts';
import type {LocalCustomerOrderSummary} from '../../src/lib/customerStore.ts';

const SAMPLE_ORDER: LocalCustomerOrderSummary = {
  id: 'ord_test_101',
  orderNumber: '#DS-1042',
  orderType: 'delivery',
  paymentMethod: 'Cash on Delivery',
  totalPkr: 2450,
  status: 'preparing',
  customerName: 'Ali Khan',
  customerPhone: '0300-1234567',
  deliveryAddress: 'Street 4, Main Road',
  items: [
    {
      lineId: 'l1',
      itemId: 'i1',
      name: 'Chicken Karahi (Full)',
      quantity: 1,
      unitPricePkr: 2300,
      lineTotalPkr: 2300,
    },
  ],
  createdAt: '2026-12-28T05:00:00.000Z',
  pendingSync: false,
  syncStatus: 'synced',
};

test('computeOrderVerificationCode is deterministic and detects tampering', () => {
  const base = computeOrderVerificationCode({
    id: SAMPLE_ORDER.id,
    orderNumber: SAMPLE_ORDER.orderNumber,
    customerPhone: SAMPLE_ORDER.customerPhone,
    createdAt: SAMPLE_ORDER.createdAt,
    totalPkr: SAMPLE_ORDER.totalPkr,
  });
  assert.match(base, /^DSV-[0-9A-F]{4}-[0-9A-F]{4}$/);

  const repeat = computeOrderVerificationCode({
    id: SAMPLE_ORDER.id,
    orderNumber: 'DS-1042',
    customerPhone: '03001234567',
    createdAt: '2026-12-28T05:00:00Z',
    totalPkr: 2450,
  });
  assert.equal(repeat, base, 'Normalized inputs must produce the same verification stamp');

  const changedTotal = computeOrderVerificationCode({
    ...SAMPLE_ORDER,
    totalPkr: 2451,
  });
  const changedPhone = computeOrderVerificationCode({
    ...SAMPLE_ORDER,
    customerPhone: '0311-9876543',
  });
  const changedTime = computeOrderVerificationCode({
    ...SAMPLE_ORDER,
    createdAt: '2026-12-28T05:01:00.000Z',
  });
  assert.notEqual(changedTotal, base);
  assert.notEqual(changedPhone, base);
  assert.notEqual(changedTime, base);
});

test('buildWhatsAppOrderComplaintMessage includes order #, phone, PKT/UTC time, waiting time, and stamp', () => {
  const nowMs = Date.parse('2026-12-28T05:45:00.000Z');
  const wait = formatElapsedOrderWait(SAMPLE_ORDER.createdAt, nowMs);
  assert.equal(wait.elapsedMinutes, 45);

  const stamp = computeOrderVerificationCode({
    id: SAMPLE_ORDER.id,
    orderNumber: SAMPLE_ORDER.orderNumber,
    customerPhone: SAMPLE_ORDER.customerPhone,
    createdAt: SAMPLE_ORDER.createdAt,
    totalPkr: SAMPLE_ORDER.totalPkr,
  });

  const msg = buildWhatsAppOrderComplaintMessage({
    order: SAMPLE_ORDER,
    customerPhone: SAMPLE_ORDER.customerPhone,
    customerName: SAMPLE_ORDER.customerName,
    reason: 'missing_at_counter',
    customerNote: 'Counter says order did not show up',
    nowMs,
  });

  assert.ok(msg.includes('#DS-1042'));
  assert.ok(msg.includes('0300-1234567'));
  assert.ok(msg.includes('PKT'));
  assert.ok(msg.includes('2026-12-28T05:00:00.000Z'));
  assert.ok(msg.includes(stamp));
  assert.ok(msg.includes('Order Record Not Showing on Counter / Admin'));
  assert.ok(msg.includes('Counter says order did not show up'));
});

test('resolveDefaultComplaintReason defaults missing_at_counter for failed/pending sync orders', () => {
  assert.equal(
    resolveDefaultComplaintReason({syncStatus: 'failed', pendingSync: true, status: 'pending'}, 5),
    'missing_at_counter',
  );
  assert.equal(
    resolveDefaultComplaintReason({syncStatus: 'synced', pendingSync: false, status: 'dispatched'}, 40, 25),
    'rider_delay',
  );
  assert.equal(
    resolveDefaultComplaintReason({syncStatus: 'synced', pendingSync: false, status: 'preparing'}, 35, 25),
    'order_delayed',
  );
});

test('buildCustomerOrderExportText and batch export emit verifiable proofs for all orders', () => {
  const nowMs = Date.parse('2026-12-28T05:30:00.000Z');
  const single = buildCustomerOrderExportText({
    order: SAMPLE_ORDER,
    customerPhone: SAMPLE_ORDER.customerPhone,
    customerName: SAMPLE_ORDER.customerName,
    nowMs,
  });
  assert.ok(single.includes('DERA SHANWARI — VERIFIED ORDER PROOF'));
  assert.ok(single.includes('#DS-1042'));
  assert.ok(single.includes('Verification Stamp: DSV-'));

  const secondOrder: LocalCustomerOrderSummary = {
    ...SAMPLE_ORDER,
    id: 'ord_test_102',
    orderNumber: 'DS-1043',
    totalPkr: 900,
    pendingSync: true,
    syncStatus: 'failed',
  };
  const batch = buildCustomerOrdersBatchExportText([SAMPLE_ORDER, secondOrder], undefined, nowMs);
  assert.ok(batch.includes('Total Orders: 2'));
  assert.ok(batch.includes('#DS-1042'));
  assert.ok(batch.includes('#DS-1043'));
});

test('CustomerApp wires export buttons and verified WhatsApp complaint panel', () => {
  const src = fs.readFileSync(path.resolve('src/components/CustomerApp.tsx'), 'utf8');
  assert.ok(src.includes('data-testid="export-all-orders-btn"'));
  assert.ok(src.includes('data-testid="export-active-order-btn"'));
  assert.ok(src.includes('data-testid="whatsapp-delay-complaint-btn"'));
  assert.ok(src.includes('data-testid="customer-order-complaint-panel"'));
});
