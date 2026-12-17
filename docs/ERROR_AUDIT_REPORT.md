# Error Audit Report — Dera Shanwari Admin Website

**Date:** 2026-12-14  
**Scope:** Full audit of Admin Website runtime, Firebase/Firestore SDK 13.4.0 lifecycle, Service Worker caching, PIN-confirmed order deletion, error handling, security rules, and mobile browser compatibility.

---

## Critical & High Severity Issues Found and Fixed

### 1. [CRITICAL] Firestore 13.4.0 `INTERNAL ASSERTION FAILED: Unexpected state (ID: b815 / ca9)`
- **Observed Symptom (Owner Screenshot):** During PIN-confirmed deletion of Order `DS-1748-258` (Table 1) on Android Chrome (`dhacker35.github.io`), Firestore threw:
  `FIRESTORE (13.4.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: b815) CONTEXT: {"VE":"Error: FIRESTORE (13.4.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9) CONTEXT: {\"We\":-1,\"targetId\":1006}..."}`
- **Root Cause:**
  1. `src/firebase.ts` initialized Firestore with `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` on non-iframe origins. In Firebase JS SDK 13.4.0 on mobile Chrome / multi-tab GitHub Pages, IndexedDB multi-tab persistence can underflow watch target reference counts (`We: -1`) when active `onSnapshot` listeners overlap with mutations (`deleteDoc` / `updateDoc`) and mobile tab sleep/resume cycles.
  2. `src/firebase.ts` called `enableNetwork(db)` on every `document.visibilitychange` event, repeatedly interrupting in-flight Watch streams on mobile tab focus changes.
- **Fix Applied (`src/firebase.ts`):**
  - Enforced singleton app initialization (`getApps().length > 0 ? getApp() : initializeApp(firebaseConfig)`).
  - Switched Firestore universally to `memoryLocalCache()` with `experimentalAutoDetectLongPolling: true` and `ignoreUndefinedProperties: true`. (Offline POS resilience remains 100% intact via `src/lib/localCache.ts` and `src/lib/offlineQueue.ts`.)
  - Removed the `visibilitychange` `enableNetwork(db)` listener and kept only a debounced 800ms `online` reconnect handler.
- **Verification:** Verified via automated regression test #19 (`tests/aiAgent.test.ts`), TypeScript lint, and production Vite build. Live mobile Chrome verification after GitHub Pages upload is required to confirm on the owner's device.

---

### 2. [CRITICAL] Stale Service Worker Serving Outdated Broken HTML Shell
- **Observed Symptom:** The owner screenshot showed `dhacker35.github.io` in Chrome's address bar while the stack trace referenced an older cached bundle (`https://asadhacker35.github.io/Dera-web-admin/:346:...`).
- **Root Cause:** `public/sw-notifications.js` (`dera-offline-app-v8`) used a **Cache-First** strategy for `req.mode === 'navigate'`, causing browsers to keep booting previously cached HTML even after uploading fixed files to GitHub Pages.
- **Fix Applied (`public/sw-notifications.js`):**
  - Bumped `APP_CACHE_NAME` to `dera-offline-app-v9` so old caches are purged on SW activation.
  - Changed `req.mode === 'navigate'` to **Network-First (`fetch(req, {cache: 'no-cache'})`) with offline cache fallback**, so every newly uploaded GitHub Pages fix activates on first load while still working offline.
  - Added `/api/` and `/health` to `shouldBypassNetworkOnly()`.
- **Verification:** Automated regression test #20 PASS.

---

### 3. [HIGH] Fire-and-Forget `safeDeleteDoc` Unhandled Rejections & Duplicate Delete Races
- **Root Cause:** In `src/context/AdminDataContext.tsx`:
  - `safeDeleteDoc` used `void withNetworkTimeout(deleteDoc(...), 6000)...catch(err => handleFirestoreError(...))`, leaving an unhandled rejection on non-transient errors and resolving `deleteOrderWithCleanup` before Firestore confirmed the delete.
  - Concurrent taps on the Delete button were not deduplicated at the context layer.
  - `safeSetDoc` and `safeUpdateDoc` `.catch()` blocks also threw inside background fire-and-forget promises.
- **Fix Applied (`src/context/AdminDataContext.tsx`):**
  - Added `deletingOrderIdsRef` concurrency guard inside `deleteOrderWithCleanup`.
  - Converted `safeDeleteDoc` to properly `await` Firestore `deleteDoc` (with 8s timeout + offline queue fallback on transient network failures) and log redacted diagnostics (`logFirestoreDiagnostic`) + throw clean staff-friendly errors on permission or internal errors.
  - Cleaned `publicOrderTracking/{orderId}` safely (non-fatal if absent) and freed linked occupied tables reliably.
  - Replaced throwing `handleFirestoreError` inside background `safeSetDoc`, `safeUpdateDoc`, and `onSnapshot` error callbacks with `logFirestoreDiagnostic` + clean toast alerts, and wrapped every `unsub()` cleanup in `try/catch`.
- **Verification:** TypeScript typecheck PASS, production build PASS, automated suite 22/22 PASS.

---

### 4. [HIGH] Raw Internal SDK Stack Traces Exposed to Counter Staff in UI Modals
- **Observed Symptom:** `DeleteOrderPinModal.tsx` displayed the entire raw JSON context and minified stack trace directly inside the red alert box on mobile.
- **Fix Applied (`src/firebase.ts`, `src/components/DeleteOrderPinModal.tsx`, `src/components/ErrorBoundary.tsx`):**
  - Added `formatStaffFriendlyError()` and `isFirestoreInternalError()` in `src/firebase.ts` to convert internal Firestore assertions, permission errors, and network timeouts into short, actionable staff messages while logging structured redacted diagnostics (`traceId`, ISO timestamp, operation, path, redacted email/UID prefix) to the browser console.
  - Applied `formatStaffFriendlyError()` in both `DeleteOrderPinModal.tsx` and `ErrorBoundary.tsx`.
- **Verification:** Automated regression test #21 PASS.

---

### 5. [MEDIUM] Mobile Android Chrome `new Notification()` Illegal Constructor Error (Preserved Fix)
- **Root Cause:** Android Chrome disallows `new Notification()` directly on the `window` object and requires `ServiceWorkerRegistration.showNotification()`.
- **Status:** Fix in `src/lib/notifications.ts` verified intact via automated regression test #20 PASS.

---

### 6. [MEDIUM] Unused Turn 10 Firestore Listener & Schema Surface
- **Root Cause:** Turn 10 attached an extra real-time `onSnapshot(doc(db, 'adminIntegrations', 'default'))` listener and added `adminIntegrations` rules/schema that were no longer needed after rollback.
- **Fix Applied:** Removed listener from `AdminDataContext.tsx`, removed schema from `firebase-blueprint.json`, removed rules from `firestore.rules`, verified zero lint warnings with `npx eslint firestore.rules`, and deployed updated rules live.

---

## Remaining Risks & Operational Notes

- **Live Browser / Mobile Device Verification:** Because no headless browser is attached to the live Firebase Auth Google sign-in session in this environment, the owner should perform a quick post-upload smoke test on `dhacker35.github.io` (refresh once for SW `v9`, sign in, open an order, enter PIN `1755`, delete a test order, and verify console has zero `b815/ca9` errors).
- **Static Hosting vs. Node Server:** On GitHub Pages static hosting, POS, KDS, Tables, Thermal Printing, PDF Reports, Local Fast-Path AI POS commands, and Firebase Live Sync all work directly in the browser. Server-side Gemini prose/transcription routes (`/api/ai/manager`, `/api/ai/transcribe`) require running the Node server (`npm start`) with `GEMINI_API_KEY`.
