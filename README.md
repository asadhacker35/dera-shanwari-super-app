# Dera Shanwari Restaurant Management System

Production multi-app restaurant operations suite for **Dera Shanwari Restaurant & Fast Food** backed by shared Firebase Auth + Cloud Firestore (`gen-lang-client-0720723059`), offline-first IndexedDB + Service Worker sync, RawBT 58mm/80mm ESC/POS thermal printing, and strict server-side RBAC.

---

## Applications Included

| App | Mode (`VITE_APP_MODE`) | Purpose | Branding Folder |
| --- | --- | --- | --- |
| **Customer Web & PWA** | `customer` | Online ordering, live order tracking, delivery GPS pin, WhatsApp & online payments | `public/branding/customer/` |
| **Counter POS & Android** | `counter` | Walk-in/takeaway/delivery POS, split/partial payment collection, Khata credit, KDS & RawBT printing | `public/branding/counter/` |
| **Waiter Terminal & Android** | `waiter` | Table-only dine-in ordering, add-on items, kitchen ticket dispatch (cannot settle bills or free tables) | `public/branding/waiter/` |
| **Admin Operations Web** | `admin` / `dual` | Live monitoring, menu/5-category management, Customer Khata ledger, sales reports, staff RBAC & AI assistant | `public/branding/admin/` |
| **Rider Delivery App** | `rider` | Native Android + Web PWA dispatch board, GPS tracking, COD collection & counter handover | `public/branding/rider/` |

---

## Key Capabilities

1. **Counter Payment Ledger & Remaining Balance**:
   - Live balance engine (`Remaining Balance = Total Bill - Total Valid Payments Received`).
   - Supports full, partial, multi-installment, and split payments across `Cash`, `Card`, `EasyPaisa`, `JazzCash`, and `Bank Transfer`.
   - Immutable `paymentLedger` entries with Owner/Admin PIN-protected reversals and refunds.
   - Distinct normalized payment statuses (`PAID`, `PARTIALLY_PAID`, `UNPAID`, `REFUNDED`, `PARTIALLY_REFUNDED`) tracked independently from order fulfillment stages.
2. **Customer Credit Limits & Khata Ledger**:
   - Enforces `creditLimitPkr` and `khataBalancePkr` against available credit capacity before assigning Khata credit.
   - Over-limit, suspended, and unidentified accounts require Owner/Admin PIN override (`settings.deletePinCode`).
   - Immutable `khataTransactions` ledger supporting partial/full repayments, Daily/Monthly/All filtering, and PDF customer statements.
3. **Offline-First Storage & Truthful Sync**:
   - IndexedDB + `localStorage` outbox (`payment_collect`, `khata_tx`, order/status mutations) with exponential backoff retry (`2s` up to `60s`) and idempotency keys.
   - Honest sync health states: `offline`, `pending_sync`, `syncing`, `synced`, `sync_failed`.
4. **5 Primary Food Categories + Karahi Subcategory**:
   - Standardized catalog classification: `Fast Food`, `Tandoor`, `Bar Food`, `BBQ`, `Pakistani Food` (with `Karahi` subcategory inside `Pakistani Food`), idempotent migration, and Admin Uncertain Category Review Queue.

---

## Quick Start

1. Copy `.env.example` to `.env` and fill your runtime variables (never commit `.env`).
2. Copy `firebase-applet-config.example.json` to `firebase-applet-config.json` (if not present) with your Firebase Web config.
3. Install dependencies and verify:
   ```bash
   npm install
   npm run lint
   npx tsx --test tests/*.test.ts tests/**/*.test.ts
   npm run build
   npm start
   ```

---

## Documentation

- `docs/deployment-guide.md` — GitHub Pages, Express server, and Capacitor Android APK build instructions.
- `docs/firebase-setup.md` — Firestore collections, database ID, security rules deployment, and RBAC setup.
- `docs/pwa-installation.md` — Separate per-app PWA manifests, custom branding icons, and install instructions.
- `docs/payment-workflow.md` — Partial/split payments, payment ledger reversals, Khata credit limits, and RawBT receipts.
- `docs/offline-sync.md` — IndexedDB queue, Service Worker strategy, and transactional replay behavior.
- `docs/testing-report.md` — Verified automated test results and manual/hardware checks.
- `CHANGELOG.md` — Release history and upgrade summary.
