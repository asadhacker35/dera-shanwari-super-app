# Existing Firebase Schema Map (Additive-Only Upgrade)

All upgrades are strictly **additive**. No existing collections were renamed, dropped, or destructively migrated.

## Shared Identifiers (Unchanged)
- **Project ID**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`

## Collection Map & Additive Fields

### 1. `orders/{orderId}`
- **Existing fields preserved**: `orderNumber`, `channel`, `orderType`, `status`, `paymentMethod`, `paymentStatus`, `items`, `subtotalPkr`, `deliveryFeePkr`, `discountPkr`, `totalPkr`, `paidPkr`, `tableId`, `tableLabel`, `riderId`, `riderName`, `customerName`, `customerPhone`, `deliveryAddress`, `createdAt`, `updatedAt`, etc.
- **Additive operational fields**:
  - `channel`: added `'counter_app'`
  - `operationalState`: `'PENDING' | 'ACCEPTED' | 'PREPARING' | 'READY' | 'ASSIGNED_TO_RIDER' | 'OUT_FOR_DELIVERY' | 'DELIVERED_PENDING_HANDOVER' | 'COMPLETED' | 'BUMPED_INCOMPLETE' | 'CANCELLED'`
  - `paymentState`: `'UNPAID' | 'PAID_CASH_AT_COUNTER' | 'ONLINE_PAID_VERIFIED' | 'COD_WITH_RIDER' | 'COD_HANDED_TO_COUNTER' | 'COD_DISCREPANCY' | 'REFUNDED'`
  - `orderRevision`: `number` (incremented when items/add-ons change; prevents duplicate thermal prints)
  - `bumpedIncomplete`: `boolean`
  - `incompleteReason`: `'customer_left' | 'kitchen_unavailable' | 'wrong_order' | 'duplicate_order' | 'payment_issue' | 'other'`
  - `incompleteNote`, `bumpedBy`, `bumpedAt`, `adminResolution`, `adminResolvedBy`, `adminResolvedAt`
  - `kitchenPrintCount`, `receiptPrintCount`, `lastPrintStatus`, `lastPrintedAt`
  - `codExpectedPkr`, `codHandedPkr`, `codDiscrepancyPkr`

### 2. `orders/{orderId}/events/{eventId}`
- Immutable operational audit log for status transitions, BUMP/INCOMPLETE escalations, Admin resolutions, rider assignments, and COD reconciliations.

### 3. `tables/{tableId}`
- **Existing fields preserved**: `label`, `floorId`, `seats`, `status`, `activeOrderId`, `activeOrderNumber`, `activeGuestCount`, `activeWaiterName`, `updatedAt`.
- **Operational lock**: Waiters acquire `'occupied'` atomically via `runTransaction`; Waiters are blocked by `firestore.rules` from setting `status == 'free'`. Only Counter (PIN-gated) or Admin can free a table.

### 4. `riders/{riderId}` & `riderAssignments/{assignmentId}`
- Preserves existing rider profile, approval state, live coordinates (`lastLat`, `lastLng`, `lastSeenAt`), and 4-stage COD handover fields (`cashHandoverStatus`, `collectedCashPkr`, `cashConfirmedPkr`, `cashShortagePkr`, `cashReceivedByAdmin`).

### 5. `printJobs/{jobId}`
- **Additive fields**: `orderRevision`, `requestedByRole` (`'admin' | 'counter' | 'waiter'`), `isReprint`, `channel` (`'rawbt' | 'usb_serial' | 'local_bridge' | 'browser'`), status `'sent_to_rawbt'`.

### 6. `deviceSyncState/{deviceId}` (New Additive Collection)
- Tracks live operational device heartbeats and offline outbox queues for Admin oversight:
  - `id`, `role` (`'counter' | 'waiter' | 'rider' | 'admin'`), `userEmail`, `userName`, `isOnline`, `pendingOutboxCount`, `lastHeartbeatAt`, `lastSyncedAt`, `lastError`, `appVersion`.

### 7. `admins/{uid}`
- **Existing**: `role: 'owner' | 'manager' | 'cashier' | 'staff'`
- **Additive**: `role: 'counter'` — grants strict Counter-only permissions (no accounting, no HR/inventory, no order deletion).

### 8. Admin-Only Collections (Protected From Counter/Waiter/Rider)
- `expenses`, `cashSessions`, `inventoryItems`, `stockMovements`, `suppliers`, `staff`, `attendance`, `backupLogs`, `aiActionLogs`.
