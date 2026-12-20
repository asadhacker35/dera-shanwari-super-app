# Dera Shanwari Super App — Complete Access Control (RBAC), Permissions & End-to-End Workflow Guide

> **Production Firebase Project:** `gen-lang-client-0720723059`  
> **Named Firestore Database:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`  
> **Master Super Admin Account:** `derashanwariresturantfastfood@gmail.com`  
> **Portals Included:** Customer Website (`/`), Admin ERP (`/admin`), Counter POS (`/counter`), Waiter App (`/waiter`), Rider App (`/rider`) — plus standalone editable HTML/CSS/JS builds under `Dera-Shanwari/` and release ZIPs under `release/`.

---

## 1. Root Cause Analysis: Why Counter Got `"Missing or insufficient permissions."` on Online Order Accept (And Every Fix Applied)

A full end-to-end audit of `firestore.rules`, `AdminDataContext.tsx`, `CounterApp.tsx`, `StaffAccessView.tsx`, and the standalone `Dera-Shanwari/counter/js/` apps identified **7 concrete causes** that could trigger `"Missing or insufficient permissions."` when an authorized Counter Gmail clicked **Accept & Kitchen Print** (or updated/settled an order):

| # | Root Cause Discovered in Code | Where It Occurred | Fix Applied |
|---|---|---|---|
| **1** | **Counter `Accept & Kitchen Print` jumps `pending → preparing` directly**, while `firestore.rules` required `(updateOrderStatus \|\| updateOrderInfo)` even when `acceptOrders` was enabled, and only checked `acceptOrders` for `pending → accepted` (not `pending → preparing`). | `firestore.rules` (`orders/{orderId}` Counter branch 1) & `CounterApp.tsx` | Updated `firestore.rules` so `pending → accepted` and `pending → preparing` are cleanly authorized directly by `isCounterActionAllowed('acceptOrders')`, while subsequent stage transitions use `updateOrderStatus` / `updateOrderInfo`. |
| **2** | **Role-switch granular permissions bug in Admin Staff Access Control**: when toggling a role **off** (e.g., changing a Waiter/Rider/Accountant to Counter), `toggleRoleOption` did not recompute `granularPerms`, leaving `acceptOrders: false` / `updateOrderStatus: false` saved on `authorizedEmails/{email}` while still allowing Counter Portal entry. | `src/components/StaffAccessView.tsx` (`toggleRoleOption`) | Fixed `toggleRoleOption` to recompute default granular permissions via `buildDefaultPermissionsForRoles(...)` whenever roles are added **or** removed. |
| **3** | **Stale `localStorage` session & cached Admin orders leaking into Counter**: `logout()` did not clear `orders` state or the `localStorage` workspace snapshot (`dera_shanwari_workspace_snapshot_v1`), and `isCounterStaff` did not require `user && user.emailVerified`. If the Owner switched accounts or placed a test Customer order (which signs in anonymously via `signInAnonymously`), Counter UI could display cached orders while Firestore denied `getDoc`/`tx.update`. | `src/context/AdminDataContext.tsx` & `src/lib/localCache.ts` | Added `clearWorkspaceSnapshot()`, cleared `orders`/sensitive state and workspace snapshot on `logout()` and live revocation, and enforced `Boolean(user && user.emailVerified)` inside `isCounterStaff`. |
| **4** | **Standalone Counter App `publicOrderTracking` schema mismatch (100% guaranteed failure)**: `orders.js`, `pos.js`, `tables.js`, and `riders.js` wrote `{ orderId, orderNumber, orderType, status, updatedAt }` to `publicOrderTracking/{id}` inside the same `writeBatch`/`runTransaction` as `orders/{id}`. `firestore.rules` (`isValidPublicTracking`) **forbids `orderId`** and **requires `id`, `paymentMethod`, `paymentStatus`, `totalPkr`, `updatedAt`** — causing the entire batch/transaction to fail atomically with `Missing or insufficient permissions.` | `Dera-Shanwari/counter/js/{orders,pos,tables,riders}.js` | Updated all 4 standalone Counter JS modules to write fully schema-compliant `publicOrderTracking` payloads (`id`, `orderNumber`, `orderType`, `status`, `paymentMethod`, `paymentStatus`, `totalPkr`, `updatedAt`). |
| **5** | **Stale `admins/{uid}` fallback vs `authorizedEmails/{email}`**: `syncCrossPortalStaffRecords` updated `admins/{uid}` without syncing `permissions`, and `isCounterActionAllowed` fell back to `admins/{uid}` even when `authorizedEmails/{email}` already existed. | `firestore.rules` & `src/context/AdminDataContext.tsx` | Made `authorizedEmails/{email}` strictly authoritative whenever it exists (`!hasEmailAuthDoc()` guard on fallback), and synced `permissions` into `admins/{uid}` inside `syncCrossPortalStaffRecords`. |
| **6** | **Legacy `orderRevision: 0` & missing `'order_ready'` notification type**: `isValidOrder` rejected legacy orders with `orderRevision: 0`, and `isValidStaffNotification` omitted `'order_ready'` (written by Counter when marking orders READY). | `firestore.rules` (`isValidOrder`, `isValidStaffNotification`) | Lowered `orderRevision` minimum bound to `0` (`0..1000`) and added `'order_ready'`, `'order_accepted'`, `'order_cancelled'` to `isValidStaffNotification`. |
| **7** | **Zero diagnostic context on Counter permission errors**: `CounterApp.tsx` showed bare `"Missing or insufficient permissions."` without indicating whether `acceptOrders`, `updateOrderStatus`, `readOrders`, UID binding, or Google verification failed. | `src/context/AdminDataContext.tsx` & `src/components/CounterApp.tsx` | Added pre-flight granular RBAC validation and explicit diagnostic messages in `transitionOrderStage`, surfaced as red error toasts in `CounterApp`. |

---

## 2. Centralized Dynamic RBAC Architecture

Dera Shanwari uses **Dynamic Role-Based Access Control (RBAC)** backed by Firestore collection `authorizedEmails/{emailLower}` so the Owner **never** needs to edit `firestore.rules` or redeploy rules when adding, updating, suspending, or revoking staff.

### How Dynamic Authorization Works
1. **Single Master Authority:** Only `derashanwariresturantfastfood@gmail.com` (verified via Google Sign-In) can access the Admin Portal and create/edit/suspend/revoke/delete `authorizedEmails/{email}` records.
2. **Email + Firebase Auth UID Binding:**
   - When Admin authorizes a staff Gmail, the backend best-effort resolves its Firebase Auth `uid` via `/api/admin/staff/resolve-uid`.
   - If the employee has not signed in before, `uid` binds automatically on their **first verified Google Sign-In** (Firestore rules restrict staff self-update on `authorizedEmails/{email}` strictly to `['uid', 'photoUrl', 'lastLoginAt', 'lastActivityAt', 'updatedAt']` — staff can **never** alter their own `role`, `roles`, `status`, `active`, or `permissions`).
   - Once bound, `hasBoundUidMatch` ensures only that exact Firebase Auth UID can use that email record.
3. **Instant Live Revocation:**
   - Every staff portal subscribes in real time (`onSnapshot`) to `authorizedEmails/{userEmail}`.
   - If Admin clicks **Suspend**, **Revoke**, or **Delete**, the staff session is terminated immediately on the client, cached workspace data is wiped, and Firestore Security Rules reject any subsequent read/write on the very next request.
4. **11 Granular Permissions (`permissions` map on `authorizedEmails/{email}`):**
   - `readOrders` — Read live incoming and active orders
   - `acceptOrders` — Accept pending online/table orders (`pending → accepted / preparing`)
   - `updateOrderStatus` — Advance order pipeline stages (`preparing → ready → dispatched → delivered → completed`) & cancel/bump active orders
   - `updateOrderInfo` — Edit active order notes, items/add-ons, table moves, print counters
   - `managePos` — Create new Counter POS orders & collect cash/digital payments
   - `manageTables` — Open/manage dining table orders
   - `releaseTables` — Free/clear occupied tables (also lets authorized Waiters release tables)
   - `manageOffers` — Create/edit/publish Daily Offers from Counter
   - `assignRiders` — Assign approved riders to delivery orders
   - `confirmCod` — Reconcile and confirm rider COD cash handover at Counter
   - `viewReports` — View financial reports (Accountant/Owner flag)

---

## 3. Complete Role-by-Role Access Matrix (What CAN ✅ and CANNOT ❌ Be Accessed)

### 3.1 Portal Entry Matrix

| Role (`role` / `roles[]`) | Customer Website (`/`) | Counter Portal (`/counter`) | Waiter Portal (`/waiter`) | Rider Portal (`/rider`) | Admin ERP Portal (`/admin`) |
|---|:---:|:---:|:---:|:---:|:---:|
| **Master Super Admin** (`derashanwariresturantfastfood@gmail.com`) | ✅ Allowed | ✅ Allowed | ✅ Allowed | ✅ Allowed | ✅ **Exclusive Access** |
| **Manager** (`manager`) | ✅ Allowed | ✅ Allowed | ✅ Allowed | ✅ Allowed | ❌ Blocked (Super Admin Only) |
| **Counter / Cashier** (`counter`, `cashier`) | ✅ Allowed | ✅ Allowed | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| **Kitchen** (`kitchen`) | ✅ Allowed | ✅ Allowed | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| **Waiter** (`waiter`) | ✅ Allowed | ❌ Blocked | ✅ Allowed | ❌ Blocked | ❌ Blocked |
| **Rider** (`rider`) | ✅ Allowed | ❌ Blocked | ❌ Blocked | ✅ Allowed | ❌ Blocked |
| **Accountant** (`accountant`) | ✅ Allowed | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked (Super Admin Only) |
| **Customer / Guest** (No staff role) | ✅ Allowed | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked |

> **Multi-Role Support:** A single staff Gmail can hold multiple roles simultaneously (e.g., `['counter', 'waiter']` or `['counter', 'rider']`) and enter every portal corresponding to those assigned roles.

---

### 3.2 Detailed Capabilities: What Each Role CAN ✅ vs CANNOT ❌ Do

#### 1) Master Super Admin (`owner` — `derashanwariresturantfastfood@gmail.com`)
- **CAN Access ✅:**
  - Full Admin ERP dashboard, analytics, sales reports, daily business closing, and PDF archives (`dailyReports`).
  - Staff Access Control (`authorizedEmails`, `admins`, `permissionAuditLogs`, `securityAlerts`): grant, edit roles/granular permissions, approve/reject requests, suspend, revoke, or delete any non-owner staff account.
  - Menu & Catalog management (`menuCategories`, `menuItems`, `menuImages`, `dailyOffers`).
  - Restaurant & Private settings (`publicSettings`, `restaurantSettings`, `restaurantSettings/private` including Delete PIN & opening cash).
  - Full Order management: read, create, update any order (including post-completion emergency override, discounts, refunds, digital payment verification, and **order deletion**).
  - Finance, Accounting & HR: `expenses`, `cashSessions`, `inventoryItems`, `stockMovements`, `suppliers`, `staff`, `attendance`, `khataTransactions`, `customers` (including credit limits).
  - Floors & Tables setup/deletion, Waiter & Rider approval/suspension/deletion, Rider SOS resolution, `backupLogs`, `aiActionLogs`, `auditLogs`.
- **CANNOT Happen ❌ (Self-Protection Locks):**
  - Cannot accidentally suspend, revoke, demote, or delete the Master Super Admin record itself.
  - Cannot assign the `'owner'` role to any non-owner email address.

#### 2) Counter / Cashier / Manager / Kitchen (`counter`, `cashier`, `manager`, `kitchen`)
- **CAN Access ✅ (Subject to Granular Permissions):**
  - Read all incoming & active orders (`orders`, `orders/{id}/events`, `publicOrderTracking`) when `readOrders: true`.
  - **Accept online orders** (`pending → accepted / preparing`) when `acceptOrders: true`.
  - **Advance order stages** (`preparing → ready → dispatched → delivered → completed`), add items to active table orders, transfer tables, bump incomplete orders, reject/cancel active orders, update notes & print counters when `updateOrderStatus: true` or `updateOrderInfo: true`.
  - **Create Counter POS orders** (Dine-In, Takeaway, Delivery), hold/resume sales (`heldSales`), and **collect order payments** (`paidPkr` non-decreasing, transfer balance to Khata) when `managePos: true`.
  - **Manage & clear dining tables** (`tables`, `floors`) and print KOT/Customer Bills (`printJobs`).
  - **Assign approved riders** to delivery orders (`riderAssignments`, `riders.activeOrderId`, `orders.riderId`) when `assignRiders: true`.
  - **Confirm Rider COD cash handovers** (`confirmCod: true`), record shortages/disputes (`needsAdminReview: true`).
  - Read/update `customers` basic profile & Khata balance (cannot alter `creditLimitPkr`), create `khataTransactions`, read/create `notifications` (including `order_ready`), read `riderSOS` & resolve SOS, write `auditLogs` and `deviceSyncState`.
  - Manage **Daily Offers** (`dailyOffers`) **ONLY** if `manager` or `canManageOffers: true` / `permissions.manageOffers: true`.
- **CANNOT Access ❌ (Strictly Enforced in `firestore.rules`):**
  - ❌ **Cannot enter Admin Portal** or read/write `authorizedEmails` of other staff, `admins` list, `permissionAuditLogs`, or `securityAlerts`.
  - ❌ **Cannot delete orders** (delete is Super Admin only).
  - ❌ **Cannot modify completed or cancelled orders** (strictly read-only once completed/cancelled).
  - ❌ **Cannot apply or change discounts (`discountPkr`)**, issue refunds (`refundedPkr` / `paymentStatus: 'refunded'`), or override/verify digital payment proofs (`paymentVerificationStatus`, `paymentVerifiedBy`).
  - ❌ **Cannot edit menu items/categories/prices**, restaurant settings, private settings (`deletePinCode`), or delete floors/tables.
  - ❌ **Cannot access Accounting/Inventory/HR**: `expenses`, `cashSessions`, `inventoryItems`, `stockMovements`, `suppliers`, `staff`, `attendance`, `dailyReports`, `backupLogs`, `aiActionLogs`.
  - ❌ **Cannot modify own role, active status, or permissions**.

#### 3) Waiter (`waiter`)
- **CAN Access ✅:**
  - Read `menuCategories`, `menuItems`, `floors`, `tables`, `restaurantSettings`, and **dine-in orders only** (`orderType == 'dine_in'`).
  - Create new **dine-in orders** (`channel: 'waiter_app'`, `orderType: 'dine_in'`, unpaid & active only).
  - Append add-on items & notes to active dine-in orders (item count and totals must be non-decreasing), mark dine-in orders served, and **transfer an active dine-in order between tables** atomically.
  - Occupy a free dining table (`status: 'occupied'`).
  - Release/free a table **ONLY** during an atomic table transfer OR if Admin explicitly granted `canReleaseTables: true` / `permissions.releaseTables: true`.
  - Create kitchen/table `printJobs`, write `orders/{id}/events`, update own `waiters/{uid}` profile (`name`, `phone`, `photoUrl`, `lastSeenAt`) and own `deviceSyncState`.
- **CANNOT Access ❌:**
  - ❌ **Cannot read or modify Takeaway or Delivery orders** (strictly dine-in only).
  - ❌ **Cannot collect payments, mark orders `paid`, apply discounts, remove/shrink items, reduce bill totals, complete orders, cancel orders, or delete orders**.
  - ❌ **Cannot arbitrarily free an occupied table** (unless `canReleaseTables: true` or performing an atomic table transfer).
  - ❌ **Cannot revert kitchen progress** (`preparing/ready → pending/accepted`).
  - ❌ **Cannot access Admin, Counter POS, Riders, Customers/Khata, Inventory, Expenses, Reports, or Staff Permissions**.

#### 4) Rider (`rider`)
- **CAN Access ✅:**
  - Read **ONLY orders assigned to them** (`orders` where `riderId == request.auth.uid`), their own `riderAssignments`, their own `riders/{uid}` profile, their own `riderSOS` alerts, and `notifications` targeted to them or `'riders'`.
  - Update delivery progression on their assigned active order (`dispatched`, `delivered`, or `completed` ONLY if already online-paid; or escalate `delivery_failed` back to `ready`).
  - Record cash collected from customer (`codCollectedByRiderPkr`, `codCollectionStatus: 'collected_by_rider' | 'submitted_to_counter'`) and update `riderAssignments` status + live GPS coordinates (`lastLat`, `lastLng`, `riderLat`, `riderLng`).
  - Toggle own online/offline status (`isOnline`) once approved, create/resolve own `riderSOS`, write `orders/{id}/events` for assigned orders, and update own `deviceSyncState`.
- **CANNOT Access ❌:**
  - ❌ **Cannot read unassigned orders, other riders' orders, dine-in orders, or takeaway orders**.
  - ❌ **Cannot confirm COD cash handover at Counter** (`cashHandoverStatus: 'received_at_counter'` is strictly forbidden for Riders).
  - ❌ **Cannot change order items, totals, discounts, `riderId`, or payment verification**.
  - ❌ **Cannot print receipts/KOT (`printJobs` blocked)**.
  - ❌ **Cannot approve themselves** (`status` immutable on self-update; new rider profiles start as `pending` unless pre-authorized via `authorizedEmails`).
  - ❌ **Cannot access Tables, Menu management, Customers/Khata, Admin ERP, Inventory, Expenses, or Staff Permissions**.

#### 5) Customer / Guest (`customer_web` — Google Sign-In or Anonymous Auth)
- **CAN Access ✅:**
  - Publicly read `publicSettings`, `menuCategories`, `menuItems`, published `dailyOffers`, `floors`, `tables` (for QR table selection), and `reviews`.
  - Place new online orders (`orders` with `channel: 'customer_web'`, `status: 'pending'`, `paidPkr: 0`, `customerUid == request.auth.uid`, validated math `totalPkr == subtotalPkr - discountPkr + taxPkr + deliveryFeePkr`) and corresponding `publicOrderTracking/{orderId}`.
  - Read **ONLY their own orders** (`customerUid == request.auth.uid`) and live tracking (`publicOrderTracking/{orderId}`).
  - Append QR dine-in add-on items to their own active unsettled dine-in order (strictly non-decreasing items & totals), occupy a free table atomically when placing a QR dine-in order, and resubmit rejected EasyPaisa/JazzCash payment proof on their own order.
  - Create/update/delete their own `customers/{uid}` profile (only if Khata balance is 0) and submit/edit a `reviews` entry **only after** their order is `delivered` or `completed`.
- **CANNOT Access ❌:**
  - ❌ **Cannot read any other customer's orders, phone numbers, addresses, or tracking docs** (`publicOrderTracking` `list` is globally disabled).
  - ❌ **Cannot mark their own order as `paid`, `accepted`, `preparing`, `ready`, or `completed`**.
  - ❌ **Cannot read `restaurantSettings/private`, `authorizedEmails`, `admins`, `printJobs`, `riders`, `waiters`, `khataTransactions`, `expenses`, `inventoryItems`, `cashSessions`, or `dailyReports`**.
  - ❌ **Cannot enter Admin, Counter, Waiter, or Rider portals** (repeated unauthorized attempts are logged to `securityAlerts` for the Owner).

---

## 4. Complete Firestore Collection Security Summary

| Collection | Public / Customer | Waiter | Rider | Counter / Cashier / Manager / Kitchen | Super Admin |
|---|---|---|---|---|---|
| `publicSettings` | Read | Read | Read | Read | Full CRUD |
| `restaurantSettings` | ❌ | Read | ❌ | Read | Full CRUD |
| `restaurantSettings/private` | ❌ | ❌ | ❌ | ❌ | Full CRUD |
| `authorizedEmails` | Own doc `get` (verified) / `pending` request | Own doc `get` + UID/timestamp bind | Own doc `get` + UID/timestamp bind | Own doc `get` + UID/timestamp bind | Full CRUD (except self-revoke/delete) |
| `admins` | Own doc `get` | Own doc `get` | Own doc `get` | Own doc `get` (+ counter self-delete) | Full CRUD |
| `permissionAuditLogs` | ❌ | ❌ | ❌ | ❌ | Read & Create (append-only) |
| `auditLogs` | ❌ | ❌ | ❌ | Create (own email) | Read & Create (append-only) |
| `securityAlerts` | Own alert doc create/increment | Own alert doc create/increment | Own alert doc create/increment | Own alert doc create/increment | Full CRUD |
| `menuCategories` / `menuItems` | Read | Read | Read | Read | Full CRUD |
| `dailyOffers` | Read (published only) | Read (published only) | Read (published only) | Read all; Write only if `canManageOffers` | Full CRUD |
| `floors` | Read | Read | Read | Read | Full CRUD |
| `tables` | Read; QR occupy free table | Read; occupy / transfer / (free if `canReleaseTables`) | Read | Read; Create/Update (occupy & free) | Full CRUD |
| `orders` | Create own `customer_web`; Read own; QR add-on; proof resubmit | Read/Create/Update active `dine_in` only (non-decreasing) | Read/Update assigned delivery only | Read (`readOrders`); Create (`managePos`); Scoped Update (`acceptOrders`, `updateOrderStatus`, `assignRiders`, `confirmCod`) — **NO delete** | Full CRUD (incl. Delete) |
| `orders/{id}/events` | Create own QR/proof events | Read & Create | Read & Create (assigned) | Read & Create | Read & Create (append-only) |
| `publicOrderTracking` | `get` own; Create `pending`; QR add-on / proof update | Read/Create/Update active `dine_in` | `get` & GPS/status update (assigned) | `get`, Create, Update (schema-validated) | Full CRUD |
| `printJobs` | ❌ | Read/Create/Update | ❌ | Read/Create/Update | Full CRUD |
| `heldSales` | ❌ | ❌ | ❌ | Full CRUD | Full CRUD |
| `customers` | Own `customers/{uid}` CRUD | ❌ | ❌ | Read; Create (`creditLimitPkr: 0`); Update (no limit edit) | Full CRUD |
| `khataTransactions` | ❌ | ❌ | ❌ | Read & Create (append-only) | Read & Create (append-only) |
| `reviews` | Read; Create/Update own delivered order review | Read | Read | Read | Full CRUD |
| `waiters` | ❌ | Own profile CRUD (status locked) | ❌ | Read | Full CRUD |
| `riders` | ❌ | ❌ | Own profile CRUD (status locked) | Read; Update `activeOrderId` only | Full CRUD |
| `riderAssignments` | ❌ | ❌ | Read & Update own (cannot set `received_at_counter`) | Read, Create, Update | Full CRUD |
| `riderSOS` | ❌ | ❌ | Own SOS Read/Create/Resolve | Read, Create, Update | Full CRUD |
| `notifications` | ❌ | ❌ | Read/Create/Mark-Read own | Read, Create, Update (`order_ready`, etc.) | Full CRUD |
| `deviceSyncState` | ❌ | Own device CRUD | Own device CRUD | Read, Create, Update | Full CRUD |
| `inventoryItems`, `stockMovements`, `suppliers`, `expenses`, `cashSessions`, `staff`, `attendance`, `dailyReports`, `backupLogs`, `aiActionLogs` | ❌ | ❌ | ❌ | ❌ | Full CRUD |

---

## 5. Complete End-to-End Application Workflows

### Workflow A — Online Delivery / Takeaway Order (Customer → Counter → Kitchen → Rider → COD → Completed)
1. **Customer Website (`/`)**:
   - Customer browses `menuItems` & published `dailyOffers`, selects variants, adds items to cart.
   - At checkout, Customer enters Name, Phone, Order Type (`delivery` / `takeaway` / `dine_in`), Address + optional GPS pin (`locationMapUrl`), and Payment Method (`Cash on Delivery`, `EasyPaisa`, `JazzCash`, `Bank Transfer`).
   - `ensureCustomerAuthUid()` signs the guest in anonymously (or uses their Google Auth UID).
   - Writes `orders/{orderId}` (`channel: 'customer_web'`, `status: 'pending'`, `customerUid: uid`) and `publicOrderTracking/{orderId}`.
   - Customer immediately gets a live Order Tracker listening to `publicOrderTracking/{orderId}`.
2. **Counter Portal (`/counter`) — Orders Pipeline (Non-Table Orders Only)**:
   - Authorized Counter Gmail signs in with Google → real-time `onSnapshot` receives the new Delivery/Takeaway order in **Orders Pipeline → New** (note: Dine-In table orders stay strictly in **Tables**, never in Orders Pipeline).
   - Operator clicks **Accept & Kitchen Print**:
     - Pre-flight RBAC verifies `acceptOrders` permission.
     - Atomic `runTransaction` validates the order state and transitions `status: 'pending' → 'preparing'`, `operationalState: 'PREPARING'`, sets `acceptedAt`, `acceptedBy`, `preparationStartedAt`, increments `orderRevision`.
     - Updates `publicOrderTracking/{orderId}`, appends an audit entry to `orders/{orderId}/events`, and dispatches a Kitchen Ticket (KOT) via RawBT thermal printer or Browser Print (`printJobs`).
   - When cooking finishes, Counter clicks **Mark Ready** (`status → 'ready'`, logs `order_ready` notification).
3. **Rider Dispatch & Delivery (`/rider`)**:
   - Counter selects an approved online Rider and clicks **Assign Rider** (`assignRiders` permission) → transaction creates `riderAssignments/assign_{orderId}`, sets `orders.riderId`, `riders.activeOrderId`, and updates `publicOrderTracking`.
   - Rider opens Rider App (`/rider`), sees the assigned delivery, navigates via Google Maps pin, and updates milestones: **Accepted → Arrived at Restaurant → Picked Up (`dispatched`) → Arrived at Customer → Delivered (`delivered`)**.
   - Rider's live GPS updates `riders/{uid}` and `publicOrderTracking/{orderId}` so both Counter and Customer can track delivery progress.
4. **COD Cash Collection & Handover**:
   - For Cash on Delivery, Rider collects cash from the customer (`codCollectionStatus: 'collected_by_rider' → 'submitted_to_counter'`). The Rider **cannot** self-confirm counter receipt.
   - At the Counter, operator opens **COD Collect** tab, counts cash, and clicks **Confirm Handover** (`confirmCod` permission):
     - If full amount matches: `codCollectionStatus: 'received_at_counter'`, `paymentStatus: 'paid'`, `status: 'completed'`.
     - If short/disputed: `codCollectionStatus: 'disputed'`, `needsAdminReview: true`, `codShortagePkr` logged for Admin oversight.
   - Once `delivered` or `completed`, Customer can submit a star rating & review (`reviews`).

---

### Workflow B — Dine-In Table Order Lifecycle (Strict Table-Order Isolation)
1. **Order Creation (Waiter App, Counter POS, or Customer QR Scan)**:
   - Waiter (`/waiter`), Counter (`/counter`), or Customer QR (`/`) selects a free table (`tables/{tableId}`).
   - Order is created with `orderType: 'dine_in'`, `tableId`, `tableLabel`, `guestCount`, and the table is marked `status: 'occupied'`, `activeOrderId: orderId`.
   - **Strict Isolation Rule:** Dine-in table orders appear **ONLY inside the Tables view** (never cluttering the Delivery/Takeaway Orders Pipeline).
2. **Add-On Rounds**:
   - Clicking an occupied table in Counter or Waiter opens its active bill → staff can add extra dishes (`+ Add Items`), which atomically appends to `items`, recalculates `subtotalPkr`/`totalPkr`, logs `lastAddOnItems`, and prints an Add-On KOT.
3. **Table Transfer**:
   - Waiter or Counter can move an active dine-in order to another free table in a single atomic Firestore transaction (frees source table, occupies destination table, updates `order.tableId` & `lastTableTransfer*`).
4. **Bump Incomplete (Exception Handling)**:
   - Individual occupied tables can be flagged **Bump** (e.g., customer walked out / issue) with a mandatory reason → sets `bumpedIncomplete: true`, `operationalState: 'BUMPED_INCOMPLETE'` and logs for Admin review.
5. **Bill Print, Cash Collection & Table Clear**:
   - Counter prints final customer bill, collects Cash / EasyPaisa / JazzCash (or transfers remaining balance to Customer Khata), and marks **Paid & Clear Table** → atomically sets `orders.status: 'completed'`, `paymentStatus: 'paid'`, updates `publicOrderTracking`, and frees the table (`tables.status: 'free'`, `activeOrderId: ''`).

---

### Workflow C — Staff Authorization, Instant Revocation & Security Alerts
1. **Granting Access (Admin → Staff Access Control)**:
   - Master Super Admin enters an employee's Gmail, Name, selects one or more roles (`counter`, `cashier`, `kitchen`, `waiter`, `rider`, `manager`, `accountant`), toggles optional flags (`canManageOffers`, `canReleaseTables`) and fine-tunes any of the 11 granular permissions, then clicks **Save**.
   - Record is saved to `authorizedEmails/{email}`, audited in `permissionAuditLogs`, and synced to `waiters`/`riders`/`admins` if linked UIDs exist.
2. **Employee Sign-In**:
   - Employee opens Customer Website → Settings → **Staff Portals** (or direct URL `/counter`, `/waiter`, `/rider`) and signs in with Google.
   - Portal checks `authorizedEmails/{email}` → binds Firebase Auth `uid` on first login → unlocks assigned portal immediately.
3. **Unauthorized Attempt Escalation**:
   - If an unauthorized Gmail clicks a staff portal or signs into a portal they lack roles for, entry is blocked and `reportUnauthorizedAccessAttempt` records/increments `securityAlerts/sec_{uid}_{portal}`, escalating repeated attempts to the Admin Security Alerts panel.
4. **Instant Revocation**:
   - Admin clicks **Suspend**, **Revoke**, or **Delete** → employee's live `onSnapshot` listener kicks them out immediately, clears cached orders/sessions, and Firestore rules deny all further operations.

---

### Workflow D — Admin ERP Oversight & Daily Closing
- **Dashboard & Operations Monitoring:** Live KPIs, overdue kitchen alarms, bumped incomplete orders resolution, and online device sync heartbeats (`deviceSyncState`).
- **Digital Payment Verification:** Admin reviews EasyPaisa/JazzCash Transaction IDs and proof screenshots (`paymentVerificationStatus: 'pending_verification' → 'verified' | 'rejected'`).
- **Inventory, Suppliers, Expenses & Cash Sessions:** Stock movements, vendor ledger, daily expenses, opening/closing cash reconciliation, staff payroll/attendance.
- **Business Day Closing & Backup:** Archives daily summary into `dailyReports`, downloads PDF report, and logs backups in `backupLogs`.

---

## 6. Owner Troubleshooting Checklist (If a Counter User Ever Sees a Permission Warning)

If a Counter operator sees a permission error on an online order, verify these **4 items in Admin → Staff Access Control**:
1. **Status is `ACTIVE`** (not `pending`, `suspended`, or `revoked`).
2. **Role includes one of**: `counter`, `cashier`, `manager`, or `kitchen`.
3. **Granular Permissions enabled**: ensure **Read Orders (`readOrders`)**, **Accept Orders (`acceptOrders`)**, and **Update Order Status (`updateOrderStatus`)** are all checked ✅ (re-save the staff record if it was previously converted from Waiter/Rider).
4. **Correct Google Sign-In on Counter Device**: on the Counter phone/PC, open Counter Profile → verify the signed-in email matches the authorized Gmail exactly (if the device was just used to place a Guest Customer test order, click **Sign Out** and sign back in with the Counter Gmail).
