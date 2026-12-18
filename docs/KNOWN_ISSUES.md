# Known Issues & Pending Owner-Approved Actions

This document tracks honest current limitations, locally staged infrastructure changes awaiting Owner approval, and post-launch optimization candidates for **Dera Shanwari Super App**.

---

## 1. Pending Owner-Approved Infrastructure Actions

### A. Firestore & Storage Security Rules (Staged Locally — Not Yet Released)
- **Files**: `firestore.rules`, `firestore.indexes.json`, `storage.rules`
- **Status**: Validated locally and tested against unit/security assertions, but **not deployed to production** pending explicit Owner review and approval.
- **Impact Until Released**: New `dailyOffers` Storage rules (`storage.rules`) and updated multi-role `roles[]` / `canManageOffers` / `canReleaseTables` / private PIN isolation rules in `firestore.rules` will not be active in production until the Owner executes:
  ```bash
  firebase deploy --only firestore:rules,firestore:indexes,storage --project gen-lang-client-0720723059
  ```

### B. Cloud Functions (`functions/`) (Staged Locally — Requires Blaze Billing & API Enablement)
- **Files**: `functions/src/index.ts`, `functions/package.json`, `functions/tsconfig.json`
- **Status**: Implemented (`setStaffAccess` callable and `onOrderStatusChangeAudit` trigger) and staged locally, but **not deployed**.
- **Prerequisites**:
  1. Confirm **Blaze (pay-as-you-go) billing** is active on `gen-lang-client-0720723059`.
  2. Owner approval to enable `cloudfunctions.googleapis.com`, `cloudbuild.googleapis.com`, `run.googleapis.com`, and `artifactregistry.googleapis.com`.
- **Impact Until Released**:
  - Staff RBAC changes written directly to `authorizedEmails` still enforce immediately in Firestore rules and client snapshots, but Firebase Auth custom claims (`roles`, `admin`, `canManageOffers`, `canReleaseTables`) and `revokeRefreshTokens()` will not run server-side until `setStaffAccess` is deployed.
  - Storage rules for non-Owner offer managers depend on custom claims set by `setStaffAccess` (the Owner email works immediately via `isOwnerEmail()`).
  - Server-side `onOrderStatusChangeAudit` events under `orders/{orderId}/events` will not fire until deployed.

---

## 2. Hardware & Device Verification Pending

### Physical RawBT Thermal Printer Testing
- **Limitation**: RawBT ESC/POS formatting, Base64 encoding, duplicate-print guard, and role gating are verified by automated unit tests (`tests/unit/rawbtPrintEngine.test.ts`), but **physical printing has not been verified on live Android hardware** in this cloud environment.
- **Action Required**: Owner/Manager must test Bluetooth, USB OTG, and/or Wi-Fi LAN TCP (`POST /api/print/tcp`, port 9100) on target Android Counter and Waiter devices using [docs/PRINTING_RAWBT_SETUP.md](PRINTING_RAWBT_SETUP.md) before full shift cutover.
- **Expected Behavior Note**: RawBT intents are one-way Android handoffs; the app intentionally reports `sent_to_rawbt` rather than falsely claiming physical paper output.

### Android APK Builds
- **Limitation**: Capacitor Android projects (`counter-app/`, `waiter-app/`) and native Rider project (`rider-android/`) cannot be compiled to `.apk` inside this container without Android SDK/Gradle. Build APKs locally in Android Studio or deploy the unified PWA via `derashanwariss.cc.cd`.

---

## 3. Performance & Optimization Candidates

### Vite Main Bundle Size (`> 500 kB`)
- **Observation**: `npm run build` succeeds cleanly (22 precached PWA entries), but Vite flags the primary application chunk as exceeding `500 kB` (minified) because all 5 portals (`CustomerApp`, `AdminLayout`, `CounterApp`, `WaiterApp`, `RiderApp`), `jspdf`, and Maps/AI modules share the main bundle graph.
- **Impact**: First load on slow 3G mobile networks can be further improved; subsequent loads are fast due to Service Worker precaching and immutable `/assets/**` headers.
- **Recommended Follow-Up**: Introduce route-level `React.lazy()` / `Suspense` code splitting per portal (`/admin`, `/counter`, `/waiter`, `/rider`) and dynamic imports for `jspdf` and Google Maps in a follow-up optimization pass.
