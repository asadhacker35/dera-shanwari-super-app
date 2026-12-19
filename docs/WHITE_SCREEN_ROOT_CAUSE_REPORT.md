# Dera Shanwari Super App — White Screen, Caching & Permission Repair Report

## 1. Root Causes Identified

1. **Runtime Crash on Cached Startup (`Cannot read properties of undefined (reading 'replace')`)**
   - `AdminDataContext` hydrated `orders`, `printJobs`, `customers`, `khataTransactions`, and `riderAssignments` from `localStorage` (`initialSnapshot`) without running them through `normalizeOrderDoc`.
   - Legacy or partially cached documents missing `channel`, `orderType`, `orderNumber`, `jobType`, or `tableId` triggered uncaught `.replace(...)` exceptions inside `DashboardView`, `OrdersView`, `DepartmentSalesView`, `KdsAndPrintView`, `CustomersView`, `OperationsMonitoringView`, `StaffAccessView`, `StaffAndRidersView`, `CounterApp`, `CustomerApp`, `RiderApp`, `ReceiptScannerModal`, and receipt formatters (`printer.ts`, `rawbtPrint.ts`), hitting the white-centered `ErrorBoundary` fallback ("Application Recovery").

2. **Conflicting Service Workers & Stale Bundle Pinning**
   - `vite-plugin-pwa` generated `sw.js` with `injectRegister: 'auto'` alongside manual registration of `./sw-notifications.js` in `src/main.tsx`.
   - Because `vite.config.ts` outputs fixed filenames (`app.js`, `style.css`), old Cache-First code asset handling in `sw-notifications.js` (`v10`) and Firebase Hosting defaults could serve stale JS/CSS after deployments, mismatched against updated chunks/manifests.

3. **Subdirectory Path Routing Reset (GitHub Pages vs Firebase Hosting)**
   - `vite.config.ts` PWA manifest used root-absolute icon/start URLs (`/pwa-*.png`, `/?app=super`, `/`) in dual mode, and `switchMode()` in `src/App.tsx` overwrote `url.pathname = '/'`, breaking subdirectory deployments (e.g., `/<repo>/`).

4. **Missing Visible Startup Recovery Guard**
   - If module scripts or assets failed before React mounted, `#root` remained an empty white container with no diagnostic or cache-reset recovery action.

5. **Firebase Permission & Operational Sync Bugs**
   - **Customer Settings (`permission-denied`)**: `CustomerApp.tsx` subscribed to `restaurantSettings/default` (restricted to authenticated operational staff in `firestore.rules`) instead of `publicSettings/default`, and `AdminDataContext.tsx` did not automatically sync sanitized operational settings to `publicSettings/default` or partition private keys (`deletePinCode`, `openingCashPkr`, `lastDayClosedAt`, `riderCommissionText`) into `restaurantSettings/default/private/config`.
   - **Pre-authorized Waiter Downgrade**: `AdminDataContext.tsx` could overwrite a Waiter pre-authorized via `authorizedEmails` back to `status: 'pending'` if no `waiters/{uid}` document existed yet.
   - **Rider FCM Schema Mismatch**: `RiderApp.tsx` assigned the `{token, reason}` return object of `registerWebPushFcmToken()` directly as `fcmToken`, violating `firestore.rules` string validation.
   - **Waiter Round Add-on Print Delay**: `WaiterApp.tsx` sequentially awaited Firestore table/order/event writes before invoking `handleDirectPrintOrder` for add-on rounds.

---

## 2. Modified & Added Files

- `/vite.config.ts` — Disabled automatic VitePWA SW registration (`injectRegister: false`), enabled `selfDestroying: true` on `/sw.js` to uninstall legacy Workbox workers, and switched manifest URLs/icons to relative `./` paths.
- `/firebase.json` — Added `no-cache, no-store, must-revalidate` + `Service-Worker-Allowed: /` for `/sw-notifications.js` (alongside `/sw.js`, `/manifest.webmanifest`, `/index.html`) and `no-cache, must-revalidate` for `.js`/`.css` assets.
- `/public/sw-notifications.js` — Incremented `APP_CACHE_NAME` to `'dera-offline-app-v11'` and `MEDIA_CACHE_NAME` to `'dera-media-cache-v5'`, cleaned obsolete caches on `activate`, added Network-First (`cache: 'no-cache'`) handling for `.js`/`.mjs`/`.css`/`.html`/`manifest.webmanifest` with offline fallback, bypassed SW scripts from cache, and preserved custom `push` / `notificationclick` handlers.
- `/src/main.tsx` — Kept `./sw-notifications.js` (`updateViaCache: 'none'`) as the sole authoritative Service Worker, actively unregisters competing non-`sw-notifications.js` workers, clears `dera_chunk_reloaded` on mount, and includes a "Clear Cache & Reload" startup catch UI.
- `/index.html` — Added visible initial `"Loading Dera Shanwari..."` content inside `#root` plus global `bootGuard` handling (`vite:preloadError`, script load errors, runtime errors, unhandled rejections, and 10s boot timeout) rendering **"Startup Recovery"** with **Clear Cache & Reload**.
- `/src/App.tsx` — Updated `switchMode()` to preserve `window.location.pathname` subdirectory base using `?mode=...` query parameters.
- `/src/components/ErrorBoundary.tsx` — Added **Clear Cache & Reload** recovery action clearing Service Worker registrations and Cache Storage alongside app reload.
- `/src/lib/orderNormalizer.ts` *(new)* — Pure crash-safe `formatEnumLabel()` and `normalizeOrderDoc()` utilities ensuring safe defaults for legacy/partial order records.
- `/src/context/AdminDataContext.tsx` — Hydrated cached `initialSnapshot` arrays safely, partitioned `restaurantSettings/default` operational/private/public writes + added Admin listener for `restaurantSettings/default/private/config` + auto-sync to `publicSettings/default`, preserved active `authorizedEmails` Waiter status, and guarded `order.tableId.replace`.
- `/src/components/CustomerApp.tsx` — Switched public settings listener to `publicSettings/default` and guarded enum `.replace()` calls.
- `/src/components/RiderApp.tsx` — Destructured `{token}` from `registerWebPushFcmToken()` and guarded `.replace()` calls.
- `/src/components/WaiterApp.tsx` — Fired add-on round table/order/event updates non-blocking so `handleDirectPrintOrder` executes immediately.
- `/src/components/DashboardView.tsx`, `/src/components/OrdersView.tsx`, `/src/components/DepartmentSalesView.tsx`, `/src/components/KdsAndPrintView.tsx`, `/src/components/CustomersView.tsx`, `/src/components/OperationsMonitoringView.tsx`, `/src/components/StaffAccessView.tsx`, `/src/components/StaffAndRidersView.tsx`, `/src/components/CounterApp.tsx`, `/src/components/ReceiptScannerModal.tsx`, `/src/lib/printer.ts`, `/src/lib/rawbtPrint.ts` — Guarded `.replace()` formatting calls against undefined/non-string values.
- `/.env.example` — Formatted empty template keys as `=""` with no secrets.
- `/tests/aiAgent.test.ts` & `/tests/unit/whiteScreenAndCaching.test.ts` *(new)* — Updated rule/cache assertions and added 7 dedicated unit tests for normalization, formatters, VitePWA/SW caching, startup recovery, subdirectory routing, and settings/Waiter RBAC sync.

---

## 3. Verification & Test Results

- **TypeScript (`npm run lint` / `tsc --noEmit`)**: Passed with 0 errors.
- **Automated Test Suite (`npx --yes tsx --test tests/*.test.ts tests/*/*.test.ts`)**: 111 / 111 tests passed (0 failed, 0 skipped).
- **Production Build (`npm run build`)**: Succeeded cleanly (`dist/index.html`, `dist/404.html`, `dist/.nojekyll`, `dist/manifest.webmanifest`, `dist/app.js`, `dist/style.css`, `dist/sw-notifications.js`, self-destroying `dist/sw.js`).
- **Live Browser & Production Verification (Playwright Chromium)**:
  - Verified all 5 portals (`Customer`, `Admin`, `Counter`, `Waiter`, `Rider`) on desktop (`1440x900`) and mobile (`390x844`) with 0 page/console errors and 0 horizontal overflow.
  - Injected corrupted legacy `localStorage` snapshot (`channel`, `orderType`, `orderNumber` missing) — verified Admin boots with zero `.replace` errors.
  - Verified subdirectory deployment (`/dera-super-app/`): all `./` JS/CSS/manifest/SW assets loaded `200 OK`, legacy `sw.js` auto-unregistered, `dera-offline-app-v10` cleaned up in favor of `dera-offline-app-v11`, offline reload succeeded cleanly without white screen, portal switching preserved `/dera-super-app/`, and Startup Recovery screen rendered properly.
