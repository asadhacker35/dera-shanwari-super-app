# Dera Shanwari Super App

Production web platform for **Dera Shanwari Restaurant & Fast Food** built on React 19, Vite, TypeScript, Express, Firebase, and Supabase.

- **Repository:** `https://github.com/asadhacker35/dera-shanwari-super-app` (`main`)
- **Firebase Project:** `gen-lang-client-0720723059`
- **Firebase Hosting Site:** `dera-shanwari-super-app`
- **Named Firestore Database:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`

## Six Application Areas

- **Customer Web App** (`/`) — Menu, daily offers, cart, checkout, order tracking.
- **Admin Portal** (`/admin` or `/?mode=admin`) — Operations, orders, menu, staff, finance, settings.
- **Counter POS** (`/counter` or `/?mode=counter`) — Dine-In, Takeaway, Delivery, tables, RawBT/thermal printing, offline queue.
- **Waiter Terminal** (`/waiter` or `/?mode=waiter`) — Table picker, dine-in rounds, table transfer, offline printing & sync.
- **Rider Delivery** (`/rider` or `/?mode=rider`) — Delivery assignment, pickup/delivery updates, strict financial isolation.
- **Kitchen Display** (`/kitchen` or `/?mode=kitchen`) — Preparing → Ready board.

Native Android companion projects are included at the repository root:
`Dera-Shanwari-Admin/`, `Dera-Shanwari-Counter/`, `Dera-Shanwari-Waiter/`, `Dera-Shanwari-Rider/`.

## Local Development & Verification

```bash
npm ci                 # Deterministic dependency install from package-lock.json
npm run dev            # Express + Vite dev server on http://localhost:3000
npm run lint           # TypeScript validation (tsc --noEmit)
npm run lint:eslint    # ESLint + unused-imports validation
npm run lint:rules     # Firestore security rules ESLint validation
npm test               # Full automated test suite (node:test via tsx)
npm run build          # Production build into dist/ + server.js
npm start              # Run production Express server (dist/ + APIs)
```

> Note: Run `node scripts/buildPortalGithubZips.mjs` before `npm test` if you want the portal ZIP-isolation test to validate freshly generated bundles, then remove `public/downloads` and `.tmp-portal-zips` (this is automated in `.github/workflows/ci.yml`).

## Automated CI/CD

- **`.github/workflows/ci.yml`** — Runs TypeScript, ESLint, tests, production build, output check, secret scan, and uploads build artifacts.
- **`.github/workflows/validate-repository.yml`** — Verifies root layout, Firebase config, tracked-secret hygiene, `.env.example`, and `firestore.rules` lint.
- **`.github/workflows/deploy-firebase.yml`** — Automatically deploys `dist/` to Firebase Hosting (`dera-shanwari-super-app`) **only** after `CI` passes on `main`. Requires `FIREBASE_SERVICE_ACCOUNT` and `FIREBASE_PROJECT_ID` secrets.
- **`.github/workflows/deploy-pages.yml`** — Optional separate GitHub Pages target (off by default unless `ENABLE_GITHUB_PAGES=true`).

## Key Documentation

- [`DEPLOYMENT.md`](./DEPLOYMENT.md) — Production deploy & rollback guide
- [`docs/GITHUB_AUDIT.md`](./docs/GITHUB_AUDIT.md) — Complete repository audit report
- [`docs/AI_STUDIO_GITHUB_SYNC.md`](./docs/AI_STUDIO_GITHUB_SYNC.md) — Google AI Studio ↔ GitHub sync workflow
- [`docs/CI_CD_ARCHITECTURE.md`](./docs/CI_CD_ARCHITECTURE.md) — Pipeline diagram & failure-stop design
- [`docs/SECRETS_SETUP.md`](./docs/SECRETS_SETUP.md) — GitHub Secrets & environment variable reference
- [`supabase/README.md`](./supabase/README.md) — Database schema & migrations (`0001`–`0008`)
- [`docs/PRINTING_RAWBT_SETUP.md`](./docs/PRINTING_RAWBT_SETUP.md) — Thermal printer setup
- [`docs/ROLLBACK_AND_RECOVERY.md`](./docs/ROLLBACK_AND_RECOVERY.md) — Recovery procedures
