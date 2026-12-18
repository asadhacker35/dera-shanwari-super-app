# Offline-First IndexedDB & Sync Architecture

**Dera Shanwari Super App** is engineered for uninterrupted restaurant operations during Wi-Fi dropouts, mobile data dead zones, and power fluctuations.

---

## 1. IndexedDB Primary Storage Topology

To prevent Firestore v13 WebView IndexedDB internal assertion crashes (`ID: b815 / ca9`), `src/firebase.ts` runs Firestore with `memoryLocalCache()`, while all durable offline persistence is managed cleanly in three dedicated IndexedDB databases (with `localStorage` fallback mirrors for constrained environments):

| IndexedDB Database | Object Store(s) | Owner Module | Stored Data |
| --- | --- | --- | --- |
| **`dera_shanwari_ops_offline_v2`** | `outbox`, `kv_cache` | `src/lib/offlineOutbox.ts` | Idempotent write queue (`DurableOutboxItem` with `operationId`, `clientUuid`, `idempotencyKey`, `sourcePortal`, `retryCount`, `nextRetryAt`) plus cached menu, tables, and active orders |
| **`dera_shanwari_offers_cache_v1`** | `offers` | `src/lib/offers.ts` | Cached `DailyOffer` catalog so Customer App & Counter continue displaying valid offers offline |
| **`dera_shanwari_print_history_v1`** | `print_jobs` | `src/lib/rawbtPrint.ts` | Local thermal print history & duplicate-print signatures so offline RawBT printing works and audits sync later |

---

## 2. 6-State Sync Health Badge

Operational portals display an honest, live connection & sync status indicator (`src/lib/paymentLedger.ts` `evaluateSyncStatus` and portal sync monitors):

| Badge State | Trigger Condition | Operator Action |
| --- | --- | --- |
| **`Online`** | Network connected, initial steady state, 0 queued writes | None — live Firestore listeners active |
| **`Offline`** | `navigator.onLine === false` (shows queued count if `> 0`) | Continue taking orders & printing via RawBT; writes queue locally |
| **`Sync pending`** | Online with `pendingCount > 0` waiting for next flush cycle | Automatic flush starts shortly, or tap **Retry Sync** |
| **`Syncing`** | Outbox flush actively replaying items to Firestore | Wait for replay to finish |
| **`Synced`** | Online, `pendingCount === 0`, and recent flush succeeded with 0 errors | All local data safely committed to Firestore |
| **`Sync failed`** | Online with a write error or conflict (`lastSyncError` non-empty) | Inspect error banner, resolve permission/conflict, tap **Retry Sync** |

---

## 3. Priority Sync Replay Order

When connectivity is restored, `sortOutboxByPriority()` (`src/lib/offlineOutbox.ts`) flushes queued mutations in deterministic dependency order (oldest `createdAt` first within each priority tier):

1. **Priority 1 — Orders**: `orders`, `orders/*` (ensures parent order exists before payments or rider assignments reference it)
2. **Priority 2 — Payments & Khata**: `payments`, `khataTransactions`, `cashSessions`
3. **Priority 3 — Customers**: `customers`
4. **Priority 4 — Rider Events & Tracking**: `riderAssignments`, `riders`, `riderSOS`, `publicOrderTracking`
5. **Priority 5 — Tables & Floors**: `tables`, `floors`
6. **Priority 6 — Logs & Metadata**: `printJobs`, `notifications`, `deviceSyncState`, and other auxiliary records

Retry backoff scales exponentially (`1.5s` / `2s` up to a `60s` cap) to prevent battery drain and quota storms on unstable connections.

---

## 4. Conflict Handling & Idempotency

- **Deterministic Client IDs**: Offline orders receive a client-generated idempotent document ID (`clientUuid` + `idempotencyKey`: `${collectionName}:${entityId}:${operationId}`), preventing duplicate orders if the network drops mid-commit.
- **Price Snapshot Marker**: Offline order records carry `offlinePriceSnapshot: true` so Admin can identify orders created from cached prices during an outage.
- **Atomic Table Locking**: Waiter table orders use Firestore `runTransaction` when online to verify a table is not already claimed by another order before transitioning it to `occupied`.
- **Conflict Isolation**: If a server write fails due to a business rule or version conflict, the item transitions to `syncState: 'conflict'` / `syncStatus: 'failed'` and surfaces `lastError` without blocking unrelated higher-priority items.

---

## 5. Offline WhatsApp Draft Labeling

When a Customer builds a cart offline and chooses WhatsApp ordering:
- The generated message is clearly labeled as an **Offline WhatsApp Draft** (`CustomerSettingsPanel.tsx` / Customer checkout notice: *"Offline WhatsApp drafts are unconfirmed until acknowledged by Dera Shanwari staff."*).
- Staff never mistake an unconfirmed offline WhatsApp draft for a confirmed, kitchen-printed order until it is ingested via the **WhatsApp Order Auto-Bot** or manually confirmed at Counter.

---

## 6. Storage & IndexedDB Recovery Guide

If a staff tablet or browser experiences corrupted local storage, quota exhaustion, or stuck outbox entries:

1. **Step 1 — Attempt Manual Flush First**:
   - Reconnect to stable Wi-Fi, sign in with an active staff Gmail, and click **Retry Sync** to drain `dera_shanwari_ops_offline_v2` cleanly before clearing anything.
2. **Step 2 — Export / Note Stuck Failed Items**:
   - If any item remains in **`Sync failed`**, note its Order # and PKR amount from the Pending Sync panel so Counter can verify it in Firestore.
3. **Step 3 — Clear Local App Caches Safely (Zero Server Data Loss)**:
   - Open Chrome **Settings -> Site settings -> Storage** (or DevTools **Application -> Storage**) for `derashanwariss.cc.cd`.
   - Delete only the affected IndexedDB database (`dera_shanwari_ops_offline_v2`, `dera_shanwari_offers_cache_v1`, or `dera_shanwari_print_history_v1`) and unregister the Service Worker if a stale UI bundle is stuck.
4. **Step 4 — Reload & Re-Hydrate**:
   - Reload the portal while online. All authoritative menu items, orders, tables, Daily Offers, and Khata balances re-hydrate automatically from Firestore (`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`).
