# Firebase & Firestore Setup Guide

## 1. Project & Database Identifiers
- **Firebase Project ID**: `gen-lang-client-0720723059`
- **Named Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Owner Emails**:
  - `derashanwariresturantfastfood@gmail.com`
  - `derashanwarirestaurantfastfood@gmail.com`

---

## 2. Core Firestore Collections
- `settings`: Restaurant details, printer paper width, receipt template, tax/delivery defaults, and Admin PIN (`deletePinCode`).
- `authorizedEmails`: Staff Gmail RBAC records (`role`: `owner`, `manager`, `cashier`, `counter`, `waiter`, `kitchen`, `accountant`, `rider`; `status`: `active` / `suspended` / `revoked`).
- `menuCategories` & `menuItems`: Catalog items normalized across the 5 primary categories (`Fast Food`, `Tandoor`, `Bar Food`, `BBQ`, `Pakistani Food`) with `subcategory` (`Karahi`, etc.), `categoryNeedsReview`, and prices.
- `orders`: Authoritative order documents (`doc.id` strictly separate from `orderNumber`), containing itemized line items, `paymentLedger[]`, `paidPkr`, `creditTransferredPkr`, `refundedPkr`, and lifecycle timestamps.
- `customers`: Customer profiles with `creditLimitPkr`, `khataBalancePkr`, `totalCreditGivenPkr`, `totalRepaidPkr`, `lastKhataAt`, and `creditStatus`.
- `khataTransactions`: Immutable credit and repayment audit ledger (`allow update, delete: if false`).
- `riderAssignments`, `riderLocations`, `riderDevices`: Dispatch assignments, GPS telemetry, and FCM device tokens.
- `tables`, `floors`, `heldSales`, `printJobs`, `permissionAuditLogs`, `deviceSyncState`, `publicOrderTracking`.

---

## 3. Deploying Rules & Indexes
Validate rules locally with ESLint:
```bash
npx eslint firestore.rules
```
Deploy via Firebase CLI against project `gen-lang-client-0720723059`:
```bash
firebase deploy --only firestore:rules,firestore:indexes --project gen-lang-client-0720723059
```
`database/firestore.rules` and `database/firestore.indexes.json` mirror the deployed root `firestore.rules` and indexes configuration.
