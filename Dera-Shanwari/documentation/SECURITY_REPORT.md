# Security Audit & Online Order Repair Report

> This report intentionally contains **zero** secret values, API keys, tokens, or private credentials.

## 1. Credential Exposure Scan Result

A full static scan of the repository workspace was performed before restructuring:

- **Private Keys / Service Accounts**: **0 found** in repository source files (no `*service*account*.json`, `*adminsdk*.json`, `.pem`, `.key`, `.p12`, or committed `.env` files).
- **Third-Party Private Secrets**: **0 hardcoded** GitHub tokens, OpenAI/Anthropic keys, Stripe secrets, or AWS credentials found.
- **Server-Side Secret Handling**: `server.ts` reads `GEMINI_API_KEY` and `FIREBASE_SERVICE_ACCOUNT_JSON` exclusively from `process.env`. `.env.example` contains empty placeholder keys only.
- **GitHub Actions**: `.github/workflows/static.yml` references deployment credentials solely via GitHub Repository Secrets.
- **Public Firebase Web SDK Config**: Present in `firebase-applet-config.json`, `rider-android/.../FirebaseContract.java`, and each standalone app's `js/firebase.js`. Firebase Web SDK config values are **public client identifiers**, not server secrets; actual data protection is enforced by Firestore/Storage Security Rules and Firebase Auth.

## 2. Manual Secret Rotation Checklist (Owner Action — Not Auto-Executed)

Even though no private keys were found committed, review and rotate secrets manually on your own schedule if they were ever shared externally:

- [ ] Review Google Cloud API Key restrictions on the Firebase Web API key (restrict HTTP referrers to `derashanwariss.cc.cd` and your `.web.app` / `.firebaseapp.com` domains).
- [ ] Rotate `GEMINI_API_KEY` in Google AI Studio / server host if previously shared.
- [ ] Rotate `FIREBASE_SERVICE_ACCOUNT_JSON` in GCP IAM if previously pasted outside secret stores.
- [ ] Review GitHub Repository Secrets for stale deploy keys.
- [ ] Review and periodically rotate any operational staff PINs configured inside Admin Settings.

## 3. Online Order Permission Error — Root Causes & Fixes Applied

Three specific root causes were identified and repaired without weakening RBAC or using open rules:

1. **Order Event Creation Rule (`firestore.rules` & `database/firestore.rules`)**
   - **Cause**: `orders/{orderId}/events/{eventId}` `allow create` checked `exists()` / `get()` on the parent order document. When a brand-new dine-in or web order and its initial event were written inside the same atomic transaction, Firestore saw the pre-transaction state and denied the write (`PERMISSION_DENIED`).
   - **Fix**: Switched to `existsAfter()` / `getAfter()` so transactional order + event creation succeeds atomically while preserving every owner and role check.

2. **QR Dine-In Occupied Table Read (`src/components/CustomerApp.tsx`)**
   - **Cause**: When a customer scanned a table QR code already occupied by a Waiter or another customer UID, `tx.get(existingOrderRef)` threw `PERMISSION_DENIED` instead of handling non-owned active orders gracefully.
   - **Fix**: Wrapped the read in `try/catch` and enforced `existingOrd.customerUid === authSession.uid` before appending add-ons; otherwise falls through to create a fresh customer-owned pending order.

3. **Table Occupancy Update Guard (`src/components/CustomerApp.tsx`)**
   - **Cause**: The client attempted to update `tables/{tableId}` even when the table was already occupied or during add-ons, violating `existing().status == 'free'` in `firestore.rules`.
   - **Fix**: Removed the redundant table update during add-ons and gated new-order table occupancy behind `tableSnap.exists() && tableData?.status === 'free'`.

## 4. Security Controls Preserved Across All 5 Standalone Apps

- **Strict Master Super Admin Lock**: Admin app grants access exclusively to `derashanwariresturantfastfood@gmail.com` with `emailVerified === true`.
- **RBAC Enforcement**: Counter checks active `authorizedEmails` roles (`manager`, `counter`, `cashier`, `kitchen`). Waiter and Rider verify active `authorizedEmails` or approved `waiters/{uid}` / `riders/{uid}` records.
- **No Open Firestore Rules**: All reads/writes respect least-privilege rules; no `allow read, write: if true` exists anywhere.
- **Rider Privacy Gate & COD Lock**: Customer phone, address, and GPS link remain hidden until the rider accepts an assignment. Riders can mark cash `with_rider` or `submitted_by_rider`, never `received_at_counter`.
- **Waiter Isolation**: Waiter queries strictly filter `where('orderType', '==', 'dine_in')` and cannot free tables or complete bills.
- **Counter Isolation**: Dine-in table bills remain strictly in Tables (per-table Bump only, no Bump All) and are excluded from the non-table Orders queue.
- **XSS Protection**: All dynamic Firestore data rendered in the 5 standalone apps is escaped via `escapeHtml()`.
- **Standard Maps URLs**: Location sharing uses `https://www.google.com/maps?q=LAT,LNG` (zero embedded Maps API key required).
