# Dera Shanwari Operations — Test & Verification Report

**Generated:** 2026-12-15  
**Firebase Project ID:** `gen-lang-client-0720723059` (Preserved)  
**Firestore Database ID:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` (Preserved)

---

## 1. Automated Verification Summary

| Check | Command | Result |
| --- | --- | --- |
| TypeScript Static Type Check | `npm run lint` (`tsc --noEmit`) | **PASS (0 errors)** |
| Firestore Rules Syntax & Lint | `npx eslint firestore.rules` | **PASS (0 errors)** |
| Firestore Rules Live Deployment | `DeployRules` RPC | **DEPLOYED** |
| Unit & Integration Test Suite | `npx tsx --test tests/*.test.ts tests/**/*.test.ts` | **67 / 67 PASS (0 failed)** |
| Vite Build — Admin/Dual (`dual`) | `VITE_APP_MODE=dual npm run build` | **PASS** (`release/Dera-Shanwari-Admin-Web.zip`, 6.0 MB) |
| Vite Build — Counter (`counter`) | `VITE_APP_MODE=counter npm run build` | **PASS** (`counter-app/www` synced + `release/Dera-Shanwari-Counter-App.zip`, 6.0 MB) |
| Vite Build — Waiter (`waiter`) | `VITE_APP_MODE=waiter npm run build` | **PASS** (`waiter-app/www` synced + `release/Dera-Shanwari-Waiter-App.zip`, 6.0 MB) |
| Vite Build — Rider (`rider`) | `VITE_APP_MODE=rider npm run build` | **PASS** (`release/Dera-Shanwari-Rider-App.zip`, 6.0 MB) |
| Vite Build — Customer (`customer`) | `VITE_APP_MODE=customer npm run build` | **PASS** (`release/Dera-Shanwari-Customer-App.zip`, 6.0 MB) |
| Android APK Gradle Builds (`counter-app/android`, `waiter-app/android`, `rider-android`) | `./gradlew assembleRelease` | **NOT RUN** (Java/Gradle/Android SDK unavailable in container; Capacitor web bundles synced cleanly into `www/` and `android/app/src/main/assets/public/`) |

---

## 2. Coverage Highlights (67 Tests)

- **State Machine & 6-Queue Counter Routing:** Verifies `NEW → PREPARING → READY → DISPATCH → CASH DUE → COMPLETED`, `"Completed — Udhaar Due"` display labels, and terminal read-only locks for Counter/Waiter.
- **Document Reference Integrity:** Verifies `doc.id` (`resolveOrderDocId`) stays decoupled from display `orderNumber` (e.g., `DS-2004-578`) and deleted-order handling refreshes state cleanly.
- **RawBT Thermal Printing (58mm & 80mm):** Verifies Capacitor `RawbtPrinter` bridge (`isAvailable` + `printBase64`), ESC/POS `0x1B 0x40` packet encoding, duplicate-print deduplication with explicit reprint override, PII stripping on Kitchen KOT & add-on tickets, and Khata Statement formatting.
- **Payment Ledger, Split Payments & Atomic Khata:** Verifies partial/split installments (`Cash + EasyPaisa`), credit-limit enforcement with Owner/Admin PIN override, immutable ledger entries, and idempotent offline outbox replay.
- **Role Isolation & Zero-Print Guard:** Verifies `CustomerApp.tsx` and `RiderApp.tsx` contain zero RawBT or `window.print` code, Rider pre-accept push strips PII, and `firestore.rules` enforces Gmail allowlist + role separation.
- **Legacy Order Normalization:** Verifies `buildLegacyOrderMigrationPlan` is strictly idempotent and flags uncertain legacy COD orders with `needsAdminReview: true` instead of auto-marking cash paid.

---

## 3. Repository Cleanup Summary

- **Baseline (excl. `node_modules`, `.git`, `backups`):** `519` files / `190 MB`
- **Post-Cleanup Total (excl. `node_modules`, `.git`, `backups`):** `453` files / `148 MB`
- **Post-Cleanup Source Only (excl. `node_modules`, `.git`, `dist`, `release`, `backups`):** `396` files / `92 MB`
- **Removed Artifacts:** `github/` legacy HTML demos, 9 orphaned legacy `.zip` archives (`public/*.zip` and root `*_Source.zip` / `*-github.zip`), 31 superseded prompt/screenshot files in `public/assets/aistudio/`, unused `src/assets/images/dera_rider_app_icon_1797131071864.jpg`, redundant lowercase docs in `docs/`, and unused `vite-plugin-singlefile` dependency.
