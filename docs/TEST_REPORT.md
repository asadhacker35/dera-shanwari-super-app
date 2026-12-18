# Dera Shanwari Super App — Test & Verification Report

**Report Date:** 2026-12-18  
**Repository:** `dera-shanwari-super-app`  
**Firebase Project ID:** `gen-lang-client-0720723059`  
**Firestore Enterprise Database ID:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` (`asia-south1`)

---

## 1. Automated Verification Results (Actually Executed)

Every check below was executed directly in this environment against the current codebase:

| Verification Gate | Command | Result | Details |
| --- | --- | --- | --- |
| **TypeScript Static Type Check** | `npm run lint` (`tsc --noEmit`) | **PASS** | `0` TypeScript errors across `src/` and `server.ts` |
| **Production Build & PWA Bundle** | `npm run build` | **PASS** | Vite production bundle + Workbox PWA (`22` precached entries, `sw.js`, `manifest.webmanifest`) |
| **Automated Unit & Integration Suite** | `npx tsx --test tests/*.test.ts tests/**/*.test.ts` | **PASS (89 / 89)** | `0` failed, `0` skipped across all 10 test suites |
| **Live Browser Mobile E2E (`390×844`)** | Local production preview (`vite preview`) | **PASS** | Verified Customer App, navigation, cart, Daily Offers, Settings, strict staff auth gates, and PWA manifest |

---

## 2. Automated Test Suite Breakdown (`89 / 89 PASS`)

| Test File | Verified Scope |
| --- | --- |
| `tests/aiAgent.test.ts` | AI assistant query parsing, restaurant domain guardrails, and safe response formatting |
| `tests/ecosystemUpgrades.test.ts` | Unified Super App routing, legacy compatibility, and cross-portal contract checks |
| `tests/operationsSystem.test.ts` | Order state machine (`NEW -> PREPARING -> READY -> DISPATCH -> CASH DUE -> COMPLETED`), document ref separation (`doc.id` vs `orderNumber`), and terminal locks |
| `tests/integration/brandingAndSecurity.test.ts` | Branding integrity, zero-print isolation in `CustomerApp.tsx` and `RiderApp.tsx`, and security invariants |
| `tests/menu/categories.test.ts` | 5 primary food categories (`Fast Food`, `Tandoor`, `Bar Food`, `BBQ`, `Pakistani Food` + `Karahi` subcategory) and idempotent categorization |
| `tests/payment/creditKhata.test.ts` | Customer credit limits (`creditLimitPkr`), Khata balance enforcement, over-limit PIN override, and immutable `khataTransactions` |
| `tests/payment/paymentLedger.test.ts` | Split/partial payments, remaining balance calculation, payment status normalization, and PIN-protected reversals |
| `tests/sync/offlineSync.test.ts` | IndexedDB outbox priority ordering (`orders -> payments -> customers -> rider -> tables -> logs`), idempotency keys, backoff, and 6-state sync evaluation |
| `tests/unit/rawbtPrintEngine.test.ts` | RawBT ESC/POS engine, all 5 receipt templates (Customer, KOT without financials/PII, Waiter, Counter POS, Rider Slip), paper widths (`56mm`/`58mm`/`80mm`/custom), duplicate-print guard, controlled reprint, and role print gating |
| `tests/unit/securityRulesAndRoles.test.ts` | Multi-role Gmail RBAC (`roles[]`, `canManageOffers`, `canReleaseTables`), real-time revocation semantics, Daily Offers price/expiry validation (`isOfferCurrentlyValid`, `resolveValidatedOfferPrice`), and rules invariants |

---

## 3. Live Browser E2E Verification (`390×844` Mobile Viewport)

Executed against the local production build preview:

- **Root `/` Customer App**: Loaded cleanly at `390×844` with zero uncaught runtime errors.
- **Bottom Navigation Bar**: Verified `HOME | CART | OFFERS | SETTINGS` tabs render and switch views smoothly.
- **Home → Cart Flow**: Added menu item from Home, confirmed Cart badge updates, itemized line renders, and PKR total calculates accurately.
- **Daily Offers Tab (`OFFERS`)**: Rendered Offers view cleanly with active/empty state handling and offline cache support.
- **Settings Panel (`SETTINGS`)**: Rendered restaurant settings, WhatsApp/helpline info, and discreet **Staff Portal** entry links.
- **Strict Staff Portal Auth Gates**: Verified `/admin`, `/counter`, `/waiter`, and `/rider` all enforce Google Sign-In gates and block unauthenticated access to operational data.
- **PWA Manifest**: Verified `/manifest.webmanifest` returns HTTP `200` with valid JSON metadata.

---

## 4. Scenarios NOT Executed Live in Sandbox (Owner Verification Required)

In the spirit of complete honesty, the following integration scenarios **could not be executed live** inside this isolated remote Linux sandbox and must be verified by the Owner on physical devices / live Firebase:

| Scenario Category | Why Not Executed in Sandbox | Owner Verification Steps |
| --- | --- | --- |
| **1. Physical RawBT Thermal Printing (Android Bluetooth / USB OTG / Wi-Fi LAN TCP)** | Sandbox has no Android device, Bluetooth radio, USB OTG bus, or physical ESC/POS printer | 1. Install **RawBT** (`ru.a402d.rawbtprinter`) on Counter & Waiter Android tablets.<br>2. Pair 58mm/80mm printer (see [PRINTING_RAWBT_SETUP.md](PRINTING_RAWBT_SETUP.md)).<br>3. Print all 5 templates (Customer Bill, KOT, Waiter Table Order, Counter POS Receipt, Rider Slip) and confirm KOT hides prices/PII, status reports `sent_to_rawbt`, duplicate tap is blocked, and explicit Reprint prints `REPRINT`.<br>4. Turn off Wi-Fi and confirm offline RawBT printing + IndexedDB `dera_shanwari_print_history_v1` persistence. |
| **2. Live Multi-Account Google OAuth RBAC (4 Distinct Staff Gmail Accounts vs. Production Firestore)** | Remote sandbox cannot perform interactive Google OAuth sign-ins across 4 real staff Gmail accounts | 1. Sign in as Owner (`derashanwariresturantfastfood@gmail.com`) at `/admin` -> **Staff Access**.<br>2. Authorize 4 test Gmail accounts: Counter (`canManageOffers: true`), Waiter (`canReleaseTables: false`), Rider (`rider`), and Multi-role (`counter` + `waiter`).<br>3. Confirm each account can open only its permitted routes and is blocked from `/admin`.<br>4. Revoke one active account and confirm real-time lockout + Firestore write denial. |
| **3. Live Production Cloud Functions (`setStaffAccess`, `onOrderStatusChangeAudit`)** | `functions/` is staged locally pending Owner approval for Blaze billing & API enablement (`cloudfunctions`, `cloudbuild`, `run`, `artifactregistry`) | 1. Enable required APIs and confirm Blaze billing (see [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)).<br>2. Deploy `firebase deploy --only functions --project gen-lang-client-0720723059`.<br>3. Call `setStaffAccess` via Admin Staff Access UI and verify custom claims + `permissionAuditLogs` entry.<br>4. Transition an order status and verify server-written event under `orders/{orderId}/events`. |
| **4. Production Rules Release (`firestore.rules` & `storage.rules`)** | Rules are staged locally pending explicit Owner approval | 1. Review `firestore.rules` and `storage.rules`.<br>2. Deploy with `firebase deploy --only firestore:rules,firestore:indexes,storage --project gen-lang-client-0720723059`.<br>3. Upload a Daily Offer image (`< 5 MB`) from an authorized account and verify public visibility on `/`. |
