# Firebase & Firestore Architecture Setup Guide

This document describes the production Firebase project, named Firestore Enterprise database, complete collection inventory, Cloud Storage buckets, Cloud Functions, and the non-destructive migration plan for **Dera Shanwari Super App**.

---

## 1. Existing Production Firebase Identifiers

| Resource | Production Value |
| --- | --- |
| **Firebase Project ID** | `gen-lang-client-0720723059` |
| **Firestore Enterprise Database ID** | `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` |
| **Firestore Region** | `asia-south1` |
| **Firebase Auth Domain** | `gen-lang-client-0720723059.firebaseapp.com` |
| **Firebase Storage Bucket** | `gen-lang-client-0720723059.firebasestorage.app` |
| **Hosting Custom Domain** | `derashanwariss.cc.cd` |
| **Bootstrapped Owner Email** | `derashanwariresturantfastfood@gmail.com` (alias: `derashanwarirestaurantfastfood@gmail.com`) |

> **Client SDK Cache Note**: `src/firebase.ts` intentionally initializes Firestore with `memoryLocalCache()` to avoid Firestore v13 IndexedDB internal assertion crashes (`b815`/`ca9`) on mobile Chrome and Android WebViews. Durable offline persistence is handled by dedicated IndexedDB databases (see [OFFLINE_SYNC_DESIGN.md](OFFLINE_SYNC_DESIGN.md)).

---

## 2. Firestore Collections Inventory

| Collection / Path | Purpose & Key Fields | Access Summary |
| --- | --- | --- |
| `dailyOffers` | Time-boxed Daily Offers (`title`, `regularPricePkr`, `discountedPricePkr`, `discountPercent`, `imageUrl`, `startAt`, `expiresAt`, `published`, `available`) | Public read for active published offers; write restricted to Owner, Manager, or Counter staff with `canManageOffers: true` |
| `authorizedEmails` | Staff Gmail RBAC registry keyed by lowercase email (`email`, `name`, `role`, `roles[]`, `canManageOffers`, `canReleaseTables`, `status`, `active`, `uid`, `lastLoginAt`) | Owner/Super Admin write; staff may read their own record |
| `permissionAuditLogs` | Immutable RBAC audit trail (`action`, `targetEmail`, `previousRole`, `newRole`, `previousStatus`, `newStatus`, `actorEmail`, `reason`, `createdAt`) | Append-only by Owner / Cloud Function (`allow update, delete: if false`) |
| `orders` | Authoritative orders (`doc.id` decoupled from display `orderNumber`), items, `paymentLedger[]`, `paidPkr`, `creditTransferredPkr`, `refundedPkr`, `status`, `operationalState`; subcollection `orders/{orderId}/events` for immutable status audit | Staff read/write per role; Customer create-only for online orders |
| `publicOrderTracking` | Sanitized public tracking projection (`orderNumber`, `status`, `estimatedMinutes`, `updatedAt` — zero customer PII) | Public read by tracking ID; staff write only |
| `tables` & `floors` | Dining floor layout and table occupancy (`tableNumber`, `status`, `activeOrderId`, `guestCount`) | Staff read; table creation/occupancy by Waiter/Counter/Admin; **table release** restricted to Admin/Counter or Waiter with `canReleaseTables: true` |
| `customers` | Customer directory and credit profile (`name`, `phone`, `creditLimitPkr`, `khataBalancePkr`, `totalCreditGivenPkr`, `totalRepaidPkr`, `creditStatus`) | Admin & Counter read/write; Waiter & Rider restricted |
| `khataTransactions` | Immutable customer credit & repayment ledger (`customerId`, `orderId`, `type`, `amountPkr`, `balanceAfterPkr`, `actorEmail`, `createdAt`) | Append-only (`allow update, delete: if false`) |
| `printJobs` | Thermal print audit log (`orderId`, `orderRevision`, `jobType`, `requestedByRole`, `channel`, `status`: `queued \| sent_to_rawbt \| printed \| failed`, `isReprint`) | Allowed print roles write; Admin reads in Print Oversight |
| `restaurantSettings` | Operational settings (`restaurantSettings/default`: brand name, address, phone, WhatsApp, printer paper width, receipt template, tax/delivery defaults) | Admin write; staff read |
| `restaurantSettings/default/private/config` | **Isolated private security secrets** (`deletePinCode` for order deletion, refunds, and Khata credit-limit overrides) | Strictly Owner/Admin read & write — completely blocked from public, Customer, Waiter, and Rider clients |
| `publicSettings` | Public-safe storefront metadata (restaurant name, hours, WhatsApp helpline, delivery fee, open/closed flag — zero PINs or private keys) | Public read; Owner/Admin write |
| `menuCategories` & `menuItems` | Standardized 5 primary categories (`Fast Food`, `Tandoor`, `Bar Food`, `BBQ`, `Pakistani Food` + `Karahi` subcategory) | Public read; Owner/Admin write |
| `riderAssignments`, `riderLocations`, `riderDevices`, `deviceSyncState` | Delivery dispatch, live GPS telemetry, FCM tokens, and Counter/Waiter device sync heartbeats | Role-scoped staff access |

---

## 3. Cloud Storage Buckets & Rules (`storage.rules`)

Bucket: `gen-lang-client-0720723059.firebasestorage.app`

| Path | Read Access | Write Access | Constraints |
| --- | --- | --- | --- |
| `/dailyOffers/{offerId}/{fileName}` | Public (`if true`) | Owner, Admin claim, or active `canManageOffers` custom claim | `image/*` MIME type, `< 5 MB` |
| `/menu/{allPaths=**}` | Public (`if true`) | Owner or Admin claim | `image/*` MIME type, `< 5 MB` |
| `/{allPaths=**}` | Denied (`false`) | Denied (`false`) | Default deny |

---

## 4. Cloud Functions (`functions/src/index.ts`)

Runtime: **Node.js 22**, Region: **`us-east1`**, Target DB: **`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`**.

1. **`setStaffAccess` (HTTPS Callable)**:
   - Restricted strictly to verified Owner / Super Admin callers.
   - Validates target email, roles (`1–8` valid roles), and status (`active | suspended | revoked`).
   - Protects primary Owner emails from accidental demotion or revocation.
   - Updates `authorizedEmails/{email}` (preserving legacy `role` alongside additive `roles[]`, `canManageOffers`, and `canReleaseTables`).
   - Syncs Firebase Auth custom claims (`roles`, `canManageOffers`, `canReleaseTables`, `active`, `admin`).
   - Immediately calls `auth.revokeRefreshTokens(uid)` when status is `revoked` or `suspended`.
   - Appends an immutable entry to `permissionAuditLogs`.
2. **`onOrderStatusChangeAudit` (Firestore `onDocumentUpdated` Trigger)**:
   - Watches `orders/{orderId}` on the named Enterprise database.
   - Whenever `status` or `operationalState` changes, appends a tamper-proof `server_status_transition_audit` event under `orders/{orderId}/events`.

---

## 5. Non-Destructive Migration Plan

All schema upgrades introduced for the Super App are **100% additive and backward-compatible**:

1. **Zero Destructive Changes**: No existing collections, documents, or fields are deleted or renamed. Existing production orders, customers, Khata transactions, and menu items continue working untouched.
2. **Additive `authorizedEmails` Fields**:
   - Legacy documents with only single `role: "counter"` continue to work via `resolveEffectiveRoles()` (`src/lib/staffRoles.ts`), which merges legacy `role` and additive `roles[]`.
   - When an Owner edits a staff member, both `role` (deterministic primary role) and `roles[]` (full multi-role array) plus `canManageOffers` and `canReleaseTables` are persisted together.
3. **New `dailyOffers` Collection**:
   - Added as a standalone top-level collection. Customer App gracefully renders an empty state if no offers are published yet.
4. **Private PIN Isolation (`restaurantSettings/default/private/config`)**:
   - Sensitive PINs are stored in the private subdocument while public storefront settings are served from `publicSettings`, preventing any secret leakage to public clients without breaking legacy admin settings reads.
5. **Safe Rollback**:
   - Because all additions are additive, rolling back the frontend or rules never corrupts existing documents.
