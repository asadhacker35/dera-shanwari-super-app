# Deployment Guide

Deployment guide for **Dera Shanwari Super App** (React 19 + Vite + Express `server.ts` + Firebase Auth + Cloud Firestore).

> **Note:** Changes to security rules, indexes, Hosting, and server configuration are staged locally. The owner should review and run deployment commands manually.

---

## 1. Environment Identifiers

- **Firebase Project ID**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Supabase Project Ref**: `ljxazpzltfnowsrhdgwe` (`https://ljxazpzltfnowsrhdgwe.supabase.co`)
- **Owner Account**: `derashanwariresturantfastfood@gmail.com`
- **Single Service Worker**: `public/sw-notifications.js`
- **Role Manifests**: `public/manifests/{customer,counter,waiter,rider,admin}.webmanifest`

---

## 2. Environment Variables

Configure these in `.env` (or Cloud Run / hosting secrets — never commit secrets):

| Variable | Scope | Purpose |
| --- | --- | --- |
| `PORT` | Server | HTTP port (default `3000`) |
| `APP_URL` | Server | Public app origin allowed by CORS & push links |
| `CORS_ORIGINS` | Server | Comma-separated extra allowed origins |
| `SUPABASE_SECRET_KEY` | Server | Supabase service-role / secret key (never prefix with `VITE_`) |
| `FIREBASE_PROJECT_ID` | Server | `gen-lang-client-0720723059` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Server | Raw JSON Firebase Admin service account key |
| `GEMINI_API_KEY` | Server | Optional AI helper endpoints (`/api/ai/*`) |
| `REQUIRE_APP_CHECK` | Server | Set `true` to require `X-Firebase-AppCheck` on `POST /api/orders/create` |
| `VITE_SUPABASE_URL` | Client | Supabase project URL (`https://ljxazpzltfnowsrhdgwe.supabase.co`) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Client | Supabase publishable/anon key (safe for browser) |
| `VITE_GOOGLE_MAPS_API_KEY` | Client | Optional embedded map (falls back to external Google Maps links) |
| `VITE_ENABLE_DEMO` | Client | Keep unset/`false` in production; `true` enables demo portal button |
| `VITE_USE_SERVER_ORDER_CREATE` | Client | Opt-in flag to route customer checkout through `POST /api/orders/create` |

> **Supabase Migrations (Owner Review Required):** Review and execute pending migrations `0007` and `0008` manually in **Supabase Dashboard → SQL Editor**, verified with read-only `0004_verification_and_rollback.sql`. See `supabase/README.md`.

---

## 3. Build & Pre-Flight Checks

```bash
npm install
npm run lint
DERA_SERVER_IMPORT_ONLY=1 npx --yes tsx --test tests/unit/*.test.ts
npm run build
```

Verify `dist/` contains `index.html`, `sw-notifications.js`, `version.json`, `manifests/*.webmanifest`, and hashed `assets/*`.

---

## 4. Hosting Deployment (Firebase Hosting)

```bash
# Preview channel first
firebase hosting:channel:deploy preflight-check --project gen-lang-client-0720723059 --expires 7d

# Production release (only after smoke check passes)
firebase deploy --only hosting --project gen-lang-client-0720723059
```

All portals resolve via SPA rewrite to `index.html`:
- Customer: `/`
- Admin: `/admin` or `/?mode=admin`
- Counter: `/counter` or `/?mode=counter`
- Waiter: `/waiter` or `/?mode=waiter`
- Rider: `/rider` or `/?mode=rider`
- Kitchen Display: `/?mode=kitchen` (enable **Kitchen display mode** in Admin → Settings)

---

## 5. Express Server Deployment (Cloud Run or Local Restaurant PC)

The Express server (`server.ts`) serves API endpoints (`/api/orders/create`, `/api/push/*`, `/api/print/tcp`, `/api/ai/*`) and the built frontend:

```bash
npm run build
npm start   # runs node server.ts on PORT (default 3000)
```

For server-side `POST /api/orders/create` and Admin SDK Firestore access on your own Firebase project, grant the runtime service account **Cloud Datastore User (`roles/datastore.user`)** before setting `VITE_USE_SERVER_ORDER_CREATE=true`.

---

## 6. Firestore Security Rules (Owner Review Required)

Active rules are in `/firestore.rules`. A tightened proposal is staged separately in **`/firestore.rules.proposed`** so nothing breaks unexpectedly.

Before deploying:
1. Diff `firestore.rules` vs `firestore.rules.proposed`.
2. Test rules against your real roles (Owner, Admin, Counter, Waiter, Rider, Customer) in the Firebase Emulator or Staging.
3. Deploy manually when approved:

```bash
firebase deploy --only firestore:rules,firestore:indexes --project gen-lang-client-0720723059
```
