# Offline Sync & Idempotency Design

## Core Principles
1. **Never Crash Firestore WebView Cache**: `src/firebase.ts` explicitly uses `memoryLocalCache()` to avoid the Firestore v13 IndexedDB internal assertion crash (`ID: b815 / ca9`) observed across mobile Chrome and Capacitor WebViews.
2. **Durable Local Outbox (`src/lib/offlineOutbox.ts`)**:
   - Every offline or failed write from Counter or Waiter is stored in a durable local queue (`dera_ops_offline_outbox_v1`) with `id`, `collection`, `docId`, `operation` (`set` / `update`), `payload`, `retryCount`, and `nextRetryAt`.
   - Orders receive a client-generated idempotent document ID (`generateIdempotentOrderId('counter' | 'waiter')`) before submission so retries overwrite the same document rather than creating duplicate orders.
3. **Exponential Backoff**:
   - `computeBackoffDelayMs(attempt)` scales retry delays from `1.5s` up to `60s` max cap to prevent battery drain or quota storms on flaky Wi-Fi.
4. **Honest Sync Status UI & Manual Retry**:
   - Waiter App displays explicit **`Synced to Counter`** vs **`Pending Sync`** badges per order, plus a manual **Retry Sync** button when pending items exist.
   - Counter App displays online/offline connection status, pending sync queue count, and manual sync flush controls.
5. **Device Heartbeat Oversight (`deviceSyncState`)**:
   - Counter and Waiter apps emit periodic heartbeats via `reportDeviceSyncHeartbeat` recording `deviceId`, `role`, `isOnline`, `pendingOutboxCount`, `lastHeartbeatAt`, and any `lastError`.
   - Admin views all active/stale/offline devices in `Riders & Delivery -> Connected Operations Devices & Sync Freshness`.
6. **Atomic Table Locking**:
   - Waiter table order creation uses Firestore `runTransaction` to atomically verify a table is not claimed by another conflicting order before marking it `'occupied'`.
