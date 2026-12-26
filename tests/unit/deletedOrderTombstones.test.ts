import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDeletedKeysFromAuditLog,
  filterOutTombstonedOrders,
  getDeletedOrderTombstoneIds,
  isOrderTombstoned,
  recordDeletedOrderTombstones,
  resetDeletedOrderTombstonesForTest,
} from '../../src/lib/deletedOrderTombstones.ts';
import {mergeUnifiedOrderLists} from '../../src/lib/supabaseOrderMapper.ts';
import type {OrderRecord} from '../../src/types.ts';

function makeOrder(overrides: Partial<OrderRecord>): OrderRecord {
  return {
    id: 'ord_default',
    orderNumber: '#0001',
    orderType: 'dine_in',
    channel: 'counter_app',
    status: 'preparing',
    paymentStatus: 'unpaid',
    paymentMethod: 'Cash',
    items: [],
    subtotalPkr: 500,
    taxPkr: 0,
    deliveryFeePkr: 0,
    discountPkr: 0,
    totalPkr: 500,
    createdAt: '2026-12-25T13:44:00.000Z',
    updatedAt: '2026-12-25T13:44:00.000Z',
    ...overrides,
  } as OrderRecord;
}

test('tombstones block deleted orders by id, firestoreDocId, supabaseId, and unique DS-* number', () => {
  resetDeletedOrderTombstonesForTest();

  const set = recordDeletedOrderTombstones([
    'ord_fs_1',
    'sb-uuid-1',
    'DS-3201-89F',
    '#0001', // short daily sequential number MUST NOT become a global tombstone
  ]);

  assert.equal(set.has('ord_fs_1'), true);
  assert.equal(set.has('sb-uuid-1'), true);
  assert.equal(set.has('num:DS-3201-89F'), true);
  assert.equal(set.has('num:#0001'), false);
  assert.equal(set.has('num:0001'), false);

  assert.equal(isOrderTombstoned({id: 'different_id', orderNumber: 'DS-3201-89F'}), true);
  assert.equal(isOrderTombstoned({id: 'different_id', firestoreDocId: 'ord_fs_1'}), true);
  assert.equal(isOrderTombstoned({id: 'different_id', supabaseId: 'sb-uuid-1'}), true);
  assert.equal(isOrderTombstoned({id: 'today_new_order', orderNumber: '#0001'}), false);
  assert.equal(isOrderTombstoned({id: 'soft_deleted', deletedAt: '2026-12-25T14:00:00.000Z'}), true);
});

test('extractDeletedKeysFromAuditLog extracts entityId and DS-XXXX-XXX from summary', () => {
  const keys = extractDeletedKeysFromAuditLog({
    entityId: 'ord_abc_123',
    summary: 'Deleted order #DS-4669-7F6',
  });
  assert.equal(keys.includes('ord_abc_123'), true);
  assert.equal(keys.includes('num:DS-4669-7F6'), true);

  const shortKeys = extractDeletedKeysFromAuditLog({
    entityId: 'ord_daily_1',
    summary: 'Deleted order #0004',
  });
  assert.deepEqual(shortKeys, ['ord_daily_1']);
});

test('filterOutTombstonedOrders and mergeUnifiedOrderLists never resurrect deleted orders', () => {
  resetDeletedOrderTombstonesForTest();
  recordDeletedOrderTombstones(['ord_3201', 'DS-4669-7F6']);
  const tombstones = getDeletedOrderTombstoneIds();

  const zombie1 = makeOrder({id: 'ord_3201', orderNumber: 'DS-3201-89F', totalPkr: 520});
  const zombie2 = makeOrder({id: 'ord_new_id_same_num', orderNumber: 'DS-4669-7F6', totalPkr: 2700});
  const softDel = makeOrder({id: 'ord_soft', orderNumber: '#0003', deletedAt: '2026-12-25T15:00:00.000Z'});
  const liveOrder = makeOrder({
    id: 'ord_live_26',
    orderNumber: '#0001',
    createdAt: '2026-12-26T12:00:00.000Z',
    updatedAt: '2026-12-26T12:00:00.000Z',
  });

  const filtered = filterOutTombstonedOrders([zombie1, zombie2, softDel, liveOrder], tombstones);
  assert.deepEqual(filtered.map((o) => o.id), ['ord_live_26']);

  const merged = mergeUnifiedOrderLists({
    supabaseOrders: [zombie1, liveOrder],
    firestoreOrders: [zombie1, zombie2, softDel, liveOrder],
    pendingLocalOrders: [zombie2],
    deletedOrderIds: tombstones,
  });
  assert.deepEqual(merged.map((o) => o.id), ['ord_live_26']);
});
