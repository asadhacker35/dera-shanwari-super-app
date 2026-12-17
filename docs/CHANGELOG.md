# Changelog — Dera Shanwari Operations Upgrade

## 2026-12-15 — Final Operations, RawBT Printing, Atomic Transactions & Cleanup Release

### Core Architecture & Reliability
- Preserved existing Firebase Project (`gen-lang-client-0720723059`) and Firestore Database ID (`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`).
- Standardized unified order lifecycle (`NEW → PREPARING → READY → DISPATCH → CASH DUE → COMPLETED`), Counter 6-queue routing (`new`, `preparing`, `ready`, `dispatch`, `cash_due`, `completed`), and display labels (`Completed — Udhaar Due`, `COD Discrepancy — Admin Review`, `Delivery Failed — Action Required`).
- Hardened and deployed `firestore.rules` with Gmail RBAC allowlists, strict role separation, and atomic-transaction support.
- Added idempotent legacy order normalization (`buildLegacyOrderMigrationPlan` + Admin `"Normalize Legacy Orders"` action) that flags uncertain legacy COD orders into `"Admin Review Queue"` without auto-marking cash paid.

### RawBT Thermal Printing & Strict Role Isolation
- Upgraded `src/lib/rawbtPrint.ts` with Capacitor native `RawbtPrinter` bridge (`isAvailable` + `printBase64`), `58mm`/`80mm` ESC/POS formatting, duplicate-print guard with explicit reprint override, Kitchen KOT PII stripping, and Customer Khata Statement printing.
- Strictly verified zero RawBT/`window.print` code in `CustomerApp.tsx` and `RiderApp.tsx`.

### Role App Upgrades
- **Counter App (`src/components/CounterApp.tsx`):** One-screen 6-queue operations board, dish photos across menu cards, atomic split-payment / Khata settlement, Rider COD handover verification, inline order add-ons & audited edits, KOT/Bill/Both preview modal, and RawBT `58mm`/`80mm` settings.
- **Waiter App (`src/components/WaiterApp.tsx`):** Append-only round add-ons (preserving active kitchen status), 1–6+Custom guests, RED/GREEN live tables, `READY` highlight + `Mark Served`, KOT/read-only active bill preview, and RawBT `58mm`/`80mm` settings.
- **Rider App (`src/components/RiderApp.tsx`):** Escalates failed deliveries directly to `orders/{orderId}` (`needsAdminReview`), clears `riders/{uid}.activeOrderId` on `delivered`/`failed`, guards COD handover against double-submit, displays `ONLINE`/`OFFLINE` + GPS heartbeat age, `Cash to Handover` / `Counter Received ✓`, and `Recent Delivery History`.
- **Admin Dashboard (`OrdersView`, `OperationsMonitoringView`, `CustomersView`, `StaffAndRidersView`):** Added Legacy Normalization trigger, `Admin Review Queue` filter & clearing panel, per-rider unsettled COD order breakdowns, separated `Completed — Udhaar Due` receivables from collected cash, and date-range Khata Statement PDF + RawBT Print.

### Testing, Builds & Repository Cleanup
- Expanded automated test suite to **67 passing tests** (`npx tsx --test tests/*.test.ts tests/**/*.test.ts`).
- Built all 5 Vite targets (`dual`, `counter`, `waiter`, `rider`, `customer`), synced `counter-app/www` and `waiter-app/www`, and refreshed all 6 archives in `release/`.
- Cleaned legacy HTML demos, 9 stale `.zip` archives, 31 old screenshots/prompts, unused assets/docs, and unused `vite-plugin-singlefile` dependency (total workspace reduced from 519 files / 190 MB to 453 files / 148 MB; clean source 396 files / 92 MB).
