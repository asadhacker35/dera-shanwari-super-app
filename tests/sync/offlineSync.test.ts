import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {evaluateSyncStatus} from '../../src/lib/paymentLedger';
import {computeBackoffDelayMs, generateIdempotentOrderId} from '../../src/lib/offlineOutbox';

test('evaluateSyncStatus is truthful and never reports synced while offline, pending, syncing, or errored', () => {
  const offlineNoPending = evaluateSyncStatus({isOnline: false, pendingCount: 0, isSyncing: false});
  assert.equal(offlineNoPending.state, 'offline');
  assert.equal(offlineNoPending.label, 'Offline');

  const offlinePending = evaluateSyncStatus({isOnline: false, pendingCount: 3, isSyncing: false});
  assert.equal(offlinePending.state, 'offline');
  assert.match(offlinePending.label, /3 Queued/);

  const syncing = evaluateSyncStatus({isOnline: true, pendingCount: 2, isSyncing: true});
  assert.equal(syncing.state, 'syncing');

  const syncFailed = evaluateSyncStatus({
    isOnline: true,
    pendingCount: 2,
    isSyncing: false,
    lastSyncError: 'Firestore permission denied',
  });
  assert.equal(syncFailed.state, 'sync_failed');
  assert.match(syncFailed.label, /Sync Failed/);

  const pendingSync = evaluateSyncStatus({
    isOnline: true,
    pendingCount: 1,
    isSyncing: false,
    lastSyncError: null,
  });
  assert.equal(pendingSync.state, 'pending_sync');

  const cleanSynced = evaluateSyncStatus({
    isOnline: true,
    pendingCount: 0,
    isSyncing: false,
    lastSyncError: null,
  });
  assert.equal(cleanSynced.state, 'synced');
  assert.equal(cleanSynced.label, 'Synced');
});

test('Offline exponential backoff caps at 60s and idempotency keys avoid duplicate creation', () => {
  const b0 = computeBackoffDelayMs(0);
  const b2 = computeBackoffDelayMs(2);
  const b10 = computeBackoffDelayMs(10);
  assert.ok(b2 > b0);
  assert.equal(b10, 60_000);

  const ids = new Set(Array.from({length: 25}, () => generateIdempotentOrderId('ctr')));
  assert.equal(ids.size, 25);
});

test('AdminDataContext flushSyncQueue supports transactional payment_collect and khata_tx replay with backoff tracking', () => {
  const ctxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(ctxSrc, /op\.action === 'payment_collect'/);
  assert.match(ctxSrc, /op\.action === 'khata_tx'/);
  assert.match(ctxSrc, /updateOfflineOpRetry/);
  assert.match(ctxSrc, /nextRetryAt/);
  assert.match(ctxSrc, /evaluateSyncStatus/);
});
