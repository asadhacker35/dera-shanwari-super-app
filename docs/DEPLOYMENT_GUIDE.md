# Deployment, Build & Rollback Guide

This guide covers local installation, production builds, rollback-ready Firebase Hosting deployment for **Dera Shanwari Super App** (`derashanwariss.cc.cd`), and Owner-approved deployment of Firestore/Storage rules and Cloud Functions.

---

## 1. Production Environment Identifiers

- **Firebase Project ID**: `gen-lang-client-0720723059`
- **Firestore Enterprise Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` (`asia-south1`)
- **Firebase Storage Bucket**: `gen-lang-client-0720723059.firebasestorage.app`
- **Production Custom Domain**: `derashanwariss.cc.cd` (must be preserved — do **not** delete or detach custom domain mappings)
- **Bootstrapped Owner Account**: `derashanwariresturantfastfood@gmail.com`

---

## 2. Installation & Local Build

### Prerequisites
- Node.js `22+` and `npm`
- Firebase CLI (`npm install -g firebase-tools`) signed in with Owner credentials (`derashanwariresturantfastfood@gmail.com`)

### Step-by-Step Build & Pre-Flight Verification
```bash
# 1. Install dependencies
npm install

# 2. Static TypeScript verification (must exit 0)
npm run lint

# 3. Run full automated unit & integration suite (89 tests)
npx tsx --test tests/*.test.ts tests/**/*.test.ts

# 4. Lint Firestore security rules (must exit 0)
npx eslint firestore.rules

# 5. Build production PWA bundle (outputs dist/ with sw.js & manifest.webmanifest)
npm run build
```

Verify that `dist/` contains:
- `index.html`
- `manifest.webmanifest`
- `sw.js` (Workbox service worker)
- `assets/*` (hashed immutable chunks)

---

## 3. Firebase Hosting Deployment (Rollback-Ready)

`firebase.json` configures SPA rewrites (`** -> /index.html`) so all 5 portals (`/`, `/admin`, `/counter`, `/waiter`, `/rider`) resolve cleanly while preserving `Cache-Control: no-cache, no-store, must-revalidate` on `/sw.js`, `/manifest.webmanifest`, and `/index.html`, and immutable 1-year caching on `/assets/**`.

### Step 1: Preview on a Temporary Hosting Channel (Zero Production Risk)
Before touching `derashanwariss.cc.cd`, deploy to a preview channel and smoke-test all 5 routes:
```bash
firebase hosting:channel:deploy preflight-check \
  --project gen-lang-client-0720723059 \
  --expires 7d
```

### Step 2: Deploy Hosting to Production (`derashanwariss.cc.cd`)
Once preflight checks pass, deploy Hosting **only** (leaving rules and functions untouched until explicitly approved):
```bash
firebase deploy --only hosting --project gen-lang-client-0720723059
```
> **Domain Preservation Note**: `firebase deploy --only hosting` updates the active release served on `derashanwariss.cc.cd` without modifying DNS records, SSL certificates, or custom domain bindings.

### Step 3: Instant Rollback Procedure
If an issue is discovered after release, roll back immediately from the Firebase Console or CLI:
1. **Firebase Console**: Open **Hosting -> Release history** for `gen-lang-client-0720723059`, click the three-dot menu on the previous known-good release, and select **Rollback**.
2. **CLI**:
   ```bash
   firebase hosting:clone \
     gen-lang-client-0720723059:<PREVIOUS_VERSION_ID> \
     gen-lang-client-0720723059:live
   ```
Because `/sw.js` and `/index.html` are served with `no-cache, no-store, must-revalidate`, client PWAs pick up the rolled-back release on next reload.

---

## 4. Security Rules Deployment (Owner Approval Required)

> **WARNING — Owner Approval Gate**: Updated `firestore.rules` and `storage.rules` are staged locally in the repository and **must NOT be released to production without explicit Owner review and approval**.

Before releasing:
1. Review diffs in `firestore.rules` and `storage.rules`.
2. Validate syntax locally:
   ```bash
   npx eslint firestore.rules
   ```
3. Once approved by the Owner, deploy rules and indexes:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes,storage \
     --project gen-lang-client-0720723059
   ```

---

## 5. Cloud Functions Deployment (Blaze Billing & API Prerequisites)

> **WARNING — Billing & API Enablement Required**: Deploying `functions/` (`setStaffAccess` callable and `onOrderStatusChangeAudit` Firestore trigger, Node.js 22 runtime, `us-east1`) requires:
> 1. **Blaze (pay-as-you-go) billing** attached to project `gen-lang-client-0720723059`.
> 2. **Owner-approved API enablement** for the following Google Cloud APIs:
>    - `cloudfunctions.googleapis.com`
>    - `cloudbuild.googleapis.com`
>    - `run.googleapis.com`
>    - `artifactregistry.googleapis.com`

### Build & Deploy Steps (After Owner Approves Billing & APIs)
```bash
# 1. Install and compile Functions TypeScript source
npm --prefix functions install
npm --prefix functions run build

# 2. Enable required APIs (Owner-approved)
gcloud services enable \
  cloudfunctions.googleapis.com \
  cloudbuild.googleapis.com \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  --project=gen-lang-client-0720723059

# 3. Deploy Cloud Functions
firebase deploy --only functions --project gen-lang-client-0720723059
```

---

## 6. Express Server & Wi-Fi/LAN TCP Print Bridge (Optional On-Premise Host)

When running on a local restaurant PC/server to support LAN TCP thermal printers (`POST /api/print/tcp`, port 9100):
```bash
npm run build
npm start
```
Ensure `.env` defines the required server variables (`PORT`, Firebase Admin credentials if applicable). `/api/print/tcp` verifies Firebase ID tokens via `verifyFirebaseIdToken` and restricts targets strictly to private LAN IPv4 addresses (`10.x.x.x`, `172.16-31.x.x`, `192.168.x.x`).

---

## 7. Android APK Packaging (Local Android Studio / Gradle)

Capacitor wrappers for Counter (`counter-app/`) and Waiter (`waiter-app/`) and the native Rider project (`rider-android/`) are built locally on a developer workstation with JDK 17+ and Android SDK 34+:
```bash
# Counter App APK
cd counter-app && npm install && npx cap sync android && cd android && ./gradlew assembleDebug

# Waiter App APK
cd waiter-app && npm install && npx cap sync android && cd android && ./gradlew assembleDebug
```
For `rider-android/`, place `google-services.json` (from `gen-lang-client-0720723059`) into `rider-android/app/` and run `./gradlew assembleDebug` in Android Studio.
