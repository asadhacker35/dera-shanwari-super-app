# Dera Shanwari Super App — Production Deployment Guide

This guide covers deploying **Dera Shanwari Super App** while preserving the existing Firebase project, production data, authentication, and all five portals (Customer, Admin, Counter, Waiter, Rider).

## Preserved Production Identifiers

- **Firebase Project ID**: `gen-lang-client-0720723059`
- **Named Firestore Database**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Owner / Super Admin Email**: `derashanwariresturantfastfood@gmail.com`

---

## Architecture Overview

1. **Always-On Express Backend (`server.ts`)** — Deploy on **Google Cloud Run**, **Render** (`render.yaml`), or **Railway** using the included `Dockerfile`.
   - Handles `POST /api/orders/create` (server-side menu/offer/modifier price verification, delivery fee calculation, phone validation, rate limiting, duplicate/idempotency protection, atomic `orders` + `publicOrderTracking` write).
   - Handles Firebase Admin SDK + FCM HTTP v1 push notifications (`POST /api/push/register`, `POST /api/push/ack-order`, `POST /api/notifications/rider-push`) with 60s and 180s reminders that stop immediately on order acceptance.
   - Handles `/api/health`, `/api/ops/sync-batch`, `/api/admin/staff/resolve-uid`, `/api/print/tcp`, and `/api/ai-agent/*`.
2. **Frontend Static Web App (`dist/`)** — Deploy via **GitHub Pages** (`.github/workflows/static.yml`) OR serve directly from the Express container (same origin).

---

## Step 1: Generate Firebase Admin Service Account Key

1. Open [Firebase Console](https://console.firebase.google.com/project/gen-lang-client-0720723059/settings/serviceaccounts/adminsdk).
2. Click **Generate new private key** and download the JSON file.
3. Keep this file strictly secret — **never commit it to Git and never put it in any `VITE_*` variable**.
4. Minify it to a single-line JSON string for `FIREBASE_SERVICE_ACCOUNT_JSON`.

## Step 2: Get Your Web Push VAPID Public Key

1. Open [Firebase Console → Cloud Messaging](https://console.firebase.google.com/project/gen-lang-client-0720723059/settings/cloudmessaging).
2. Under **Web configuration → Web Push certificates**, copy the **Key pair** (public key).
3. Use this value as `VITE_FIREBASE_VAPID_KEY` in frontend build variables.

---

## Step 3: Deploy the Always-On Express Backend

### Option A: Google Cloud Run (Recommended — Same GCP Project)

```bash
gcloud config set project gen-lang-client-0720723059

gcloud run deploy dera-shanwari-api \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --min-instances 1 \
  --port 3000 \
  --set-env-vars "NODE_ENV=production,APP_URL=https://YOUR_FRONTEND_DOMAIN,CORS_ORIGINS=https://YOUR_FRONTEND_DOMAIN,REQUIRE_APP_CHECK=false"
```

Store `FIREBASE_SERVICE_ACCOUNT_JSON` (and optional `GEMINI_API_KEY`) in Secret Manager and mount them as environment variables on the Cloud Run service.

### Option B: Render (`render.yaml`)

1. Connect your GitHub repository to Render and select **Blueprint (`render.yaml`)**.
2. Set the secret environment variables in Render Dashboard:
   - `FIREBASE_SERVICE_ACCOUNT_JSON` = single-line service account JSON
   - `APP_URL` = your frontend origin (e.g. `https://derashanwari.com`)
   - `CORS_ORIGINS` = comma-separated frontend origins (e.g. `https://derashanwari.com,https://www.derashanwari.com,https://<user>.github.io`)
   - `GEMINI_API_KEY` = optional (for Admin AI agent)
3. Verify `GET https://<your-backend-domain>/health` returns:
   - `"ok": true`
   - `"projectId": "gen-lang-client-0720723059"`
   - `"databaseId": "ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693"`
   - `"adminCredentialMode": "service_account"`

---

## Step 4: Deploy Frontend to GitHub Pages (+ Optional Custom Domain)

1. In your GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add:
   - `VITE_API_BASE_URL` = `https://<your-backend-domain>` (no trailing slash)
   - `VITE_FIREBASE_VAPID_KEY` = your FCM Web Push public key
   - `VITE_GOOGLE_MAPS_API_KEY` = your HTTP-referrer-restricted Google Maps browser key
   - `CUSTOM_DOMAIN` *(optional)* = e.g. `derashanwari.com`
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Push to `main` (or run the workflow manually). The workflow runs `npm ci`, `npm run lint`, `npm test`, `npm run build`, generates `dist/404.html` and `dist/.nojekyll` (plus `dist/CNAME` if `CUSTOM_DOMAIN` is set), verifies no private keys leaked into `dist/`, and deploys.
4. For custom domain HTTPS:
   - Point your DNS A/ALIAS records to GitHub Pages IPs (`185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`) or CNAME `www` to `<user>.github.io`.
   - Enable **Enforce HTTPS** in GitHub Pages settings.
   - Add your custom domain to **Firebase Console → Authentication → Settings → Authorized domains** and to `CORS_ORIGINS` on your Express backend.

---

## Step 5: Manual Firestore Security Rules Deployment (IMPORTANT)

Active `/firestore.rules` is **never auto-deployed** by CI/CD so you cannot accidentally break live checkout before your Express backend is running.

### Deployment Order
1. First deploy and verify the Express backend (`GET /health` shows `"adminCredentialMode": "service_account"`).
2. Place a test customer order from the live frontend and confirm it succeeds via `POST /api/orders/create` and appears in Counter and Admin portals.
3. Inspect the proposed hardened rules diff in [`RULES_CHANGES.md`](./RULES_CHANGES.md) and [`firestore.rules.proposed`](./firestore.rules.proposed).
4. Once verified, promote and deploy manually from your local terminal:

```bash
# 1. Review exact diff before applying
diff -u firestore.rules firestore.rules.proposed

# 2. Promote proposed rules to active firestore.rules
cp firestore.rules.proposed firestore.rules

# 3. Deploy ONLY Firestore rules & indexes to the existing project and named database
npx firebase-tools login
npx firebase-tools deploy \
  --project gen-lang-client-0720723059 \
  --only firestore:rules,firestore:indexes
```

---

## Step 6: Post-Deploy Verification Checklist

- [ ] Customer checkout submits to `POST /api/orders/create` and rejects tampered prices.
- [ ] Order appears in real time in Counter and Admin portals.
- [ ] Counter, Waiter, Rider, and Customer devices register FCM tokens (`POST /api/push/register`).
- [ ] New order triggers push notification on Counter & Admin; 60s and 180s reminders fire if unaccepted and stop immediately when accepted.
- [ ] Rider assignment sends privacy-safe push notification to assigned rider; COD confirmation updates Counter & Admin.
- [ ] Offline order placed with airplane mode queues locally and syncs once online without duplicates.
