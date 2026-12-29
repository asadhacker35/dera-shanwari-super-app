# Dera Shanwari Super App — Production Deployment Guide

This guide covers deploying **Dera Shanwari Super App** reliably to **Firebase Hosting** (`dera-shanwari-super-app`) while preserving the existing Express backend, Supabase database, Firebase project, authentication, and all six web application areas.

## Preserved Production Identifiers

- **GitHub Repository:** `https://github.com/asadhacker35/dera-shanwari-super-app` (`main`)
- **Firebase Project ID:** `gen-lang-client-0720723059`
- **Firebase Hosting Site:** `dera-shanwari-super-app`
- **Named Firestore Database:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Owner / Super Admin Email:** `derashanwariresturantfastfood@gmail.com`

---

## Primary Production Architecture

1. **Frontend (Firebase Hosting — `dera-shanwari-super-app`)**
   - Automatically built and deployed by `.github/workflows/deploy-firebase.yml` **only after** `.github/workflows/ci.yml` passes on `main`.
   - Serves `dist/` with SPA rewrites (`**` → `/index.html`), immutable caching on `/assets/**`, and `no-cache` headers on `/sw-notifications.js`, `/manifest.webmanifest`, `/version.json`, and `/index.html`.
2. **Backend API (`server.ts` → `server.js`)**
   - Always-on Express server deployed separately via `Dockerfile` (Google Cloud Run) or `render.yaml` (Render).
   - Provides `/api/orders/create`, `/api/sql/*`, `/api/supabase/*`, `/api/push/*`, `/api/ops/sync-batch`, `/api/print/tcp`, `/api/health`, and `/api/ai-agent/*`.
3. **Optional Secondary Frontend (GitHub Pages)**
   - Isolated in `.github/workflows/deploy-pages.yml` and **disabled by default**. Set repository variable `ENABLE_GITHUB_PAGES=true` only if you intentionally maintain a GitHub Pages mirror.

---

## Step 1: Configure GitHub Secrets & Variables

Follow [`docs/SECRETS_SETUP.md`](./docs/SECRETS_SETUP.md) to add:
- Required Secrets: `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_PROJECT_ID` (`gen-lang-client-0720723059`)
- Optional Variables: `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_FIREBASE_VAPID_KEY`, `VITE_GOOGLE_MAPS_API_KEY`

---

## Step 2: Sync Updates & Trigger Automatic Deployment

Follow [`docs/AI_STUDIO_GITHUB_SYNC.md`](./docs/AI_STUDIO_GITHUB_SYNC.md) to push verified changes to `main`.
Once pushed:
1. `validate-repository.yml` checks root structure, Firebase target, tracked secrets, and `firestore.rules`.
2. `ci.yml` runs `npm ci`, `npm run lint`, `npm run lint:eslint`, `npm test`, `npm run build`, output validation, and secret scanning.
3. `deploy-firebase.yml` deploys `dist/` to `hosting:dera-shanwari-super-app`.

To trigger a manual deployment, go to **Actions → Deploy Firebase Hosting → Run workflow**, type `DEPLOY`, and confirm.

---

## Step 3: Deploy the Express Backend (Cloud Run / Render)

### Google Cloud Run
```bash
gcloud config set project gen-lang-client-0720723059

gcloud run deploy dera-shanwari-api \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --min-instances 1 \
  --port 3000 \
  --set-env-vars "NODE_ENV=production,APP_URL=https://dera-shanwari-super-app.web.app,CORS_ORIGINS=https://dera-shanwari-super-app.web.app,https://dera-shanwari-super-app.firebaseapp.com,REQUIRE_APP_CHECK=false"
```

Mount `FIREBASE_SERVICE_ACCOUNT_JSON`, `SUPABASE_SECRET_KEY`, and optional `GEMINI_API_KEY` via Secret Manager.

### Render
Connect the repository using `render.yaml` and configure the same server-side environment variables in the Render dashboard.

---

## Step 4: Manual Firestore Security Rules Deployment

CI/CD **never** auto-deploys `firestore.rules` or destructive database migrations so live checkout cannot break unexpectedly.

```bash
npx firebase-tools login
npx firebase-tools deploy \
  --project gen-lang-client-0720723059 \
  --only firestore:rules,firestore:indexes
```

---

## Step 5: Rollback Procedure

### Firebase Hosting Rollback (Instant)
1. Open [Firebase Console → Hosting](https://console.firebase.google.com/project/gen-lang-client-0720723059/hosting/sites/dera-shanwari-super-app).
2. Under **Release history**, select the previous known-good release.
3. Click **⋮ → Roll back** to restore it immediately.

### Git Rollback
```bash
git revert <bad-commit-sha>
git push origin main
```
Do **not** use `git push --force` on `main`.

---

## Troubleshooting

- **Deploy fails with missing secret:** Add `FIREBASE_SERVICE_ACCOUNT` and `FIREBASE_PROJECT_ID` under **Settings → Secrets and variables → Actions**.
- **CI fails on ESLint:** Run `npm run lint:eslint` locally and resolve unused imports/variables cleanly.
- **CI fails on secrets scan:** Remove any private key or `public/assets/aistudio/` file and rotate any exposed key immediately.
- **404 on deep routes (`/counter`, `/waiter`, `/rider`, `/admin`):** Confirm `firebase.json` still includes `"rewrites": [{"source": "**", "destination": "/index.html"}]`.
