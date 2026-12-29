import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Rule 1: Every order is written to IndexedDB queue BEFORE network call and removed ONLY after server confirm', () => {
  const ctx = read('src/context/AdminDataContext.tsx');
  const setOrderIdx = ctx.indexOf('sqlUpsertOrder(docId, clean)');
  const setQueueIdx = ctx.lastIndexOf('await enqueueOfflineOp({', setOrderIdx);
  const setRemoveIdx = ctx.indexOf('await removeOfflineOp(orderOpId)', setOrderIdx);
  assert.ok(setQueueIdx > 0 && setOrderIdx > setQueueIdx, 'AdminDataContext must enqueue order before sqlUpsertOrder');
  assert.ok(setRemoveIdx > setOrderIdx, 'AdminDataContext must remove queued order only after sqlUpsertOrder succeeds');

  const updOrderIdx = ctx.indexOf('sqlPatchOrder(docId, clean)');
  const updQueueIdx = ctx.lastIndexOf('await enqueueOfflineOp({', updOrderIdx);
  assert.ok(updQueueIdx > 0 && updOrderIdx > updQueueIdx, 'AdminDataContext must enqueue order update before sqlPatchOrder');

  const cust = read('src/components/CustomerApp.tsx');
  const custQueueIdx = cust.indexOf('await enqueueCustomerOrderIdb({');
  const custNetIdx = cust.indexOf('await submitCustomerOrderToServer(serverOrderPayload');
  const custRemoveIdx = cust.indexOf('await removeQueuedCustomerOrderIdb(orderId)', custNetIdx);
  assert.ok(custQueueIdx > 0 && custNetIdx > custQueueIdx, 'CustomerApp must write to IndexedDB BEFORE submitCustomerOrderToServer');
  assert.ok(custRemoveIdx > custNetIdx, 'CustomerApp must remove from IndexedDB ONLY after server confirms');
});

test('Rule 2: Server rejections NEVER delete queued orders — mark Failed and offer Retry across portals', () => {
  const ctx = read('src/context/AdminDataContext.tsx');
  assert.match(ctx, /if \(!forceRetry && op\.status === 'failed'\)\s*\{\s*continue;\s*\}/);
  assert.match(ctx, /if \(\(op\.collectionName === 'orders' \|\| op\.action === 'khata_tx'\) && isPermanentRejection\)/);
  assert.match(ctx, /await setOfflineOpStatus\(op\.id, 'failed', msg\)/);

  const cust = read('src/components/CustomerApp.tsx');
  assert.match(cust, /await updateQueuedCustomerOrderStatusIdb\(orderId, 'failed', errMsg\)/);
  assert.match(cust, /data-testid="customer-order-sync-failed"/);
  assert.match(cust, /Retry Sync/);

  const counter = read('src/components/CounterApp.tsx');
  assert.match(counter, /failedOrderOpsCount > 0/);
  assert.match(counter, /retryFailedOrderSync/);

  const waiter = read('src/components/WaiterApp.tsx');
  assert.match(waiter, /failedOrderOpsCount > 0/);
  assert.match(waiter, /retryFailedOrderSync/);
});

test('Rule 3: Service worker & Vite build precache ALL built JS and CSS assets', () => {
  const swSrc = read('public/sw-notifications.js');
  assert.match(swSrc, /PRECACHE_BUILD_ASSETS/);
  assert.match(swSrc, /__DERA_BUILD_ASSETS__/);
  assert.match(swSrc, /caches\.open\(ASSET_CACHE_NAME\)/);

  const viteSrc = read('vite.config.ts');
  assert.match(viteSrc, /\\.\(js\|css(?:\|woff2\?\|svg\|png)?\)\$\/i/);
  assert.match(viteSrc, /dist\/sw-notifications\.js|distSwPath/);
});

test('Rule 4: Zero direct Firestore writes to orders or publicOrderTracking remain', () => {
  for (const rel of [
    'src/components/CustomerApp.tsx',
    'src/components/CounterTablesPanel.tsx',
    'src/components/RiderApp.tsx',
    'src/context/AdminDataContext.tsx',
    'server.ts',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(
      src,
      /(?:setDoc|updateDoc|tx\.update|tx\.set|batch\.set)\(\s*(?:doc\(\s*db,\s*|adminDb\.collection\(\s*)'(?:orders|publicOrderTracking)'/,
      `${rel} must not write orders or publicOrderTracking to Firestore`,
    );
  }
});
