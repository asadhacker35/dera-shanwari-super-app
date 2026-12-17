# Changelog

## [2.0.0] - 2026-12-14

### Added
- **Per-App Branding & PWAs**:
  - Downloaded original Customer Web logo offline to `public/branding/customer/customer-logo-original.png` + customer PWA icon set.
  - Created custom black/red/gold branding logos, favicons, Apple touch icons, and maskable PWA icons for `counter`, `waiter`, `admin`, and `rider` under `public/branding/<app>/`, synced to Android `res/mipmap-*` launcher resources.
  - Configured `vite.config.ts` to emit per-mode PWA manifests, icons, titles, and theme colors for each `VITE_APP_MODE` (`customer`, `counter`, `waiter`, `rider`, `admin`/`dual`).
- **Counter Payment Ledger & Split/Partial Collection**:
  - Added `src/lib/paymentLedger.ts` (`computeOrderPaymentSummary`, `validatePaymentEntries`, `buildPaymentLedgerEntry`, `buildReversalLedgerEntry`).
  - Upgraded `CounterApp.tsx` with explicit amount collection on new orders, split-method rows (`Cash`, `Card`, `EasyPaisa`, `JazzCash`, `Bank Transfer`), live remaining balance cards, payment-status badges separate from order stages, and PIN-protected payment reversal/refund modal.
  - Updated `src/lib/printer.ts` and `src/lib/rawbtPrint.ts` so customer receipts print full payment breakdowns, Khata transfers, and remaining balance while KOTs omit PII and prices.
- **Customer Credit Limits & Immutable Khata Ledger**:
  - Added `khataTransactions` collection and `evaluateCustomerCreditLimit` / `buildKhataTransactionRecord` helpers.
  - Upgraded `CustomersView.tsx` and `FinanceView.tsx` with Admin credit limits, suspend toggle, Global Khata Ledger tab (Daily/Monthly/All filter), partial/full repayments, Owner/Admin PIN override on limit breach, and downloadable Khata Statement PDF (`downloadCustomerKhataStatementPdf`).
- **Offline Queue & Truthful Sync Health**:
  - Extended `src/lib/offlineQueue.ts` and `AdminDataContext.tsx` to queue and transactionally replay `payment_collect` and `khata_tx` with exponential backoff and truthful `offline` / `pending_sync` / `syncing` / `synced` / `sync_failed` indicators.
- **5 Primary Food Categories + Karahi Subcategory**:
  - Standardized `MENU_PRIMARY_CATEGORIES` (`Fast Food`, `Tandoor`, `Bar Food`, `BBQ`, `Pakistani Food` + `Karahi` subcategory) across `src/types.ts`, `CounterApp.tsx`, `WaiterApp.tsx`, `MenuAndMigrationView.tsx`, and `DepartmentSalesView.tsx`.
  - Created idempotent migration script `database/migrations/normalizeMenuCategories.ts` and Admin Uncertain Category Review Queue.
- **Automated Tests & Documentation**:
  - Added `tests/payment/paymentLedger.test.ts`, `tests/payment/creditKhata.test.ts`, `tests/sync/offlineSync.test.ts`, `tests/menu/categories.test.ts`, and `tests/integration/brandingAndSecurity.test.ts`.
  - Added documentation in `docs/` (`deployment-guide.md`, `firebase-setup.md`, `pwa-installation.md`, `payment-workflow.md`, `offline-sync.md`, `testing-report.md`).

### Changed
- Hardened and deployed `firestore.rules` and `database/firestore.rules` enforcing immutable `khataTransactions`, Admin-only `creditLimitPkr` mutations, and role-scoped access.
- Cleared placeholder values in `.env.example` to blank strings (`""`) and updated `.gitignore` to exclude env files, caches, and release archives.
